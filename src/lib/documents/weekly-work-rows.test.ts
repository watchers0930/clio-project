import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collapseRepeatedDates, keepUnchangedWeekFields, keepUnseenAutoRows, workRowsHaveProgress } from './weekly-work-rows';
import { buildWorkRowsHeadHtml, buildWorkRowsHtml } from '@/lib/renderers/template-render-data';

const row = (date: string, content: string, progress = '', note = '') => ({ date, content, progress, note });

test('같은 날짜가 이어지면 첫 줄에만 — 떨어져 다시 나오면 다시 보이고, 원본 행은 바꾸지 않는다', () => {
  const rows = [row('12/01 (화)', 'a'), row('12/01 (화)', 'b'), row('12/01 (화)', 'c'), row('12/02 (수)', 'd'), row('12/01 (화)', 'e'), row('', 'f'), row('', 'g')];
  assert.deepEqual(collapseRepeatedDates(rows).map(r => r.date), ['12/01 (화)', '', '', '12/02 (수)', '12/01 (화)', '', '']);
  assert.equal(rows[1].date, '12/01 (화)', '저장 데이터(입력 배열)는 그대로');
});

test('진행율 칸은 진행율이 적힌 줄이 하나라도 있을 때만', () => {
  assert.equal(workRowsHaveProgress([row('1', 'a'), row('2', 'b', '  ')]), false);
  assert.equal(workRowsHaveProgress([row('1', 'a'), row('2', 'b', '50%')]), true);
  assert.equal(workRowsHaveProgress([]), false);
});

test('HTML 표: 진행율 없는 문서는 3칸·넓은 내용 칸, 있는 문서는 4칸 그대로(결재 문서 보존)', () => {
  const none = JSON.stringify([row('12/01 (화)', 'a'), row('12/01 (화)', 'b')]);
  assert.doesNotMatch(buildWorkRowsHeadHtml(none), /진행율|c-progress/);
  assert.match(buildWorkRowsHeadHtml(none), /c-content-wide/);
  const body = buildWorkRowsHtml(none);
  assert.equal((body.match(/<td/g) ?? []).length, 6, '2줄 × 3칸');
  assert.equal((body.match(/12\/01 \(화\)/g) ?? []).length, 1, '같은 날짜는 한 번만');
  const legacy = JSON.stringify([row('10/22 (목)', 'a', '완료'), row('10/22 (목)', 'b')]);
  assert.match(buildWorkRowsHeadHtml(legacy), /<th>진행율<\/th>/);
  assert.equal((buildWorkRowsHtml(legacy).match(/<td/g) ?? []).length, 8, '2줄 × 4칸');
  assert.match(buildWorkRowsHtml(legacy), />완료</);
});

test('빈 표·손상 데이터는 3칸 빈 줄 하나 — 머리와 칸 수가 맞는다', () => {
  for (const raw of ['', '[]', '{', 'null']) {
    assert.equal((buildWorkRowsHtml(raw).match(/<td/g) ?? []).length, 3);
    assert.doesNotMatch(buildWorkRowsHeadHtml(raw), /진행율/);
  }
});

test('요일 유무·공백만 다른 같은 날은 이어지면 첫 줄에만 — 사람 줄 12/01 (화) 아래 자동 줄 12/01(12-01 대장)', () => {
  const rows = [row('12/01 (화)', 'a'), row('12/01', 'b'), row('12/01(화)', 'c'), row('12/02', 'd'), row('12/02 (수)', 'e')];
  assert.deepEqual(collapseRepeatedDates(rows).map(r => r.date), ['12/01 (화)', '', '', '12/02', '']);
});

test('keepUnseenAutoRows: 화면이 못 본 자동 행은 저장이 지우지 않는다', () => {
  const row = (content: string, auto?: string) => ({ date: '12/01', content, progress: '', note: '', ...(auto ? { auto } : {}) });
  const a = row('A', 'aaaaaaaa.0001'), b = row('B', 'bbbbbbbb.0002'), c = row('C', 'cccccccc.0003');
  const human = row('사람이 쓴 줄');
  // 화면은 A 만 본 채로 사람 줄을 덧붙여 저장 — 그 사이 B·C 가 들어옴
  const kept = keepUnseenAutoRows([a, b, c], [a, human], ['aaaaaaaa']);
  assert.deepEqual(kept.map((r) => r.content), ['A', 'B', 'C', '사람이 쓴 줄']);
  // 본 뒤에 지운 자동 행은 사용자의 삭제 — 되살리지 않는다
  assert.deepEqual(keepUnseenAutoRows([a, b], [a], ['aaaaaaaa', 'bbbbbbbb']).map((r) => r.content), ['A']);
  // 사람이 고친 자동 행(표식 유지)은 보낸 값 그대로, 중복으로 넣지 않는다
  const edited = { ...b, content: 'B 수정' };
  assert.deepEqual(keepUnseenAutoRows([a, b], [a, edited], ['aaaaaaaa', 'bbbbbbbb']).map((r) => r.content), ['A', 'B 수정']);
  // 화면이 아무 자동 행도 못 봤고 맨 앞 자동 행이 빠졌으면 맨 앞으로
  assert.deepEqual(keepUnseenAutoRows([a, b], [human], []).map((r) => r.content), ['A', 'B', '사람이 쓴 줄']);
  // 사람 줄·표식 없는 행은 병합 대상이 아니다(사람 삭제는 항상 반영)
  assert.deepEqual(keepUnseenAutoRows([human, a], [a], ['aaaaaaaa']).map((r) => r.content), ['A']);
  // 옛 방식(비고 표식) 행을 화면이 보내면 같은 항목의 새 형식 행을 또 넣지 않는다
  const legacyB = { date: '12/01', content: 'B', progress: '', note: '[자동#bbbbbbbb.0002]' };
  assert.equal(keepUnseenAutoRows([a, b], [a, legacyB], ['aaaaaaaa']).length, 2);
  // 표식이 섞인 행은 사람 행 — 되살리지 않는다
  const mixed = { ...b, note: '[자동#cccccccc.0003]' };
  assert.deepEqual(keepUnseenAutoRows([a, mixed], [a], ['aaaaaaaa']).map((r) => r.content), ['A']);
  // 두 번 저장해도 같은 결과(화면 상태가 응답으로 갱신되지 않아도 중복 없음)
  const once = keepUnseenAutoRows([a, b], [a, human], ['aaaaaaaa']);
  assert.deepEqual(keepUnseenAutoRows(once, [a, human], ['aaaaaaaa']), once);
});

test('keepUnchangedWeekFields: 화면이 바꾸지 않은 보고기간·작성일은 DB 값을 유지한다', () => {
  const db = { report_date: '2026-12-02', report_period: '2026-11-30 ~ 2026-12-04', author: '가' };
  const base = { report_date: '2026-12-01', report_period: '2026-11-30 ~ 2026-12-04' };
  // 화면은 옛 작성일 그대로 보냄 → DB 값 유지, 다른 칸은 화면 값
  assert.deepEqual(keepUnchangedWeekFields(db, { report_date: '2026-12-01', report_period: base.report_period, author: '나' }, base),
    { report_date: '2026-12-02', report_period: base.report_period, author: '나' });
  // 사용자가 작성일을 직접 고쳤으면 화면 값
  assert.equal(keepUnchangedWeekFields(db, { report_date: '2026-11-28' }, base).report_date, '2026-11-28');
  // 사용자가 칸을 비웠으면(고친 것) 비운 값
  assert.equal(keepUnchangedWeekFields(db, { report_date: '' }, base).report_date, '');
  // 기준이 없으면(옛 화면) 건드리지 않는다 / DB 에 칸이 없으면 만들지 않는다
  assert.equal(keepUnchangedWeekFields(db, { report_date: '2026-12-01' }, {}).report_date, '2026-12-01');
  assert.deepEqual(keepUnchangedWeekFields({}, { report_date: '2026-12-01' }, base), { report_date: '2026-12-01' });
  // 화면이 칸 자체를 안 보냈으면 그대로(칸을 되살리지 않음)
  assert.deepEqual(keepUnchangedWeekFields(db, { author: '나' }, base), { author: '나' });
});
