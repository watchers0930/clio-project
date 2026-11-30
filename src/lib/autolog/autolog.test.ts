import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AutologItem } from '@/types/autolog';
import { addDays, todayKst, weekStart, weekPeriod, documentCreatedAt } from './week';
import { checkWriteDate, itemSchema, normalizeKey, parse, targetSchema } from './item-request';
import { parseTokenIssue } from '@/lib/tokens/token-request';
import { mergeWeekRows, rowHash, rowsMarkdown } from './rows';
import { boundedText } from '@/lib/http/bounded-body';
function item(patch: Partial<AutologItem> = {}): AutologItem {
  return { id: '12345678-0000-4000-8000-000000000001', user_id: 'owner', work_date: '2026-12-01', task_key: 'test',
    title: '완료한 작업', content: '설명', progress: '완료', source: 'mcp', client: '', sync_status: 'pending', pending_reason: null,
    notified_at: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...patch };
}
test('KST day/week boundaries and future creation clamp', () => {
  assert.equal(todayKst(new Date('2026-11-30T15:00:00Z')), '2026-12-01');
  assert.equal(weekStart('2026-12-06'), '2026-11-30');
  assert.equal(weekStart('2026-12-07'), '2026-12-07');
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
  assert.equal(weekPeriod('2026-11-30', ['2026-12-06']), '2026-11-30 ~ 2026-12-06');
  assert.equal(documentCreatedAt('2026-12-01', new Date('2026-11-30T15:01:00Z')), '2026-11-30T15:01:00.000Z');
});
test('server input normalization, strict shapes and exact date window', () => {
  assert.equal(normalizeKey('  Hello_한글 ! '), 'hello-한글');
  assert.equal(parse(itemSchema, { title: '제목\n둘', progress: '진행\n60%\u0000' }).progress, '진행 60%');
  assert.throws(() => parse(itemSchema, { title: '제목', user_id: 'victim' }));
  assert.throws(() => parse(itemSchema, { title: 'x', date: '2026-02-30' }));
  assert.throws(() => parse(itemSchema, { title: 'x'.repeat(61) }));
  checkWriteDate('2026-11-18', '2026-12-01');
  assert.throws(() => checkWriteDate('2026-11-17', '2026-12-01'));
  assert.throws(() => checkWriteDate('2026-12-02', '2026-12-01'));
  assert.equal(parseTokenIssue({ name: '토큰', expiresInDays: 30, password: 'pw' }).expires_in_days, 30);
  assert.throws(() => parseTokenIssue({ name: '토큰', expiresInDays: 0, password: 'pw' }));
  assert.throws(() => parseTokenIssue({ name: '토큰', expiresInDays: 30 }), '로그인 비밀번호 없이는 발급 불가');
  assert.throws(() => parseTokenIssue({ name: '토큰', password: 'a'.repeat(73) }), '72바이트 초과');
  assert.deepEqual(parse(targetSchema, { weekStart: '2026-11-30', documentId: null }), { week_start: '2026-11-30', document_id: null });
});
test('marker identity, replacement, manual dates and notes remain intact', () => {
  const first = mergeWeekRows([], [item()]);
  const row = { ...first.rows[0], date: '직접 쓴 날짜', note: `비고 ${first.rows[0].note} 뒤 글` };
  const merged = mergeWeekRows([row], [item({ content: '새 설명', sync_status: 'applied' })]);
  assert.equal(merged.rows[0].date, '직접 쓴 날짜');
  assert.match(merged.rows[0].content, /새 설명/);
  assert.match(merged.rows[0].note, /비고.*뒤 글/);
  assert.match(merged.rows[0].note, /\[자동#12345678\.[0-9a-f]{4}\]/);
});
test('human edits require explicit restore; missing rows never reappear during reconciliation', () => {
  const first = mergeWeekRows([], [item()]);
  const edited = { ...first.rows[0], content: '사람이 수정' };
  assert.equal(mergeWeekRows([edited], [item({ sync_status: 'applied' })]).results[0].sync_status, 'user_edited');
  assert.equal(mergeWeekRows([edited], [item()], [item().id]).rows[0].content, first.rows[0].content);
  assert.equal(mergeWeekRows([], [item({ sync_status: 'applied' })]).rows.length, 0);
  assert.equal(mergeWeekRows([], [item({ sync_status: 'applied' })]).results[0].sync_status, 'missing_in_doc');
  assert.equal(mergeWeekRows([], [item({ sync_status: 'missing_in_doc' })], [item().id]).rows.length, 1);
  assert.equal(mergeWeekRows([], [item({ pending_reason: 'locked' })]).rows.length, 1);
});
test('removed marker reattaches, deleting removes only unmodified automatic rows', () => {
  const r = mergeWeekRows([], [item()]).rows[0];
  assert.equal(mergeWeekRows([{ ...r, note: '사람 비고' }], [item()]).rows.length, 1);
  assert.match(mergeWeekRows([{ ...r, note: '사람 비고' }], [item()]).rows[0].note, /사람 비고.*자동#/);
  assert.equal(mergeWeekRows([r], [item({ sync_status: 'deleting' })]).rows.length, 0);
  const edited = mergeWeekRows([{ ...r, content: '사람 글' }], [item({ sync_status: 'deleting' })]);
  assert.equal(edited.rows[0].content, '사람 글');
  assert.doesNotMatch(edited.rows[0].note, /자동#/);
  // 항목 기록이 없는(이미 지워진·남의) 표시 행은 보존 — 행 제거는 deleting 으로만(R13)
  assert.equal(mergeWeekRows([r], []).rows.length, 1);
});
test('insertion preserves manual row order, NFC hashing and markdown escape', () => {
  const manual = (s: string) => ({ date: '', content: s, progress: '', note: '' });
  const result = mergeWeekRows([manual('첫째'), manual('둘째')], [item()]);
  assert.equal(result.rows[0].content, '완료한 작업 — 설명');
  assert.deepEqual(result.rows.slice(1).map(r => r.content), ['첫째', '둘째']);
  assert.equal(rowHash({ content: 'é', progress: '' }), rowHash({ content: 'e\u0301', progress: '' }));
  assert.match(rowsMarkdown([manual('<script>|\n')]), /&lt;script&gt;\\\| /);
});
test('모르는 표시가 붙은 행(남의·지난주 자동 행 복사)은 해시가 맞아도 지우지 않는다 — 사람 행 비파괴(설계 §21.1 R13)', () => {
  const copied = mergeWeekRows([], [item({ work_date: '2026-11-24' })]).rows[0];
  const current = item({ id: 'abcdef12-0000-4000-8000-000000000001' });
  const result = mergeWeekRows([copied], [current]);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.find(r => r.note.includes('12345678')), copied);
  assert.deepEqual(mergeWeekRows([copied], []).rows, [copied], '내 항목이 하나도 없는 주에서도 보존');
  const multiple = { ...copied, note: `${copied.note} [자동#87654321.${rowHash(copied)}]` };
  assert.deepEqual(mergeWeekRows([multiple], []).rows, [multiple]);
});
test('행 제거는 이번 주 내 항목의 삭제(deleting)로만 — 해시가 다르면(사람이 고침) 표시만 떼고 행은 남김', () => {
  const mine = item();
  const row = mergeWeekRows([], [mine]).rows[0];
  assert.deepEqual(mergeWeekRows([row], [{ ...mine, sync_status: 'deleting' }]).rows, []);
  const edited = { ...row, content: '사람이 고친 문장' };
  const kept = mergeWeekRows([edited], [{ ...mine, sync_status: 'deleting' }]).rows;
  assert.equal(kept.length, 1); assert.equal(kept[0].content, '사람이 고친 문장'); assert.doesNotMatch(kept[0].note, /자동#/);
});
test('body limit applies even without Content-Length', async () => {
  await assert.rejects(boundedText(new Request('https://test/api', { method: 'POST', body: 'x'.repeat(65537) })), /64KB/);
  assert.equal(await boundedText(new Request('https://test/api', { method: 'POST', body: '한글' })), '한글');
});

test('작업키 충돌 방지(설계 §21 R5) — 기호만 있는 제목은 제목 해시로, 서로 다른 제목은 다른 키', async () => {
  const { dashboardKey } = await import('./items-service');
  const a = dashboardKey(undefined, '!!!'), b = dashboardKey(undefined, '???');
  assert.match(a, /^d-[0-9a-f]{8}$/); assert.match(b, /^d-[0-9a-f]{8}$/); assert.notEqual(a, b);
  assert.equal(dashboardKey(undefined, '현장 미팅'), 'd-현장-미팅');
  assert.equal(dashboardKey('d-keep', '무시'), 'd-keep');
});

test('화면 결과 색(설계 §21.1 R22) — 반영됨·변화 없음은 성공, 대기·직접 고친 행·충돌은 정보', async () => {
  const { describeResult } = await import('./result-text');
  assert.equal(describeResult({ state: 'applied', document_id: 'd' }).tone, 'success');
  assert.equal(describeResult({ state: 'locked', document_id: 'd' }).tone, 'info');
  assert.equal(describeResult({ state: 'forbidden', document_id: null }).message?.includes('forbidden'), false, '내부 상태값 노출 금지');
  assert.equal(describeResult({ status: 'created', item: item({ sync_status: 'applied' }), sync: { state: 'applied', document_id: 'd' } }).tone, 'success');
  assert.equal(describeResult({ status: 'created', item: item(), sync: { state: 'conflict', document_id: null } }).tone, 'info');
  assert.equal(describeResult({ status: 'updated', item: item({ sync_status: 'user_edited' }), sync: { state: 'applied', document_id: 'd' } }).tone, 'info');
  assert.equal(describeResult({ status: 'unchanged', item: item({ sync_status: 'dismissed' }), sync: null }).tone, 'info', '마감 항목은 성공 색이 아님(codex 반례)');
  assert.deepEqual(describeResult(null), { message: null, tone: 'success' });
});
