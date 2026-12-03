import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatQuoteNumber, serverQuoteInputs } from './quote-number';

/** rpc 호출을 기록하고 정해 둔 결과를 돌려주는 가짜 관리자 클라이언트 */
function fakeAdmin(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const client = { rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return result; } };
  return { calls, load: () => client as unknown as SupabaseClient };
}

test('견적번호 형식 — 3자리 채움, 1000부터는 그대로', () => {
  assert.equal(formatQuoteNumber(2026, 1), 'Q-2026-001');
  assert.equal(formatQuoteNumber(2026, 42), 'Q-2026-042');
  assert.equal(formatQuoteNumber(2026, 1234), 'Q-2026-1234');
});

test('견적서 + 빈 견적번호 → 그 해 다음 번호를 받아 붙인다', async () => {
  const admin = fakeAdmin({ data: 7, error: null });
  assert.deepEqual(await serverQuoteInputs('견적서', { quote_no: '  ' }, 2026, admin.load), { quote_no: 'Q-2026-007' });
  assert.deepEqual(admin.calls, [{ fn: 'next_quote_number', args: { p_year: 2026 } }]);
});

test('입력값에 견적번호 칸 자체가 없어도 채번한다', async () => {
  const admin = fakeAdmin({ data: 1, error: null });
  assert.deepEqual(await serverQuoteInputs('견적서', {}, 2026, admin.load), { quote_no: 'Q-2026-001' });
  assert.deepEqual(await serverQuoteInputs('견적서', null, 2026, admin.load), { quote_no: 'Q-2026-001' });
});

test('직접 적은 견적번호는 그대로 두고 번호를 쓰지 않는다', async () => {
  const admin = fakeAdmin({ data: 9, error: null });
  assert.deepEqual(await serverQuoteInputs('견적서', { quote_no: 'BMI-001' }, 2026, admin.load), {});
  assert.equal(admin.calls.length, 0);
});

test('견적서가 아니면 아무것도 하지 않는다', async () => {
  const admin = fakeAdmin({ data: 9, error: null });
  assert.deepEqual(await serverQuoteInputs('휴가원', { quote_no: '' }, 2026, admin.load), {});
  assert.deepEqual(await serverQuoteInputs('견적서 검토', {}, 2026, admin.load), {});
  assert.equal(admin.calls.length, 0);
});

test('채번 실패·이상한 결과는 빈칸으로 둔다(생성은 막지 않음)', async () => {
  assert.deepEqual(await serverQuoteInputs('견적서', {}, 2026, fakeAdmin({ data: null, error: { code: 'PGRST202' } }).load), {});
  assert.deepEqual(await serverQuoteInputs('견적서', {}, 2026, fakeAdmin({ data: '3', error: null }).load), {});
  assert.deepEqual(await serverQuoteInputs('견적서', {}, 2026, fakeAdmin({ data: 0, error: null }).load), {});
});
