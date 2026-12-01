import { createHash } from 'node:crypto';
import type { AutologItem, SyncStatus } from '@/types/autolog';
import { AUTO_MARK, type WorkRow } from '@/lib/documents/weekly-work-rows';
import { dateLabel, legacyDateLabel } from './week';
const marker = /\[자동#([0-9a-f]{8})\.([0-9a-f]{4})\]/g;
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const rowHash = (r: Pick<WorkRow, 'content' | 'progress'>) => hash(`${r.content.normalize('NFC')}\0${r.progress.normalize('NFC')}`).slice(0, 4);
// 문서 줄에는 제목(결과 요약)만 — 부가 설명(content)은 넣지 않는다. 제목 60자 = 내용 칸 최대 2줄(12-01 대장)
export const itemContent = (i: AutologItem) => i.title;
// 표식 목록 = 숨은 칸(auto) + 옛 방식의 비고 표식. 옛 표식은 다음 반영 때 stamp 가 숨은 칸으로 옮긴다(12-01 대장 '비고는 넣지 마')
const marks = (r: WorkRow) => [...(r.auto && AUTO_MARK.test(r.auto) ? [r.auto.split('.')] : []),
  ...[...r.note.matchAll(marker)].map(m => [m[1], m[2]])];
const unmark = (row: WorkRow): WorkRow => ({ date: row.date, content: row.content, progress: row.progress, note: row.note.replace(marker, '').trimEnd() });
function stamp(row: WorkRow, id: string): WorkRow {
  return { ...unmark(row), auto: `${id.slice(0, 8)}.${rowHash(row)}` };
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
    const desired: WorkRow = { date: dateLabel(item.work_date), content: itemContent(item), progress: '', note: '' };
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
        rows[index] = stamp({ ...desired, date, note: current.note }, item.id);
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
  return '| 날짜 | 내용 | 진행률 | 비고 |\n| --- | --- | --- | --- |\n' + rows.map(r => `| ${[r.date, r.content, r.progress, r.note].map(safe).join(' | ')} |`).join('\n');
}
