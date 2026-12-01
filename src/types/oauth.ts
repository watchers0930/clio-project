/** Supabase 서버 조회 결과만 사용하는 동의 화면 계약. */
export interface OAuthConsentView {
  authorizationId: string;
  clientName: string;
  clientId: string;
  clientUri: string | null;
  redirectUri: string;
  scopes: string[];
  userEmail: string;
}
export type OAuthConsentPageState =
  | { kind: 'consent'; view: OAuthConsentView }
  | { kind: 'already_approved'; redirectUrl: string }
  | { kind: 'error'; code: OAuthConsentErrorCode; message: string };
export type OAuthConsentAction = 'approve' | 'deny';
export interface OAuthConsentDecisionRequest {
  authorization_id: string;
  action: OAuthConsentAction;
}
export interface OAuthConsentDecisionData {
  redirect_url: string;
  action: OAuthConsentAction;
}
export type OAuthConsentErrorCode =
  | 'invalid_request' | 'not_found' | 'already_processed'
  | 'forbidden' | 'unsafe_redirect' | 'unavailable';
