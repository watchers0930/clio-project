import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseBill, revalidateTokenRows, verifyBill } from './bill-import';
import { checkDecisions } from './bill-match';
import type { FeeItem } from './types';
import { buildPreview } from './bill-import-service';
import type { SupabaseClient } from '@supabase/supabase-js';

const bill = (rows: string) => `2026년11월분 1,000 101동 101호 ${rows} 공급가액 1,000 부가세 0 비과세 0 과세합 1,000 기타항목 0`;
test('항목 사이 숫자와 표지 없는 0원 행은 차단한다', () => {
  for (const rows of ['2단지공용전기 1,000 과', '누락항목 0 정상항목 1,000 과']) {
    assert.ok(parseBill(bill(rows)).issues.some((i) => i.code === 'row_invalid' && i.severity === 'error'));
  }
});
test('차단 이슈가 있으면 서명하지 않고 토큰을 발급하지 않는다', async () => {
  const query = { select() { return this; }, order() { return this; }, limit() { return this; }, eq() { return this; }, then(resolve: (value: unknown) => void) { resolve({ data: [], error: null }); } };
  const db = { from() { return query; } } as unknown as SupabaseClient;
  const preview = await buildPreview(db, bill('2단지공용전기 1,000 과'), 'user');
  assert.equal(preview.token, null);
  assert.ok(preview.issues.some((issue) => issue.code === 'row_invalid'));
});
test('토큰의 기타 금액과 과세 표지를 재검증한다', () => {
  const parsed = parseBill(bill('정상항목 1,000 과'));
  const totals = { supply: 1000, vat: 0, exemptTotal: 0, taxableTotal: 1000, grandTotal: 1000, other: 0 };
  assert.equal(revalidateTokenRows(parsed.rows, { ...totals, other: 1 }), false);
  assert.equal(revalidateTokenRows([{ ...parsed.rows[0], name: '항목(비)' }], totals), false);
});

// 실제 2026년 11월분 고지서의 extractText 결과 구조(상호·사업자번호는 가림)
const NOV_2026 = '2026년11월분174,83000174,830일할계산174,830기업은행000-000000-00-000예금주:관리위원회전기 26553.3 26818 264.7 135.30 0 0 0수도 1 1 0 00 0 0 0입주자시험빌딩시험회사1동813호▶관리사무소02-0000-00002026 111동813호 79.13㎡시험회사174,83000174,830일할계산174,830공급가액부가세과세합비과세합기타항목146,98014,700161,68013,15002026 12 2811202679.13㎡1동813호시험회사일반관리비(과) 85,940 과 기본전기료 18,370 과일반관리비(비) 3,090 비 공동수도료 4,050 비 관리비공제 -13,760 과 장기수선충당금 3,590 비 세대전기료 40,660 과 공동전기료 15,770 과 전력기금 2,420 비 공급가액 146,980 부가세 14,700 비과세 13,150과세합 161,680 기타항목 0납부기한2026년12월28일174,830';

test('실제 11월분 고지서: 항목 10개·사용량·검산 4개가 모두 맞는다', () => {
  const parsed = parseBill(NOV_2026);
  const v = verifyBill(parsed);
  assert.equal(parsed.month, '2026-11');
  assert.deepEqual(parsed.rows.map((r) => [r.name, r.amount, r.taxType]), [
    ['일반관리비(과)', 85940, 'taxable'], ['기본전기료', 18370, 'taxable'], ['일반관리비(비)', 3090, 'exempt'],
    ['공동수도료', 4050, 'exempt'], ['관리비공제', -13760, 'taxable'], ['장기수선충당금', 3590, 'exempt'],
    ['세대전기료', 40660, 'taxable'], ['공동전기료', 15770, 'taxable'], ['전력기금', 2420, 'exempt'], ['부가세', 14700, 'vat'],
  ]);
  assert.equal(parsed.rows.find((r) => r.name === '세대전기료')?.usage, 264.7);
  assert.equal(v.checks.length, 4);
  assert.ok(v.checks.every((c) => c.ok));
  assert.deepEqual(v.issues, []);
});

test('항목 금액 하나가 틀리면 검산 실패로 막는다', () => {
  const v = verifyBill(parseBill(NOV_2026.replace('공동전기료 15,770 과', '공동전기료 15,700 과')));
  assert.ok(v.issues.some((i) => i.code === 'check_failed'));
});

test('고지서에 없는 항목의 이번 달 기록이 남으면 저장을 막는다(저장 후 합계 = 고지서 총액)', () => {
  const parsed = parseBill(NOV_2026);
  const v = verifyBill(parsed);
  const items: FeeItem[] = parsed.rows.map((r, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: r.name, unit: null, default_unit_price: null, tax_type: r.taxType, sort_order: i, is_active: true }));
  const extra: FeeItem = { id: '00000000-0000-4000-8000-999999999999', name: '수선비', unit: null, default_unit_price: null, tax_type: 'taxable', sort_order: 99, is_active: true };
  const preview = { token: 't', expiresAt: null, month: parsed.month, rows: parsed.rows, totals: parsed.totals, checks: v.checks, issues: v.issues, items: [...items, extra], matches: [], existing: [{ itemId: extra.id, amount: 5000, usage: null, unitPrice: null, amountOverridden: false }] };
  const decisions = parsed.rows.map((r, i) => ({ rowIndex: r.index, mode: 'existing' as const, itemId: items[i].id, rename: false }));
  const blocked = checkDecisions(preview, decisions, false);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blockers.some((b) => b.message.includes('수선비')));
  assert.equal(checkDecisions({ ...preview, existing: [] }, decisions, false).ok, true);
});

const FIXTURE = new URL('./__fixtures__/bill-2026-11.pdf', import.meta.url);
test('실제 고지서 PDF(로컬에만 있음) — extractText 결과로 검산 통과', { skip: !existsSync(FIXTURE) }, async () => {
  const { extractText } = await import('@/lib/ai/extract-text');
  const b = readFileSync(FIXTURE);
  const parsed = parseBill(await extractText(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'application/pdf', 'bill.pdf'));
  assert.equal(parsed.month, '2026-11');
  assert.equal(parsed.rows.length, 10);
  assert.deepEqual(verifyBill(parsed).issues, []);
});
