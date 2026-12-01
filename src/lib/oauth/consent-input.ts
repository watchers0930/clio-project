import type { OAuthConsentDecisionRequest } from '@/types/oauth';
import { ApiError } from '@/lib/http/api-error';
export function isAuthorizationId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
export function consentInput(value: Record<string, unknown>): OAuthConsentDecisionRequest {
  if (!isAuthorizationId(value.authorization_id) || (value.action !== 'approve' && value.action !== 'deny')) {
    throw new ApiError('올바른 동의 요청이 필요합니다.', 400, { code: 'invalid_request' });
  }
  return { authorization_id: value.authorization_id, action: value.action };
}
/** 이미 승인된 SDK 응답에는 등록 주소가 없으므로 스킴·자격만 검사한다. */
export function assertSafeOAuthRedirect(raw: string, registered?: string): string {
  try {
    const safe = (value: string) => {
      const url = new URL(value);
      if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error();
      return url;
    };
    const url = safe(raw);
    if (registered !== undefined) {
      const expected = safe(registered);
      if (url.origin + url.pathname !== expected.origin + expected.pathname) throw new Error();
    }
    return raw;
  } catch { throw new ApiError('안전한 복귀 주소를 확인할 수 없습니다.', 502, { code: 'unsafe_redirect' }); }
}
