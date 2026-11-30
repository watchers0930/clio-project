import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { changeLock, LockStateUnavailable, readLockHash, verifyLockPassword } from './lock-secret';

function admin(row: Record<string, unknown> | null, opts: { readError?: boolean; writeError?: boolean } = {}) {
  const updates: unknown[] = [];
  const client = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.readError ? null : row, error: opts.readError ? { message: 'db down' } : null }) }) }),
      update: (values: unknown) => ({ eq: async () => { updates.push(values); return { error: opts.writeError ? { message: 'x' } : null }; } }),
    }),
  } as unknown as SupabaseClient;
  return { client, updates };
}

test('조회 오류는 예외 — 어떤 경로도 "미설정"으로 보지 않는다', async () => {
  await assert.rejects(readLockHash(admin(null, { readError: true }).client, 'u', 'account_lock_hash'), LockStateUnavailable);
  await assert.rejects(readLockHash(admin(null).client, 'u', 'account_lock_hash'), LockStateUnavailable, '사용자 행 없음도 예외');
  const failed = await changeLock(admin(null, { readError: true }).client, { userId: 'u', column: 'account_lock_hash', nextPassword: 'abcd' });
  assert.deepEqual(failed.ok ? null : failed.status, 503);
});

test('기존 잠금이 있으면 현재 비밀번호 없이 바꾸거나 풀 수 없다(세션만으로 우회 차단)', async () => {
  const hash = await bcrypt.hash('old-pass', 4);
  for (const [currentPassword, nextPassword] of [[undefined, 'new-pass'], ['wrong', 'new-pass'], [undefined, null], ['wrong', null]] as const) {
    const { client, updates } = admin({ memo_lock_hash: hash });
    const r = await changeLock(client, { userId: 'u', column: 'memo_lock_hash', currentPassword, nextPassword });
    assert.equal(r.ok ? null : r.status, 403);
    assert.equal(updates.length, 0, '거부 시 저장하지 않는다');
  }
  const { client, updates } = admin({ memo_lock_hash: hash });
  const ok = await changeLock(client, { userId: 'u', column: 'memo_lock_hash', currentPassword: 'old-pass', nextPassword: null });
  assert.ok(ok.ok && !ok.enabled);
  assert.deepEqual(updates, [{ memo_lock_hash: null }]);
});

test('처음 설정은 현재 비밀번호 없이 가능, 4자 미만은 400', async () => {
  const first = admin({ account_lock_hash: null });
  const r = await changeLock(first.client, { userId: 'u', column: 'account_lock_hash', nextPassword: 'abcd' });
  assert.ok(r.ok && r.enabled && r.firstSetup);
  const short = await changeLock(admin({ account_lock_hash: null }).client, { userId: 'u', column: 'account_lock_hash', nextPassword: 'abc' });
  assert.equal(short.ok ? null : short.status, 400);
});

test('검증: 미설정은 notSet, 맞으면 valid', async () => {
  const hash = await bcrypt.hash('pw12', 4);
  assert.deepEqual(await verifyLockPassword(admin({ memo_lock_hash: null }).client, 'u', 'memo_lock_hash', 'x'), { valid: false, notSet: true });
  assert.deepEqual(await verifyLockPassword(admin({ memo_lock_hash: hash }).client, 'u', 'memo_lock_hash', 'pw12'), { valid: true, notSet: false });
});
