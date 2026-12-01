import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { verifyOAuthAccessToken } from '@/lib/oauth/token-verifier';
import { bearerChallenge } from '@/lib/oauth/resource-metadata';
import { ApiError, errorResponse } from './api-error';

export async function withOAuthToken(token: string, deps = {
  verify: verifyOAuthAccessToken,
  loadAdmin: (): SupabaseClient => createAdminSupabaseClient(),
}) {
  const denied = (error: NextResponse) => ({ error, userId: null });
  try {
    const claims = await deps.verify(token);
    const admin = deps.loadAdmin();
    // 권한 근거 = 클리오 동의 화면을 거친 OAuth 토큰(client_id 필수, 검증기에서 확인) + 활성 사용자.
    // 별도 동의 기록 테이블은 두지 않는다 — 동의·철회는 Supabase grant 가 단일 출처(12-01 대장 승인 B안)
    const user = await admin.from('users').select('is_active').eq('id', claims.sub).maybeSingle();
    if (user.error) throw new ApiError('사용자 권한 확인에 실패했습니다.', 503);
    if (!user.data?.is_active) return denied(NextResponse.json({ error: '활성 사용자만 요청할 수 있습니다.' }, { status: 403 }));
    return { error: null, userId: claims.sub };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return denied(NextResponse.json({
      jsonrpc: '2.0', id: null,
      error: { code: -32001, message: '연결이 만료되었거나 유효하지 않습니다 — 앱에서 다시 연결' },
    }, { status: 401, headers: { 'WWW-Authenticate': bearerChallenge('invalid_token'), 'Cache-Control': 'no-store' } }));
    return denied(errorResponse(error));
  }
}
