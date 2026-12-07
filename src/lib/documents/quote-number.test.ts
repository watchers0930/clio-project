import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomQuoteNumber, serverQuoteInputs } from './quote-number';

/** documents 중복 조회를 기록하고, 정해 둔 번호들만 '이미 있음'으로 답하는 가짜 관리자 클라이언트 */
function fakeAdmin(taken: string[] = [], error: { code?: string } | null = null) {
  const lookups: string[] = [];
  const client = {
    from: (table: string) => {
      assert.equal(table, 'documents');
      return {
        select: () => ({
          eq: (column: string, value: string) => {
            assert.equal(column, 'input_values->>quote_no');
            lookups.push(value);
            return { limit: async () => (error ? { data: null, error } : { data: taken.includes(value) ? [{ id: 'x' }] : [], error: null }) };
          },
        }),
      };
    },
  };
  return { lookups, load: () => client as unknown as SupabaseClient };
}

/** 정해 둔 숫자를 차례로 내는 난수 — 번호 하나에 14자리 */
const seq = (...numbers: string[]) => {
  const all = numbers.join('').split('').map(Number);
  let i = 0;
  return () => all[i++];
};

test('견적번호 형식 — 숫자 8자리-3자리-3자리', () => {
  assert.equal(randomQuoteNumber(seq('01234567', '890', '123')), '01234567-890-123');
  for (let i = 0; i < 200; i++) assert.match(randomQuoteNumber(), /^\d{8}-\d{3}-\d{3}$/);
});

test('견적서 + 빈 견적번호 → 무작위 번호, 중복 조회 1회', async () => {
  const admin = fakeAdmin();
  assert.deepEqual(await serverQuoteInputs('견적서', { quote_no: '  ' }, admin.load, seq('11112222', '333', '444')), { quote_no: '11112222-333-444' });
  assert.deepEqual(admin.lookups, ['11112222-333-444']);
});

test('입력값에 견적번호 칸 자체가 없어도 붙인다', async () => {
  assert.match((await serverQuoteInputs('견적서', {}, fakeAdmin().load)).quote_no, /^\d{8}-\d{3}-\d{3}$/);
  assert.match((await serverQuoteInputs('견적서', null, fakeAdmin().load)).quote_no, /^\d{8}-\d{3}-\d{3}$/);
});

test('같은 번호가 이미 있으면 다시 뽑는다', async () => {
  const admin = fakeAdmin(['11111111-111-111']);
  const out = await serverQuoteInputs('견적서', {}, admin.load, seq('11111111', '111', '111', '22222222', '222', '222'));
  assert.deepEqual(out, { quote_no: '22222222-222-222' });
  assert.deepEqual(admin.lookups, ['11111111-111-111', '22222222-222-222']);
});

test('중복 조회가 실패해도 번호는 붙인다(생성은 막지 않음)', async () => {
  const out = await serverQuoteInputs('견적서', {}, fakeAdmin([], { code: 'PGRST000' }).load, seq('12345678', '123', '123'));
  assert.deepEqual(out, { quote_no: '12345678-123-123' });
});

test('직접 적은 견적번호는 그대로 두고, 견적서가 아니면 아무것도 하지 않는다', async () => {
  const admin = fakeAdmin();
  assert.deepEqual(await serverQuoteInputs('견적서', { quote_no: 'BMI-001' }, admin.load), {});
  assert.deepEqual(await serverQuoteInputs('휴가원', { quote_no: '' }, admin.load), {});
  assert.deepEqual(await serverQuoteInputs('견적서 검토', {}, admin.load), {});
  assert.equal(admin.lookups.length, 0);
});
