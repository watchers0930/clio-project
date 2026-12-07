import test from 'node:test';
import assert from 'node:assert/strict';
import { groupRowsByProject, parseWorkRows, projectsWithOmittedExtras, workLayoutOf, type WorkRow } from './weekly-work-rows';
import { buildWorkRowsHeadHtml, buildWorkRowsHtml } from '@/lib/renderers/template-render-data';
import { mergeWeekRows, reconcileSavedRows } from '@/lib/autolog/rows';
import { preserveServerOwnedInputs } from './embedded-inputs';
import type { AutologItem } from '@/types/autolog';

const row = (over: Partial<WorkRow>): WorkRow => ({ date: '', content: '', progress: '', note: '', ...over });
const item = (patch: Partial<AutologItem> = {}): AutologItem => ({ id: '12345678-0000-4000-8000-000000000001', user_id: 'owner', work_date: '2026-12-07', task_key: 'test',
  title: '작업', content: '', progress: '', source: 'mcp', client: '', sync_status: 'pending', pending_reason: null,
  notified_at: null, created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z', ...patch });

test('묶기: 처음 나온 순서, 프로젝트 없으면 기타, 진행율·비고는 그 프로젝트에서 처음 적힌 값, 빈 줄 제외', () => {
  const groups = groupRowsByProject([
    row({ project: '베스트라', content: '권리분석 수정', note: '' }),
    row({ project: 'MINTEQ', content: '자동 발행 재개' }),
    row({ project: ' 베스트라 ', content: '전세분석 수정', progress: '80%', note: '운영 반영' }),
    row({ content: '카카오 채널 전환' }),
    row({}),
    row({ project: '베스트라', progress: '90%', note: '다음 주' }),
  ]);
  assert.deepEqual(groups.map((g) => [g.project, g.contents, g.progress, g.note]), [
    ['베스트라', ['권리분석 수정', '전세분석 수정'], '80%', '운영 반영'],
    ['MINTEQ', ['자동 발행 재개'], '', ''],
    ['기타', ['카카오 채널 전환'], '', ''],
  ]);
});

test('표 모양: work_layout=project 일 때만 프로젝트 표, 없으면 이전 날짜 표(결재 문서 모양 보존)', () => {
  assert.equal(workLayoutOf({ work_layout: 'project' }), 'project');
  assert.equal(workLayoutOf({}), 'date');
  assert.equal(workLayoutOf(null), 'date');
  const raw = JSON.stringify([row({ project: '베스트라', content: '<b>권리</b>', date: '12/07' }), row({ project: '베스트라', content: '전세' })]);
  const projectHtml = buildWorkRowsHtml(raw, 'project');
  assert.ok(projectHtml.includes('<td class="project">베스트라</td>'));
  assert.ok(projectHtml.includes('· &lt;b&gt;권리&lt;/b&gt;<br/>· 전세'), projectHtml);
  assert.ok(!projectHtml.includes('12/07'), '날짜는 표에 안 나온다');
  assert.ok(buildWorkRowsHeadHtml(raw, 'project').includes('<th>프로젝트</th>'));
  // 이전 문서(표 모양 없음)는 날짜 표 그대로
  assert.ok(buildWorkRowsHeadHtml(raw).includes('<th>날짜</th>'));
  assert.ok(buildWorkRowsHtml(raw).includes('12/07'));
});

test('파서·저장: 프로젝트 칸을 지키고, work_layout 은 서버 소유 키라 화면이 바꾸거나 새로 넣지 못한다', () => {
  const parsed = parseWorkRows(JSON.stringify([{ date: '', project: '클리오', content: 'a', progress: '', note: '' }]));
  assert.ok(parsed.ok && parsed.rows[0].project === '클리오');
  assert.equal(parseWorkRows(JSON.stringify([{ date: '', project: 3, content: 'a', progress: '', note: '' }])).ok, false);
  assert.equal(preserveServerOwnedInputs({ work_layout: 'project' }, { work_rows: '[]' }).work_layout, 'project');
  assert.equal(preserveServerOwnedInputs({}, { work_layout: 'project' }).work_layout, undefined);
});

test('자동기록 반영: 새 줄에 항목 프로젝트, 사람이 고친 프로젝트는 유지, 프로젝트 없는 항목은 기존 줄 JSON 을 바꾸지 않음', () => {
  const first = mergeWeekRows([], [item({ project: '베스트라' })]);
  assert.equal(first.rows[0].project, '베스트라');
  // 사람이 프로젝트를 고친 뒤 제목이 바뀌어도 프로젝트는 사람 값
  const edited = { ...first.rows[0], project: '베스트라 임대' };
  const again = mergeWeekRows([edited], [item({ project: '베스트라', title: '작업 v2', sync_status: 'applied' })]);
  assert.equal(again.rows[0].project, '베스트라 임대');
  assert.equal(again.rows[0].content, '작업 v2');
  // 프로젝트 없는 항목: 기존 줄(project 키 없음)에 빈 키를 붙이지 않는다
  const legacy = mergeWeekRows([], [item()]);
  assert.equal('project' in legacy.rows[0], false);
  const stable = mergeWeekRows(legacy.rows, [item({ sync_status: 'applied' })]);
  assert.equal(JSON.stringify(stable.rows), JSON.stringify(legacy.rows));
});

test('리뷰 MED1: AI 가 프로젝트명을 고쳐 보내면 반영, 사람이 고친 이름은 유지(숨은 칸 autoProject 로 구분)', () => {
  const first = mergeWeekRows([], [item({ project: 'Vestra' })]);
  assert.equal(first.rows[0].autoProject, 'Vestra');
  const renamed = mergeWeekRows(first.rows, [item({ project: '베스트라', sync_status: 'pending' })]);
  assert.equal(renamed.rows[0].project, '베스트라');
  assert.equal(renamed.rows[0].autoProject, '베스트라');
  const human = { ...renamed.rows[0], project: '베스트라 임대' };
  const later = mergeWeekRows([human], [item({ project: 'Vestra2', sync_status: 'pending' })]);
  assert.equal(later.rows[0].project, '베스트라 임대');
});

test('리뷰 MED3: 대소문자·공백·유니코드 표기만 다른 프로젝트는 한 줄, 표시는 처음 쓴 이름', () => {
  const groups = groupRowsByProject([
    row({ project: 'MINTEQ', content: 'a' }),
    row({ project: 'minteq', content: 'b' }),
    row({ project: '베스트라  임대', content: 'c' }),
    row({ project: '베스트라 임대'.normalize('NFD'), content: 'd' }),
  ]);
  assert.deepEqual(groups.map((g) => [g.project, g.contents]), [['MINTEQ', ['a', 'b']], ['베스트라 임대', ['c', 'd']]]);
});

test('리뷰 MED2: 같은 프로젝트의 둘째 진행율·비고가 출력에서 빠지면 편집기 안내 대상', () => {
  assert.deepEqual(projectsWithOmittedExtras([row({ project: 'A', content: 'x', note: '가' }), row({ project: 'A', content: 'y', note: '나' })]), ['A']);
  assert.deepEqual(projectsWithOmittedExtras([row({ project: 'A', content: 'x', note: '가' }), row({ project: 'A', content: 'y', note: '가' })]), []);
  assert.deepEqual(projectsWithOmittedExtras([row({ project: 'A', content: 'x', note: '가' }), row({ project: 'B', content: 'y', note: '나' })]), []);
});

test('리뷰 LOW4: 편집창을 연 사이 자동기록이 채운 프로젝트를 옛 화면 저장이 지우지 않음, 화면이 고친 프로젝트는 화면 값', () => {
  const old = mergeWeekRows([], [item()]).rows;            // 화면이 연 상태: 프로젝트 없음
  const db = mergeWeekRows(old, [item({ project: '베스트라', sync_status: 'pending' })]).rows; // 그 사이 자동기록이 채움
  assert.equal(db[0].project, '베스트라');
  const saved = reconcileSavedRows(db, old, []);
  assert.equal(saved[0].project, '베스트라');
  const edited = reconcileSavedRows(db, [{ ...old[0], project: '사람 값' }], []);
  assert.equal(edited[0].project, '사람 값');
});
