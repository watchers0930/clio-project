import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { revokeUserTokens } from './personal-tokens';

// 활성 토큰만 폐기하고, 폐기 수와 사유를 감사 기록에 남기는지 — 비밀번호 변경 화면이 이 수로 안내 문구를 고른다
function fakeClient(revokedIds: string[]) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const client = {
    from(table: string) {
      const q = {
        update(...args: unknown[]) { calls.push({ table, op: 'update', args }); return q; },
        insert(...args: unknown[]) { calls.push({ table, op: 'insert', args }); return q; },
        eq(...args: unknown[]) { calls.push({ table, op: 'eq', args }); return q; },
        is(...args: unknown[]) { calls.push({ table, op: 'is', args }); return q; },
        gt(...args: unknown[]) { calls.push({ table, op: 'gt', args }); return q; },
        select() { return q; },
        then(resolve: (r: unknown) => unknown) {
          return Promise.resolve(resolve({ data: table === 'personal_access_tokens' ? revokedIds.map((id) => ({ id })) : null, error: null }));
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test('비밀번호 변경 사유로 그 사용자의 활성 토큰만 폐기하고 개수를 돌려준다', async () => {
  const { client, calls } = fakeClient(['a', 'b']);
  assert.equal(await revokeUserTokens(client, 'u1', 'password_changed'), 2);
  const tokenCalls = calls.filter((c) => c.table === 'personal_access_tokens');
  assert.deepEqual(tokenCalls.find((c) => c.op === 'eq')?.args, ['user_id', 'u1']);
  assert.deepEqual(tokenCalls.find((c) => c.op === 'is')?.args, ['revoked_at', null]);
  assert.equal(tokenCalls.find((c) => c.op === 'gt')?.args[0], 'expires_at');
  const audit = calls.find((c) => c.table !== 'personal_access_tokens' && c.op === 'insert');
  assert.match(JSON.stringify(audit?.args), /"reason":"password_changed"/);
  assert.match(JSON.stringify(audit?.args), /"count":2/);
  assert.match(JSON.stringify(audit?.args), /"actor":"u1"/);
});

test('관리자 재설정이면 감사 기록의 actor 가 관리자로 남는다', async () => {
  const { client, calls } = fakeClient(['a']);
  await revokeUserTokens(client, 'u1', 'password_changed', 'admin1');
  const audit = calls.find((c) => c.table !== 'personal_access_tokens' && c.op === 'insert');
  assert.match(JSON.stringify(audit?.args), /"user_id":"u1"/);
  assert.match(JSON.stringify(audit?.args), /"actor":"admin1"/);
});

test('사유를 주지 않으면 기존 호출(비활성화)과 같이 deactivated 로 기록, 폐기할 토큰이 없으면 0', async () => {
  const { client, calls } = fakeClient([]);
  assert.equal(await revokeUserTokens(client, 'u1'), 0);
  const audit = calls.find((c) => c.table !== 'personal_access_tokens' && c.op === 'insert');
  assert.match(JSON.stringify(audit?.args), /"reason":"deactivated"/);
});
