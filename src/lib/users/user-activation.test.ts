import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { countUserRetainedRecords } from './user-activation';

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
