import { createHash } from 'node:crypto';
import type { AutologItem, SyncStatus } from '@/types/autolog';
import type { WorkRow } from '@/lib/documents/weekly-work-rows';
import { dateLabel } from './week';
const marker = /\[자동#([0-9a-f]{8})\.([0-9a-f]{4})\]/g;
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const rowHash = (r: Pick<WorkRow, 'content' | 'progress'>) => hash(`${r.content.normalize('NFC')}\0${r.progress.normalize('NFC')}`).slice(0, 4);
export const itemContent = (i: AutologItem) => i.content ? `${i.title} — ${i.content}` : i.title;
function stamp(row: WorkRow, id: string) {
  const note = row.note.replace(marker, '').trimEnd();
  return { ...row, note: `${note}${note ? ' ' : ''}[자동#${id.slice(0, 8)}.${rowHash(row)}]` };
}
export interface RowResult { id: string; sync_status: SyncStatus; updated_at: string; }
export const markerPrefixes = (rows: WorkRow[]) => [...new Set(rows.flatMap(r => [...r.note.matchAll(marker)].map(m => m[1])))];
export function mergeWeekRows(original: WorkRow[], items: AutologItem[], forceIds: string[] = [], existingPrefixes: string[] = []) {
  const rows = original.map(r => ({ ...r }));
  const results: RowResult[] = [];
  const known = new Set([...existingPrefixes, ...items.map(i => i.id.slice(0, 8))]);
  for (let n = rows.length - 1; n >= 0; n--) {
    const marks = [...rows[n].note.matchAll(marker)];
    const m = marks[0];
    // Do not infer orphan deletion from multiple markers in a pasted row.
    if (marks.length === 1 && !known.has(m[1]) && rowHash(rows[n]) === m[2]) rows.splice(n, 1);
  }
  for (const item of [...items].sort((a, b) => a.work_date.localeCompare(b.work_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))) {
    let index = rows.findIndex(r => [...r.note.matchAll(marker)].some(m => m[1] === item.id.slice(0, 8)));
    const desired: WorkRow = { date: dateLabel(item.work_date), content: itemContent(item), progress: item.progress, note: '' };
    if (index < 0) index = rows.findIndex(r => ![...r.note.matchAll(marker)].length && r.content === desired.content && r.progress === desired.progress);
    let status: SyncStatus = 'applied';
    if (item.sync_status === 'deleting') {
      if (index >= 0) {
        const m = [...rows[index].note.matchAll(marker)][0];
        if (!m || rowHash(rows[index]) === m[2]) rows.splice(index, 1);
        else rows[index].note = rows[index].note.replace(marker, '').trimEnd();
      }
      status = 'deleting';
    } else if (index >= 0) {
      const current = rows[index];
      const m = [...current.note.matchAll(marker)][0];
      if (m && rowHash(current) !== m[2] && !forceIds.includes(item.id)) status = 'user_edited';
      else rows[index] = stamp({ ...desired, date: current.date, note: current.note }, item.id);
    } else if (forceIds.includes(item.id) || item.sync_status === 'pending') {
      let insert = 0;
      for (let n = 0; n < rows.length; n++) {
        const m = [...rows[n].note.matchAll(marker)][0];
        const other = m && items.find(i => i.id.startsWith(m[1]));
        if (other && other.work_date <= item.work_date) insert = n + 1;
      }
      rows.splice(insert, 0, stamp(desired, item.id));
    } else status = item.sync_status === 'dismissed' ? 'dismissed' : 'missing_in_doc';
    results.push({ id: item.id, sync_status: status, updated_at: item.updated_at });
  }
  return { rows, results };
}
export function rowsMarkdown(rows: WorkRow[]) {
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
  return '| 날짜 | 내용 | 진행률 | 비고 |\n| --- | --- | --- | --- |\n' + rows.map(r => `| ${[r.date, r.content, r.progress, r.note].map(safe).join(' | ')} |`).join('\n');
}
