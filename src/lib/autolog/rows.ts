import { createHash } from 'node:crypto';
import type { AutologItem, SyncStatus } from '@/types/autolog';
import { AUTO_MARK, NOTE_AUTO_MARK as marker, keepUnseenAutoRows, PROJECT_MAX, type WorkRow } from '@/lib/documents/weekly-work-rows';
import { dateLabel, legacyDateLabel } from './week';
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const rowHash = (r: Pick<WorkRow, 'content' | 'progress'>) => hash(`${r.content.normalize('NFC')}\0${r.progress.normalize('NFC')}`).slice(0, 4);
// 문서 줄에는 제목(결과 요약)만 — 부가 설명(content)은 넣지 않는다. 제목 60자 = 내용 칸 최대 2줄(12-01 대장)
export const itemContent = (i: AutologItem) => i.title;
// 표식 목록 = 숨은 칸(auto) + 옛 방식의 비고 표식. 옛 표식은 다음 반영 때 stamp 가 숨은 칸으로 옮긴다(12-01 대장 '비고는 넣지 마')
const marks = (r: WorkRow) => [...(r.auto && AUTO_MARK.test(r.auto) ? [r.auto.split('.')] : []),
  ...[...r.note.matchAll(marker)].map(m => [m[1], m[2]])];
// project 도 남긴다(12-07 프로젝트별) — 빠뜨리면 표식을 옮기거나 떼는 순간 프로젝트가 사라진다
const unmark = (row: WorkRow): WorkRow => ({ date: row.date, ...(row.project !== undefined ? { project: row.project } : {}),
  ...(row.autoProject !== undefined ? { autoProject: row.autoProject } : {}), content: row.content, progress: row.progress, note: row.note.replace(marker, '').trimEnd() });
/**
 * 자동 줄의 프로젝트 — 줄 프로젝트가 '자동기록이 마지막으로 넣은 값'(autoProject)과 같으면 사람이 안 고친 것이라 항목 값으로,
 * 다르면 사람이 고친 것이라 유지. 빈 값은 키를 넣지 않는다(기존 문서 줄 JSON 그대로 — 불필요한 반영 방지)
 */
function projectFields(current: WorkRow | undefined, itemProject: string): Pick<WorkRow, 'project' | 'autoProject'> {
  const edited = !!current && (current.project ?? '') !== (current.autoProject ?? '');
  if (edited) return { project: current!.project, ...(current!.autoProject ? { autoProject: current!.autoProject } : {}) };
  return itemProject ? { project: itemProject, autoProject: itemProject } : {};
}
function stamp(row: WorkRow, id: string): WorkRow {
  return { ...unmark(row), auto: `${id.slice(0, 8)}.${rowHash(row)}` };
}
/**
 * 화면 저장(PATCH)과 그 사이 자동기록 변경을 맞춘다 — 편집창을 열어 둔 동안 AI 연결이 한 일을 화면의 옛 값이 되돌리지 않게.
 * current: 지금 DB 행 / submitted: 화면이 보낸 행 / seen: 화면이 불러올 때 본 자동 행 표식
 * 1) 추가: 화면이 못 본 자동 행은 보존(keepUnseenAutoRows)
 * 2) 삭제: 화면이 봤고 손대지 않은(해시 일치) 자동 행이 DB 에서 사라졌으면 화면 값으로 되살리지 않는다(고아 자동 행 방지)
 * 3) 갱신: 화면이 손대지 않은 자동 행은 DB 의 최신 내용을 쓴다(날짜·비고는 화면 값 유지)
 * 사람이 고친 행(해시 불일치)·표식이 섞인 행은 언제나 화면 값 그대로.
 */
export function reconcileSavedRows(current: WorkRow[], submitted: WorkRow[], seen: readonly string[]): WorkRow[] {
  const single = (r: WorkRow) => { const ms = marks(r); return ms.length === 1 ? ms[0] : undefined; };
  const inDb = new Map<string, WorkRow>();
  for (const r of current) { const m = single(r); if (m && !inDb.has(m[0])) inDb.set(m[0], r); }
  const seenSet = new Set(seen);
  const kept: WorkRow[] = [];
  for (const row of submitted) {
    const m = single(row);
    if (!m || rowHash(row) !== m[1]) { kept.push(row); continue; }
    const db = inDb.get(m[0]);
    if (!db) { if (!seenSet.has(m[0])) kept.push(row); continue; }
    const dbMark = single(db);
    // DB 쪽도 손대지 않은 자동 행일 때만 최신 내용으로(표식·해시도 DB 것으로 — 옛 비고 표식이 숨은 칸으로 옮겨진 경우 포함)
    // 프로젝트도 화면이 안 고쳤으면(project=autoProject) DB 최신값 — 편집창을 연 사이 자동기록이 채운 프로젝트를 옛 화면이 지우지 않게
    const screenKeptProject = (row.project ?? '') === (row.autoProject ?? '');
    const project = screenKeptProject
      ? { ...(db.project !== undefined ? { project: db.project } : {}), ...(db.autoProject !== undefined ? { autoProject: db.autoProject } : {}) }
      : {};
    if (dbMark && rowHash(db) === dbMark[1] && db.auto) kept.push({ ...unmark(row), ...project, content: db.content, progress: db.progress, auto: db.auto });
    else kept.push(row);
  }
  return keepUnseenAutoRows(current, kept, seen);
}
export interface RowResult { id: string; sync_status: SyncStatus; updated_at: string; }
// 행 제거는 '이번 주 내 항목의 삭제(deleting)'로만 한다. 모르는 표시가 붙은 행(남의·지난주 자동 행을 복사해 온 것 등)은
// 사람 행으로 보고 건드리지 않는다 — 사람이 쓴 행은 비파괴가 기본(설계 §21.1 R13)
export function mergeWeekRows(original: WorkRow[], items: AutologItem[], forceIds: string[] = []) {
  const rows = original.map(r => ({ ...r }));
  const results: RowResult[] = [];
  for (const item of [...items].sort((a, b) => a.work_date.localeCompare(b.work_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))) {
    const id8 = item.id.slice(0, 8);
    // 자동 행 = 표식이 정확히 하나이고 이 항목 것인 행. 표식이 섞인 행(복사·직접 입력)은 사람 행으로 보고
    // 갱신·삭제·표식 떼기 모두 하지 않는다 — 떼면 다른 항목이 그 행을 다시 잡는다(R13, codex HIGH 2회 → 구조 변경)
    const own = (r: WorkRow) => { const ms = marks(r); return ms.length === 1 && ms[0][0] === id8 ? ms[0] : undefined; };
    let index = rows.findIndex(r => own(r));
    // 진행율은 자동 행에 넣지 않는다(12-01 대장) — 예전에 저장된 진행률도 다음 반영 때 비운다
    // 프로젝트(086)는 항목 값 — 해시에 넣지 않는다(기존 표식 호환·사람이 고친 프로젝트는 아래에서 유지)
    // 빈 프로젝트는 키를 넣지 않는다 — 기존 문서 줄 JSON 이 그대로여야 불필요한 반영(문서 쓰기)이 생기지 않는다
    const itemProject = (item.project ?? '').trim().slice(0, PROJECT_MAX);
    const desired: WorkRow = { date: dateLabel(item.work_date), ...projectFields(undefined, itemProject), content: itemContent(item), progress: '', note: '' };
    if (index < 0) index = rows.findIndex(r => !marks(r).length && r.content === desired.content && r.progress === desired.progress);
    let status: SyncStatus = 'applied';
    if (item.sync_status === 'deleting') {
      if (index >= 0) {
        // 표식 없는 행(내용만 같은 사람 행일 수 있음)은 지우지 않는다 — 행 제거는 손대지 않은 내 자동 행만(codex HIGH 3차)
        const m = own(rows[index]);
        if (m && rowHash(rows[index]) === m[1]) rows.splice(index, 1);
        else if (m) rows[index] = unmark(rows[index]);
      }
      status = 'deleting';
    } else if (index >= 0) {
      const current = rows[index];
      const m = own(current);
      if (m && rowHash(current) !== m[1] && !forceIds.includes(item.id)) {
        status = 'user_edited';
        // 사람이 고친 옛 행도 비고 표식만 숨은 칸으로 옮긴다 — 옛 해시를 그대로 둬 '사람 수정' 판정은 유지(codex MED)
        if (!current.auto) rows[index] = { ...unmark(current), auto: `${id8}.${m[1]}` };
      } else {
        // 날짜는 사람이 고쳤을 수 있어 유지하되, 예전 자동 표기 그대로면 새 표기로(같은 주에 두 표기가 섞이지 않게, 12-01 대장)
        const date = current.date === legacyDateLabel(item.work_date) ? desired.date : current.date;
        // 프로젝트: 사람이 고쳤으면 유지, 아니면 항목 값(AI 가 이름을 고쳐 보내면 반영 — projectFields)
        const { project: _p, autoProject: _a, ...base } = desired;
        void _p; void _a;
        rows[index] = stamp({ ...base, date, ...projectFields(current, itemProject), note: current.note }, item.id);
      }
    } else if (forceIds.includes(item.id) || item.sync_status === 'pending') {
      let insert = 0;
      for (let n = 0; n < rows.length; n++) {
        const m = marks(rows[n])[0];
        const other = m && items.find(i => i.id.startsWith(m[0]));
        if (other && other.work_date <= item.work_date) insert = n + 1;
      }
      rows.splice(insert, 0, stamp(desired, item.id));
    } else status = item.sync_status === 'dismissed' ? 'dismissed' : 'missing_in_doc';
    results.push({ id: item.id, sync_status: status, updated_at: item.updated_at });
  }
  return { rows, results };
}
export function rowsMarkdown(rows: WorkRow[]) {
  // 검색용 표 — 마크다운 링크·이미지 문법도 무력화(R24)
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([|[\]()])/g, '\\$1').replace(/[\r\n]+/g, ' ');
  return '| 프로젝트 | 날짜 | 내용 | 진행률 | 비고 |\n| --- | --- | --- | --- | --- |\n' + rows.map(r => `| ${[r.project ?? '', r.date, r.content, r.progress, r.note].map(safe).join(' | ')} |`).join('\n');
}
