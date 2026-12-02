import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AutologItem } from '@/types/autolog';
import { addDays, dateLabel, todayKst, weekStart, weekPeriod, documentCreatedAt } from './week';
import { checkWriteDate, itemSchema, normalizeKey, parse, targetSchema } from './item-request';
import { parseTokenIssue } from '@/lib/tokens/token-request';
import { parseWorkRows } from '@/lib/documents/weekly-work-rows';
import { itemContent, mergeWeekRows, reconcileSavedRows, rowHash, rowsMarkdown } from './rows';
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
  const merged = mergeWeekRows([row], [item({ title: '새 결과', sync_status: 'applied' })]);
  assert.equal(merged.rows[0].date, '직접 쓴 날짜');
  assert.equal(merged.rows[0].content, '새 결과');
  assert.match(merged.rows[0].note, /비고.*뒤 글/);
  assert.doesNotMatch(merged.rows[0].note, /자동#/, '비고에는 표식을 넣지 않는다');
  assert.match(merged.rows[0].auto ?? '', /^12345678\.[0-9a-f]{4}$/);
});
test('옛 비고 표식은 다음 반영 때 숨은 칸으로 옮기고, 파서는 숨은 칸을 유지·위조 형식은 버린다', () => {
  const legacy = { date: '12/01 (화)', content: '완료한 작업 — 설명', progress: '완료', note: '사람 비고 [자동#12345678.0000]' };
  const moved = mergeWeekRows([legacy], [item({ sync_status: 'applied' })], [item().id]).rows;
  assert.equal(moved.length, 1);
  assert.equal(moved[0].note, '사람 비고');
  assert.match(moved[0].auto ?? '', /^12345678\.[0-9a-f]{4}$/);
  const json = JSON.stringify([{ ...moved[0] }, { date: '', content: '사람', progress: '', note: '', auto: '<script>' }]);
  const parsed = parseWorkRows(json);
  assert.ok(parsed.ok);
  if (parsed.ok) { assert.equal(parsed.rows[0].auto, moved[0].auto); assert.equal('auto' in parsed.rows[1], false); }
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
  const unmarked = { date: r.date, content: r.content, progress: r.progress, note: '사람 비고' };
  assert.equal(mergeWeekRows([unmarked], [item()]).rows.length, 1);
  assert.equal(mergeWeekRows([unmarked], [item()]).rows[0].note, '사람 비고');
  assert.match(mergeWeekRows([unmarked], [item()]).rows[0].auto ?? '', /^12345678\./);
  assert.equal(mergeWeekRows([r], [item({ sync_status: 'deleting' })]).rows.length, 0);
  const edited = mergeWeekRows([{ ...r, content: '사람 글' }], [item({ sync_status: 'deleting' })]);
  assert.equal(edited.rows[0].content, '사람 글');
  assert.doesNotMatch(edited.rows[0].note, /자동#/);
  assert.equal(edited.rows[0].auto, undefined);
  // 항목 기록이 없는(이미 지워진·남의) 표시 행은 보존 — 행 제거는 deleting 으로만(R13)
  assert.equal(mergeWeekRows([r], []).rows.length, 1);
});
test('insertion preserves manual row order, NFC hashing and markdown escape', () => {
  const manual = (s: string) => ({ date: '', content: s, progress: '', note: '' });
  const result = mergeWeekRows([manual('첫째'), manual('둘째')], [item()]);
  assert.equal(result.rows[0].content, '완료한 작업');
  assert.deepEqual(result.rows.slice(1).map(r => r.content), ['첫째', '둘째']);
  assert.equal(rowHash({ content: 'é', progress: '' }), rowHash({ content: 'e\u0301', progress: '' }));
  assert.match(rowsMarkdown([manual('<script>|\n')]), /&lt;script&gt;\\\| /);
});
test('모르는 표시가 붙은 행(남의·지난주 자동 행 복사)은 해시가 맞아도 지우지 않는다 — 사람 행 비파괴(설계 §21.1 R13)', () => {
  const copied = mergeWeekRows([], [item({ work_date: '2026-11-24' })]).rows[0];
  const current = item({ id: 'abcdef12-0000-4000-8000-000000000001' });
  const result = mergeWeekRows([copied], [current]);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.find(r => r.auto?.startsWith('12345678')), copied);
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
  assert.equal(kept.length, 1); assert.equal(kept[0].content, '사람이 고친 문장'); assert.doesNotMatch(kept[0].note, /자동#/); assert.equal(kept[0].auto, undefined);
});
test('표식이 섞인 행은 사람 행 — 남의 숨은 표식+내 비고 표식이면 지우거나 덮지 않는다(codex HIGH 반례)', () => {
  const mine = item();
  const row = mergeWeekRows([], [mine]).rows[0];
  const mixed = { ...row, auto: 'abcdef12.0000', note: `[자동#12345678.${rowHash(row)}]` };
  assert.equal(mergeWeekRows([mixed], [{ ...mine, sync_status: 'deleting' }]).rows.length, 1);
  assert.equal(mergeWeekRows([mixed], [{ ...mine, content: '바뀐 설명', sync_status: 'applied' }]).rows[0].content, row.content);
  const legacyTwo = { ...row, auto: undefined, note: `[자동#87654321.0000] [자동#12345678.${rowHash(row)}]` };
  assert.equal(mergeWeekRows([legacyTwo], [{ ...mine, sync_status: 'deleting' }]).rows.length, 1);
});
test('A·B 표식이 섞인 행은 A 삭제 뒤에도 B 가 다시 잡지 않는다 — 섞인 행은 끝까지 사람 행(codex HIGH 2차 반례)', () => {
  const a = item(), b = item({ id: 'abcdef12-0000-4000-8000-000000000002', content: '다른 일' });
  const row = { date: '12/01 (화)', content: itemContent(b), progress: '완료', note: '사람 메모 [자동#12345678.0000]', auto: `abcdef12.${rowHash({ content: itemContent(b), progress: '완료' })}` };
  const once = mergeWeekRows([row], [{ ...a, sync_status: 'deleting' }, { ...b, sync_status: 'deleting' }]);
  assert.deepEqual(once.rows, [row]);
  const twice = mergeWeekRows([row], [{ ...b, content: '바뀜', sync_status: 'applied' }]);
  assert.deepEqual(twice.rows, [row]);
  const sameItemTwoHashes = { ...row, auto: undefined, note: `[자동#12345678.${rowHash(row)}] [자동#12345678.0000]` };
  assert.deepEqual(mergeWeekRows([sameItemTwoHashes], [{ ...a, sync_status: 'applied' }]).rows, [sameItemTwoHashes]);
});
test('표식 없는 사람 행은 내용이 같아도 항목 삭제로 지우지 않는다(codex HIGH 3차 반례)', () => {
  const human = { date: '직접', content: itemContent(item()), progress: item().progress, note: '사람' };
  assert.deepEqual(mergeWeekRows([human], [item({ sync_status: 'deleting' })]).rows, [human]);
});
test('사람이 고친 옛 행도 비고 표식은 숨은 칸으로 옮기고 사람 수정 판정은 유지(codex MED)', () => {
  const legacy = { date: '12/01 (화)', content: '사람이 고친 문장', progress: '완료', note: '메모 [자동#12345678.0000]' };
  const once = mergeWeekRows([legacy], [item({ sync_status: 'applied' })]);
  assert.equal(once.results[0].sync_status, 'user_edited');
  assert.equal(once.rows[0].note, '메모');
  assert.equal(once.rows[0].auto, '12345678.0000');
  assert.equal(mergeWeekRows(once.rows, [item({ sync_status: 'user_edited' })]).results[0].sync_status, 'user_edited');
  assert.equal(mergeWeekRows(once.rows, [item({ sync_status: 'user_edited' })]).rows[0].content, '사람이 고친 문장');
});
test('자동 행에는 진행율을 넣지 않는다 — 예전에 진행률이 저장된 항목도 다음 반영 때 비움(12-01 대장)', () => {
  const merged = mergeWeekRows([], [item({ progress: '완료' })]);
  assert.equal(merged.rows[0].progress, '');
  const legacy = { ...merged.rows[0], progress: '완료' };
  const migrated = mergeWeekRows([{ ...legacy, auto: `12345678.${rowHash(legacy)}` }], [item({ progress: '완료', sync_status: 'applied' })]);
  assert.equal(migrated.rows[0].progress, '');
  assert.equal(migrated.results[0].sync_status, 'applied');
});
test('문서 줄에는 제목만 — 부가 설명은 넣지 않고, 예전 "제목 — 설명" 자동 줄도 다음 반영 때 제목만으로(12-01 대장)', () => {
  const it = item({ title: '결과 요약', content: '부가 설명' });
  assert.equal(mergeWeekRows([], [it]).rows[0].content, '결과 요약');
  const legacy = { date: '12/01 (화)', content: '결과 요약 — 부가 설명', progress: '', note: '' };
  const old = { ...legacy, auto: `12345678.${rowHash(legacy)}` };
  const next = mergeWeekRows([old], [{ ...it, sync_status: 'applied' }]);
  assert.equal(next.rows[0].content, '결과 요약'); assert.equal(next.results[0].sync_status, 'applied');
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

test('자동 날짜는 요일 없이 MM/DD — 손대지 않은 옛 자동 줄(MM/DD (요))은 다음 반영 때 새 표기로, 사람이 고친 날짜는 유지(12-01 대장)', () => {
  assert.equal(dateLabel('2026-12-01'), '12/01');
  const fresh = mergeWeekRows([], [item()]);
  assert.equal(fresh.rows[0].date, '12/01');
  const legacy = { ...fresh.rows[0], date: '12/01 (화)' };
  assert.equal(mergeWeekRows([legacy], [item({ title: '완료한 작업 갱신' })]).rows[0].date, '12/01');
  const human = { ...fresh.rows[0], date: '12/01 오전' };
  assert.equal(mergeWeekRows([human], [item({ title: '완료한 작업 갱신' })]).rows[0].date, '12/01 오전');
});

test('reconcileSavedRows: 편집 중 자동기록이 넣고·지우고·고친 행을 화면 저장이 되돌리지 않는다', () => {
  const auto = (id8: string, content: string, extra: Partial<{ date: string; note: string }> = {}) => {
    const base = { date: '12/01', content, progress: '', note: '', ...extra };
    return { ...base, auto: `${id8}.${rowHash(base)}` };
  };
  const human = { date: '12/01', content: '사람이 쓴 줄', progress: '', note: '' };
  const a = auto('aaaaaaaa', 'A'), b = auto('bbbbbbbb', 'B'), c = auto('cccccccc', 'C');
  const seenAB = ['aaaaaaaa', 'bbbbbbbb'];
  // 추가: 못 본 C 는 보존
  assert.deepEqual(reconcileSavedRows([a, b, c], [a, b, human], seenAB).map(r => r.content), ['A', 'B', 'C', '사람이 쓴 줄']);
  // 삭제: 화면이 봤고 손대지 않은 B 가 DB 에서 지워졌으면 되살리지 않는다
  assert.deepEqual(reconcileSavedRows([a], [a, b, human], seenAB).map(r => r.content), ['A', '사람이 쓴 줄']);
  // 삭제됐어도 사람이 고친 B 는 화면 값 그대로 남긴다(사람 내용 비파괴)
  const bEdited = { ...b, content: 'B 를 사람이 고침' };
  assert.deepEqual(reconcileSavedRows([a], [a, bEdited], seenAB).map(r => r.content), ['A', 'B 를 사람이 고침']);
  // 갱신: 손대지 않은 B 는 DB 최신 내용으로, 화면에서 바꾼 날짜·비고는 유지
  const bNew = auto('bbbbbbbb', 'B 새 제목');
  const bWithNote = { ...b, date: '12/02', note: '메모' };
  const merged = reconcileSavedRows([a, bNew], [a, bWithNote], seenAB);
  assert.deepEqual(merged[1], { date: '12/02', content: 'B 새 제목', progress: '', note: '메모', auto: bNew.auto });
  // 갱신: 사람이 고친 B 는 DB 최신 내용으로 덮지 않는다
  assert.equal(reconcileSavedRows([a, bNew], [a, bEdited], seenAB)[1].content, 'B 를 사람이 고침');
  // 옛 비고 표식 행을 화면이 보내도 새 형식 행과 두 줄이 되지 않는다
  const legacyB = { date: '12/01', content: 'B', progress: '', note: `[자동#bbbbbbbb.${rowHash({ content: 'B', progress: '' })}]` };
  const fromLegacy = reconcileSavedRows([a, b], [a, legacyB], ['aaaaaaaa']);
  assert.equal(fromLegacy.length, 2);
  assert.deepEqual(fromLegacy[1], b);
  // 변화가 없으면 보낸 그대로(행 수·순서·값 불변)
  assert.deepEqual(reconcileSavedRows([a, b, human], [a, human, b], seenAB), [a, human, b]);
  // 병합 결과는 다음 자동기록 반영에서 그대로 유지된다(상태 applied, 행 불변)
  const itemB = item({ id: 'bbbbbbbb-0000-4000-8000-000000000001', title: 'B 새 제목', sync_status: 'applied' });
  const next = mergeWeekRows(merged.filter(r => r.auto?.startsWith('bbbbbbbb')), [itemB]);
  assert.equal(next.results[0].sync_status, 'applied');
  assert.equal(next.rows[0].content, 'B 새 제목');
});
