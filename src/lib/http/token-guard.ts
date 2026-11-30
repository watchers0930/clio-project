import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { hashToken } from '@/lib/tokens/personal-tokens';
import { errorResponse } from './api-error';
// 공용 가드 — 기능 모듈(lib/autolog)에 의존하지 않는다(설계 §21 R9). 조회 오류는 errorResponse 가 503 으로.
const check = (error: unknown) => { if (error) throw error; };
export async function withPersonalToken(request: Request, scope = 'autolog:write', loadAdmin = (): SupabaseClient => createAdminSupabaseClient()) {
  const denied = (error: NextResponse) => ({ error, userId: null, tokenId: null, admin: null });
  const invalid = () => denied(NextResponse.json({ jsonrpc: '2.0', id: null,
    error: { code: -32001, message: '토큰이 없거나 만료·폐기되었습니다 — 클리오 설정에서 다시 발급' } },
  { status: 401, headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"', 'Cache-Control': 'no-store' } }));
  try {
    const bearer = request.headers.get('authorization')?.match(/^Bearer (clio_pat_[A-Za-z0-9_-]{43})$/i);
    if (!bearer) return invalid();
    const admin = loadAdmin();
    const now = new Date().toISOString();
    const { data, error } = await admin.from('personal_access_tokens').select('id,user_id,scopes,last_used_at')
      .eq('token_hash', hashToken(bearer[1])).is('revoked_at', null).gt('expires_at', now).maybeSingle();
    check(error); if (!data) return invalid();
    const user = await admin.from('users').select('is_active').eq('id', data.user_id).maybeSingle();
    check(user.error);
    if (!user.data?.is_active) return denied(NextResponse.json({ error: '활성 사용자만 요청할 수 있습니다.' }, { status: 403 }));
    if (!data.scopes.includes(scope)) return denied(NextResponse.json({ error: '토큰 권한이 없습니다.' }, { status: 403 }));
    if (!data.last_used_at || Date.parse(data.last_used_at) < Date.now() - 300000) {
      check((await admin.from('personal_access_tokens').update({ last_used_at: now }).eq('id', data.id).is('revoked_at', null)
        .or(`last_used_at.is.null,last_used_at.lt.${new Date(Date.now() - 300000).toISOString()}`)).error);
    }
    return { error: null, userId: data.user_id as string, tokenId: data.id as string, admin };
  } catch (error) { return denied(errorResponse(error)); }
}
