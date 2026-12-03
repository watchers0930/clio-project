import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { recordAuditEvent } from '@/lib/audit';
import { createNotifications } from '@/lib/notifications/create-notification';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { verifyCurrentPassword } from '@/lib/auth/password-change';
import { consumeBudget } from '@/lib/http/rate-limit';
import { ApiError } from '@/lib/http/api-error';
import type { TokenIssueInput } from './token-request';

// 개인 접근 토큰 — 발급(로그인 비밀번호 재확인)·목록·폐기. 평문 토큰은 발급 응답에서만, 저장은 sha256.
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const COLUMNS = 'id,name,token_prefix,scopes,created_at,expires_at,last_used_at,revoked_at';
const admin = (): SupabaseClient => createAdminSupabaseClient();

function tokenDbCheck(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.message?.includes('token_limit')) throw new ApiError('활성 토큰은 최대 5개까지 발급할 수 있습니다.');
  if (error.code === '42501') throw new ApiError('요청 권한이 없습니다.', 403);
  if (error.code === '22023') throw new ApiError('입력값을 확인해 주세요.');
  throw new ApiError('토큰 처리에 실패했습니다. 다시 시도해 주세요.', 503);
}

export async function listTokens(userId: string) {
  const { data, error } = await admin().from('personal_access_tokens').select(COLUMNS).eq('user_id', userId).is('revoked_at', null)
    .gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(5);
  tokenDbCheck(error);
  return data ?? [];
}

/**
 * 발급 전 로그인 비밀번호 재확인(설계 D8) — 열린 세션 하나만으로 장기 토큰을 만들지 못하게.
 * 시도는 맞든 틀리든 먼저 센다(15분 5회) — 대입을 막으려면 확인 전에 세야 한다.
 */
export async function verifyIssuer(userId: string, password: string, client = admin()) {
  try {
    await consumeBudget(client, userId, 'pat:verify', { limit: 5, windowSeconds: 900 });
  } catch (e) {
    if (e instanceof ApiError) {
      throw new ApiError(e.status === 429 ? '비밀번호 확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' : '잠시 후 다시 시도해 주세요.', e.status, e.extra);
    }
    throw e;
  }
  const { data, error } = await client.from('users').select('email').eq('id', userId).maybeSingle();
  tokenDbCheck(error);
  if (!data?.email) throw new ApiError('사용자 정보를 확인할 수 없습니다.', 403);
  const check = await verifyCurrentPassword(data.email as string, password);
  if (check === 'wrong') throw new ApiError('로그인 비밀번호가 올바르지 않습니다.', 400, { code: 'wrong_password' });
  if (check === 'error') throw new ApiError('비밀번호 확인 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.', 503);
}

export async function createToken(userId: string, body: Pick<TokenIssueInput, 'name' | 'expires_in_days'>) {
  const token = `clio_pat_${randomBytes(32).toString('base64url')}`;
  const client = admin();
  const { data, error } = await client.rpc('autolog_create_token', { p_user: userId, p_name: body.name,
    p_hash: hashToken(token), p_prefix: token.slice(0, 17), p_days: body.expires_in_days });
  tokenDbCheck(error);
  await recordAuditEvent(client, { userId, action: 'pat.create', targetType: 'personal_access_token', targetId: data.id, details: { name: body.name, expires_in_days: body.expires_in_days } });
  await createNotifications(client, { recipientIds: [userId], actorId: null, type: 'autolog_token', title: '주간업무 개인 토큰이 발급되었습니다', body: body.name, link: '/settings?tab=autolog' });
  const safe = Object.fromEntries(COLUMNS.split(',').map((k) => [k, data[k]]));
  return { ...safe, token };
}

export async function revokeToken(userId: string, id: string) {
  const client = admin();
  const { data, error } = await client.from('personal_access_tokens').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).eq('id', id).is('revoked_at', null).select('id').maybeSingle();
  tokenDbCheck(error);
  if (!data) throw new ApiError('토큰을 찾을 수 없습니다.', 404);
  await recordAuditEvent(client, { userId, action: 'pat.revoke', targetType: 'personal_access_token', targetId: id });
  return { id, revoked: true };
}

/**
 * 그 사람의 활성 토큰 전부 폐기 — 비활성화·비밀번호 변경(본인·관리자 재설정) 때. 폐기한 개수를 돌려준다.
 * 호출부가 실패를 삼킨다(설계 §21 R2 — 폐기 실패가 비활성화·비밀번호 변경 자체를 실패로 만들지 않게).
 */
export async function revokeUserTokens(
  client: SupabaseClient, userId: string,
  reason: 'deactivated' | 'password_changed' = 'deactivated', actorId: string = userId,
) {
  // 만료된 토큰은 이미 쓸 수 없으므로 대상에서 뺀다 — 개수가 목록·발급 한도와 같은 기준(expires_at > now)이 되게
  const now = new Date().toISOString();
  const { data, error } = await client.from('personal_access_tokens').update({ revoked_at: now }).eq('user_id', userId).is('revoked_at', null).gt('expires_at', now).select('id');
  tokenDbCheck(error);
  const count = data?.length ?? 0;
  // userId = 토큰 주인, actor = 실제로 한 사람(관리자 재설정이면 관리자)
  await recordAuditEvent(client, { userId, action: 'pat.revoke', targetType: 'user', targetId: userId, details: { reason, count, actor: actorId } });
  return count;
}
