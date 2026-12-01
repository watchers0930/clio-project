import type { OAuthAuthorizationDetails, SupabaseClient } from '@supabase/supabase-js';
import type { OAuthConsentDecisionData, OAuthConsentErrorCode, OAuthConsentPageState } from '@/types/oauth';
import { ApiError } from '@/lib/http/api-error';
import { assertSafeOAuthRedirect, consentInput, isAuthorizationId } from './consent-input';

const messages: Record<OAuthConsentErrorCode, string> = {
  invalid_request: '올바른 동의 요청이 필요합니다.',
  not_found: '만료되었거나 존재하지 않는 요청입니다.',
  already_processed: '이미 처리된 요청입니다 — 앱에서 다시 연결해 주세요',
  forbidden: '요청 권한이 없습니다. 로그인 계정을 확인해 주세요.',
  unsafe_redirect: '안전한 복귀 주소를 확인할 수 없습니다.',
  unavailable: '인증 서버를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
};
function consentError(code: OAuthConsentErrorCode, status: number): ApiError {
  return new ApiError(messages[code], status, { code });
}
// 원인 진단용 — 요청 ID 앞 8자·SDK 상태만 남긴다(토큰·code·redirect 주소는 남기지 않음, G3)
function logFailure(step: string, id: unknown, status?: number) {
  console.error('[oauth-consent]', { step, id: typeof id === 'string' ? id.slice(0, 8) : null, status: status ?? null });
}
function sdkError(error: { status?: number } | null, step = 'sdk', id?: unknown): void {
  if (!error) return;
  logFailure(step, id, error.status);
  if (error.status === 401 || error.status === 403) throw consentError('forbidden', 403);
  if (error.status === 400 || error.status === 404 || error.status === 410) throw consentError('not_found', 404);
  throw consentError('unavailable', 503);
}
async function authorizationDetails(supabase: SupabaseClient, userId: string, id: string) {
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  sdkError(error, 'details', id);
  if (!data) throw consentError('unavailable', 503);
  if (!('redirect_url' in data) && data.user.id !== userId) throw consentError('forbidden', 403);
  return data;
}
function consentView(details: OAuthAuthorizationDetails) {
  const redirectUri = new URL(assertSafeOAuthRedirect(details.redirect_uri));
  redirectUri.search = '';
  redirectUri.hash = '';
  return {
    authorizationId: details.authorization_id,
    clientName: details.client.name || '이름 없는 앱',
    clientId: details.client.id,
    clientUri: details.client.uri || null,
    redirectUri: redirectUri.href,
    scopes: details.scope.split(/\s+/).filter(Boolean),
    userEmail: details.user.email,
  };
}
export async function loadConsentState(supabase: SupabaseClient, userId: string, rawId: unknown): Promise<OAuthConsentPageState> {
  try {
    if (!isAuthorizationId(rawId)) throw consentError('invalid_request', 400);
    const user = await supabase.from('users').select('is_active').eq('id', userId).maybeSingle();
    if (user.error) throw consentError('unavailable', 503);
    if (!user.data?.is_active) throw consentError('forbidden', 403);
    const data = await authorizationDetails(supabase, userId, rawId);
    if ('redirect_url' in data) return { kind: 'already_approved', redirectUrl: assertSafeOAuthRedirect(data.redirect_url) };
    return { kind: 'consent', view: consentView(data) };
  } catch (error) {
    const code = error instanceof ApiError ? error.extra.code as OAuthConsentErrorCode : 'unavailable';
    return { kind: 'error', code, message: messages[code] };
  }
}
export async function decideConsent(supabase: SupabaseClient, userId: string, input: Record<string, unknown>): Promise<OAuthConsentDecisionData> {
  try {
    const { authorization_id: id, action } = consentInput(input);
    const details = await authorizationDetails(supabase, userId, id);
    if ('redirect_url' in details) throw consentError('already_processed', 409);
    const result = action === 'approve'
      ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
    sdkError(result.error, action, id);
    if (!result.data) { logFailure(action, id); throw consentError('unavailable', 503); }
    return { redirect_url: assertSafeOAuthRedirect(result.data.redirect_url, details.redirect_uri), action };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    logFailure('unexpected', input.authorization_id);
    throw consentError('unavailable', 503);
  }
}
