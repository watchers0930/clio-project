import type { SupabaseClient } from '@supabase/supabase-js';
import { recordAuditEvent } from '@/lib/audit';
import { revokeUserTokens } from '@/lib/tokens/personal-tokens';

/**
 * 관리자 비밀번호 재설정 뒤 정리 — 대상 사용자의 AI 연결 토큰 폐기 + 로그인 세션 종료.
 * 본인 변경(api/auth/password)이 하는 '다른 기기 로그아웃·토큰 폐기'를 관리자 경로에도 맞춘다.
 * 각 단계 실패는 로그만 남긴다 — 재설정 자체는 이미 끝났으므로 응답을 실패로 만들지 않는다(설계 §21 R2 와 같은 정책).
 * 관리자가 자기 자신을 재설정하면 지금 쓰는 세션은 남기고 다른 세션만 끝낸다(본인 변경과 같음).
 */
export async function endAccessAfterPasswordReset(opts: {
  admin: SupabaseClient;
  session: SupabaseClient;
  targetId: string;
  actorId: string;
}) {
  const { admin, session, targetId, actorId } = opts;
  try { await revokeUserTokens(admin, targetId, 'password_changed', actorId); }
  catch (e) { console.error('[password-reset] token revoke:', e instanceof Error ? e.message : 'unknown'); }

  if (targetId === actorId) {
    const { error } = await session.auth.signOut({ scope: 'others' });
    if (error) console.error('[password-reset] sign out others:', error.message);
    return;
  }
  // 080 revoke_user_sessions — 세션 삭제 시 갱신 토큰도 연쇄 삭제, 남은 접근 토큰은 Auth 서버가 거부
  const { data, error } = await admin.rpc('revoke_user_sessions', { p_user: targetId });
  if (error) {
    console.error('[password-reset] session revoke:', error.code ?? error.message);
    return;
  }
  await recordAuditEvent(admin, {
    userId: targetId, action: 'auth.sessions.revoke', targetType: 'user', targetId,
    details: { reason: 'password_changed', count: typeof data === 'number' ? data : null, actor: actorId },
  });
}
