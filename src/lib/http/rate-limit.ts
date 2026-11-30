import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './api-error';
import { AI_ALL, AI_BUCKETS, AI_PROVIDER_INTERNAL, AI_PROVIDER_USER, type AiBucket, type BucketLimit } from './rate-limit-config';

export type AiBudgetContext = { actorId: string; internal: boolean; featureCharged: boolean };
export function rateLimitExceeded(reset: string, now = Date.now()) {
  const seconds = Math.max(1, Math.ceil((Date.parse(reset) - now) / 1000));
  if (!Number.isFinite(seconds)) return unavailable();
  return new ApiError(`AI 요청 한도를 초과했습니다. 약 ${Math.ceil(seconds / 60)}분 후 다시 시도해 주세요.`, 429, {
    code: 'rate_limited', headers: { 'Retry-After': String(seconds) }, data: { retryAfterSeconds: seconds },
  });
}
function unavailable() { return new ApiError('AI 기능을 일시적으로 사용할 수 없습니다.', 503); }
export async function consumeBudget(admin: SupabaseClient, actorId: string, bucket: string, limit: BucketLimit) {
  let result;
  try {
    result = await admin.rpc('consume_rate_limit', { p_user: actorId, p_bucket: bucket, p_limit: limit.limit, p_window_seconds: limit.windowSeconds });
  } catch { throw unavailable(); }
  const row = Array.isArray(result.data) ? result.data[0] : undefined;
  if (result.error || result.data?.length !== 1 || !row || typeof row.allowed !== 'boolean'
    || !Number.isInteger(row.remaining) || row.remaining < 0
    || typeof row.reset !== 'string' || !Number.isFinite(Date.parse(row.reset))) throw unavailable();
  if (!row.allowed) throw rateLimitExceeded(row.reset);
}
export async function enforceAiLimit(admin: SupabaseClient, actorId: string, bucket: AiBucket, opts?: { internal?: boolean }): Promise<AiBudgetContext> {
  await consumeBudget(admin, actorId, 'ai:all', AI_ALL);
  await consumeBudget(admin, actorId, bucket, AI_BUCKETS[bucket]);
  return { actorId, internal: opts?.internal ?? false, featureCharged: true };
}
function retryable(error: unknown) {
  if (error instanceof ApiError) return false;
  const status = (error as { status?: number })?.status;
  return status === 408 || (typeof status === 'number' && status >= 500);
}
export async function withProviderBudget<T>(admin: SupabaseClient, ctx: AiBudgetContext, call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await consumeBudget(admin, ctx.actorId, ctx.internal ? 'ai:provider:internal' : 'ai:provider', ctx.internal ? AI_PROVIDER_INTERNAL : AI_PROVIDER_USER);
    try { return await call(); }
    catch (error) { if (attempt >= 1 || !retryable(error)) throw error; }
  }
}

