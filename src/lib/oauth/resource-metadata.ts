import { NextResponse } from 'next/server';
import { canonicalAppOrigin, supabaseIssuer } from './app-origin';
export function resourceMetadataUrl(): string {
  return canonicalAppOrigin() + '/.well-known/oauth-protected-resource';
}
export function bearerChallenge(error?: 'invalid_token' | 'insufficient_scope'): string {
  return `Bearer ${error ? `error="${error}", ` : ''}resource_metadata="${resourceMetadataUrl()}"`;
}
export function resourceMetadataResponse(): NextResponse {
  const issuer = supabaseIssuer();
  if (!issuer) return NextResponse.json({ success: false, error: '인증 서버 설정이 없습니다.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({
    resource: canonicalAppOrigin() + '/api/mcp',
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
    resource_name: 'CLIO 주간업무',
  }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
