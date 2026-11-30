import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, errorResponse } from './api-error';
import { enforceAiLimit, withProviderBudget, type AiBudgetContext } from './rate-limit';
import type { AiBucket } from './rate-limit-config';

type Scope = {
  admin: SupabaseClient; actorId: string; bucket: AiBucket; internal: boolean;
  providerOnly?: boolean; charge?: Promise<AiBudgetContext>; denied?: ApiError;
};
const scopes = new AsyncLocalStorage<Scope>();
export function currentAiScope() { return scopes.getStore(); }

/** Scope is established after authentication; charging waits until the first paid call,
 * so rejected inputs, keyword searches and OCR cache hits consume no feature budget. */
export async function runAiTask<T>(scope: Omit<Scope, 'charge' | 'denied'>, call: () => Promise<T>): Promise<T> {
  return scopes.run({ ...scope }, async () => {
    try {
      const result = await call();
      const denied = scopes.getStore()?.denied;
      if (denied) throw denied;
      return result;
    } catch (error) {
      // SDKs wrap transport errors. Preserve the original public budget response.
      throw scopes.getStore()?.denied ?? error;
    }
  });
}
export async function runAiBudget(scope: Omit<Scope, 'charge' | 'denied'>, call: () => Promise<Response>): Promise<Response> {
  try {
    const response = await runAiTask(scope, call);
    if (response.status >= 500) return errorResponse(new Error('AI request failed'));
    if (response.status >= 400 && response.headers.get('content-type')?.includes('application/json')) {
      const body = await response.clone().json();
      const message = typeof body.error === 'string' ? body.error : body.error?.message ?? '요청을 처리할 수 없습니다.';
      return Response.json({ ...body, success: false, error: message }, { status: response.status, headers: response.headers });
    }
    return response;
  }
  catch (error) { return errorResponse(error); }
}
export function assertAiBudgetAvailable(error?: unknown) {
  const denied = scopes.getStore()?.denied;
  if (denied) throw denied;
  if (error instanceof ApiError) throw error;
}
export async function chargeAiFeature(): Promise<AiBudgetContext> {
  const scope = scopes.getStore();
  if (!scope) throw new ApiError('AI 기능을 일시적으로 사용할 수 없습니다.', 503);
  if (scope.denied) throw scope.denied;
  scope.charge ??= scope.providerOnly
    ? Promise.resolve({ actorId: scope.actorId, internal: scope.internal, featureCharged: false })
    : enforceAiLimit(scope.admin, scope.actorId, scope.bucket, { internal: scope.internal });
  try { return await scope.charge; }
  catch (error) {
    scope.denied = error instanceof ApiError ? error : new ApiError('AI 기능을 일시적으로 사용할 수 없습니다.', 503);
    throw scope.denied;
  }
}
/** SDK transport shared by every provider. SDK retries are disabled at construction;
 * only this wrapper retries transient server failures, charging each network attempt. */
export const budgetedFetch: typeof globalThis.fetch = async (input, init) => {
  const scope = scopes.getStore();
  try {
    const ctx = await chargeAiFeature();
    if (!scope) throw new ApiError('AI 기능을 일시적으로 사용할 수 없습니다.', 503);
    return await withProviderBudget(scope.admin, ctx, async () => {
      // Preserve provider/caller token settings, timeout and cancellation signal.
      const response = await globalThis.fetch(input, init);
      if (response.status === 408 || response.status >= 500) {
        await response.body?.cancel();
        throw Object.assign(new Error('AI provider temporarily unavailable'), { status: response.status });
      }
      return response;
    });
  } catch (error) {
    if (scope && error instanceof ApiError) scope.denied = error;
    throw error;
  }
};
