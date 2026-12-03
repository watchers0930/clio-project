import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { endAccessAfterPasswordReset } from './password-reset-cleanup';

// 관리자 재설정 뒤 정리: 남을 재설정하면 080 함수로 세션 전부 삭제, 자기 자신이면 지금 세션만 남김. 어느 단계가 실패해도 throw 하지 않는다
function fakes(opts: { rpcError?: boolean; tokenError?: boolean } = {}) {
  const log = { rpc: [] as unknown[], signOut: [] as unknown[], tables: [] as string[] };
  const q = (table: string) => {
    const b = {
      update() { return b; }, eq() { return b; }, is() { return b; }, gt() { return b; }, select() { return b; }, insert() { return b; },
      then(resolve: (r: unknown) => unknown) {
        return Promise.resolve(resolve(table === 'personal_access_tokens' && opts.tokenError
          ? { data: null, error: { code: 'XX000', message: 'db down' } } : { data: [], error: null }));
      },
    };
    return b;
  };
  const admin = {
    from(table: string) { log.tables.push(table); return q(table); },
    async rpc(name: string, args: unknown) { log.rpc.push([name, args]); return opts.rpcError ? { data: null, error: { code: '42883', message: 'missing' } } : { data: 3, error: null }; },
  } as unknown as SupabaseClient;
  const session = { auth: { async signOut(o: unknown) { log.signOut.push(o); return { error: null }; } } } as unknown as SupabaseClient;
  return { admin, session, log };
}

const quiet = async (fn: () => Promise<void>) => {
  const original = console.error; console.error = () => {};
  try { await fn(); } finally { console.error = original; }
};

test('다른 사용자를 재설정하면 토큰 폐기 + revoke_user_sessions(대상) 호출, 내 세션은 건드리지 않는다', async () => {
  const { admin, session, log } = fakes();
  await endAccessAfterPasswordReset({ admin, session, targetId: 'u1', actorId: 'admin1' });
  assert.ok(log.tables.includes('personal_access_tokens'));
  assert.deepEqual(log.rpc, [['revoke_user_sessions', { p_user: 'u1' }]]);
  assert.equal(log.signOut.length, 0);
});

test('자기 자신을 재설정하면 함수 대신 다른 세션만 로그아웃(지금 세션 유지)', async () => {
  const { admin, session, log } = fakes();
  await endAccessAfterPasswordReset({ admin, session, targetId: 'admin1', actorId: 'admin1' });
  assert.equal(log.rpc.length, 0);
  assert.deepEqual(log.signOut, [{ scope: 'others' }]);
});

test('080 미적용(함수 없음)·토큰 폐기 실패여도 예외 없이 끝난다 — 재설정 응답을 실패로 만들지 않게', async () => {
  const { admin, session, log } = fakes({ rpcError: true, tokenError: true });
  await quiet(() => endAccessAfterPasswordReset({ admin, session, targetId: 'u1', actorId: 'admin1' }));
  assert.equal(log.rpc.length, 1);
});
