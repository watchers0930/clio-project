import type { SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

/**
 * 계정관리 잠금·메모 잠금 비밀번호 — 두 잠금의 공용 규칙(단일 출처).
 * - 해시는 서버 권한(service role)으로만 읽고 쓴다(074 가 사용자 세션 조회를 막음, 응답에도 싣지 않음).
 * - 조회 오류는 예외 — 어떤 경로도 오류를 '잠금 미설정'으로 보지 않는다(fail-closed).
 *   예전엔 오류·시간 초과가 '미설정'으로 보여 새 비밀번호 설정 화면이 뜨고, 서버가 덮어쓰기를 허용했다.
 * - 잠금이 이미 있으면 바꾸거나 해제할 때 서버가 현재 비밀번호를 확인한다(세션만으로 잠금을 바꿔 우회하는 것 차단).
 */
export type LockColumn = 'account_lock_hash' | 'memo_lock_hash';

export const LOCK_MIN_LENGTH = 4;

export class LockStateUnavailable extends Error {}

export async function readLockHash(admin: SupabaseClient, userId: string, column: LockColumn): Promise<string | null> {
  const { data, error } = await admin.from('users').select(column).eq('id', userId).maybeSingle();
  if (error || !data) throw new LockStateUnavailable(error?.message ?? 'user row missing');
  const hash = (data as Record<string, unknown>)[column];
  return typeof hash === 'string' && hash ? hash : null;
}

export type LockChangeResult =
  | { ok: true; enabled: boolean; firstSetup: boolean }
  | { ok: false; status: 400 | 403 | 503; error: string };

/** 설정·변경(nextPassword 문자열)·해제(nextPassword null). 기존 잠금이 있으면 currentPassword 가 맞아야 한다. */
export async function changeLock(
  admin: SupabaseClient,
  input: { userId: string; column: LockColumn; currentPassword?: unknown; nextPassword: unknown },
): Promise<LockChangeResult> {
  let existing: string | null;
  try {
    existing = await readLockHash(admin, input.userId, input.column);
  } catch {
    return { ok: false, status: 503, error: '잠금 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
  }
  if (existing) {
    const current = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    if (!current || !(await bcrypt.compare(current, existing))) {
      return { ok: false, status: 403, error: '현재 비밀번호가 올바르지 않습니다.' };
    }
  }

  let nextHash: string | null = null;
  if (input.nextPassword !== null) {
    if (typeof input.nextPassword !== 'string' || input.nextPassword.length < LOCK_MIN_LENGTH) {
      return { ok: false, status: 400, error: `비밀번호는 ${LOCK_MIN_LENGTH}자 이상이어야 합니다.` };
    }
    nextHash = await bcrypt.hash(input.nextPassword, 10);
  } else if (!existing) {
    return { ok: true, enabled: false, firstSetup: false };
  }

  const { error } = await admin.from('users').update({ [input.column]: nextHash }).eq('id', input.userId);
  if (error) return { ok: false, status: 503, error: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
  return { ok: true, enabled: nextHash !== null, firstSetup: !existing && nextHash !== null };
}

/** 비밀번호 확인 — 잠금이 없으면 notSet, 조회 오류는 예외(LockStateUnavailable) */
export async function verifyLockPassword(
  admin: SupabaseClient, userId: string, column: LockColumn, password: unknown,
): Promise<{ valid: boolean; notSet: boolean }> {
  const hash = await readLockHash(admin, userId, column);
  if (!hash) return { valid: false, notSet: true };
  if (typeof password !== 'string' || !password) return { valid: false, notSet: false };
  return { valid: await bcrypt.compare(password, hash), notSet: false };
}
