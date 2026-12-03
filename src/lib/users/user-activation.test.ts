import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { countUserRetainedRecords, syncAuthBanOrRevert } from './user-activation';

test('영구 삭제 전 확인은 대량이체 공용 장부 5개 테이블까지 센다 — 장부 주인을 지우면 장부가 사라지므로', async () => {
  const tables: string[] = [];
  const query = (table: string) => {
    tables.push(table);
    const q = {
      select() { return q; }, eq() { return q; }, in() { return q; }, or() { return q; }, limit() { return q; },
      then(resolve: (r: unknown) => unknown) { return Promise.resolve(resolve({ data: [], count: table === 'fixed_expenses' ? 3 : 0, error: null })); },
    };
    return q;
  };
  const admin = { from: query } as unknown as SupabaseClient;
  const total = await countUserRetainedRecords(admin, 'user');
  for (const t of ['transfer_payees', 'transfer_items', 'fixed_expenses', 'fixed_expense_settings', 'monthly_expenses']) {
    assert.ok(tables.includes(t), `${t} 확인 누락`);
  }
  assert.ok(total >= 3);
});

test('tokens revoke only after successful deactivation; activation and rollback do not revoke', async () => {
  for (const [active, banFails, expectedTokens] of [[false, false, true], [true, false, false], [false, true, false], [true, true, false]]) {
    const tables: string[] = [];
    const q = {
      update() { return q; }, eq() { return q; }, is() { return q; }, insert() { return q; }, select() { return q; }, gt() { return q; },
      then(resolve: (r: unknown) => unknown) { return Promise.resolve(resolve({ error: null })); },
    };
    const admin = { auth: { admin: { updateUserById: async () => ({ error: banFails ? { message: 'test', status: 500 } : null }) } },
      from(table: string) { tables.push(table); return q; } } as unknown as SupabaseClient;
    assert.equal(await syncAuthBanOrRevert(admin, 'user', active), !banFails);
    assert.equal(tables.includes('personal_access_tokens'), expectedTokens);
    assert.equal(tables.includes('users'), banFails);
  }
});

test('토큰 폐기가 실패해도 비활성화 결과는 성공 유지 — 폐기 예외가 사용자 수정 API 를 500 으로 만들지 않게(설계 §21 R2)', async () => {
  const q = {
    update() { return q; }, eq() { return q; }, is() { return q; }, insert() { return q; }, select() { return q; }, gt() { return q; },
    then(resolve: (r: unknown) => unknown) { return Promise.resolve(resolve({ error: { code: 'XX000', message: 'db down' } })); },
  };
  const admin = { auth: { admin: { updateUserById: async () => ({ error: null }) } }, from() { return q; } } as unknown as SupabaseClient;
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    assert.equal(await syncAuthBanOrRevert(admin, 'user', false), true);
  } finally { console.error = original; }
  assert.ok(errors.length >= 1, '폐기 실패는 로그로 남긴다');
});
