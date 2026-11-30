import type { SupabaseClient } from '@supabase/supabase-js';
import type { AutologItem, AutologWeek, SyncResult } from '@/types/autolog';
import { parseWorkRows } from '@/lib/documents/weekly-work-rows';
import { autologAdmin, dbCheck, ITEM_COLUMNS, WEEK_COLUMNS } from './db';
import { addDays, documentCreatedAt, todayKst, weekPeriod } from './week';
import { hash, markerPrefixes, mergeWeekRows, rowsMarkdown } from './rows';
import { userProfile } from './user-profile';
import { notifyPending } from './notifications';
const messages: Record<string, string> = {
  manual_report: "이번 주 직접 쓴 주간업무가 있습니다 — 설정에서 반영 대상을 선택해 주세요",
  locked: '결재 중인 주간업무입니다 — 항목을 저장하고 반영을 기다립니다',
  new_version: '주간업무 새 버전이 있습니다 — 설정에서 반영 대상을 선택해 주세요',
  approved: '승인된 주간업무의 자동기록을 마감했습니다',
  dismissed: '삭제한 주간업무는 자동으로 다시 만들지 않습니다',
  missing_in_doc: '문서에서 빠진 자동 행이 있습니다 — 설정에서 다시 넣을 수 있습니다',
};
async function defer(admin: SupabaseClient, userId: string, start: string, state: string, items: AutologItem[]) {
  dbCheck((await admin.rpc('autolog_defer_items', { p_user: userId, p_week_start: start, p_state: state,
    p_items: items.map(({ id, updated_at, sync_status }) => ({ id, updated_at, sync_status })) })).error);
  if (messages[state]) await notifyPending(admin, userId, start, messages[state]);
}
export async function syncWeek(userId: string, start: string, forceIds: string[] = [], admin = autologAdmin()): Promise<SyncResult> {
  let lastItems: AutologItem[] = [];
  let profile: Awaited<ReturnType<typeof userProfile>> | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const listed = await admin.from('autolog_items').select(ITEM_COLUMNS).eq('user_id', userId)
      .gte('work_date', start).lte('work_date', addDays(start, 6)).order('work_date').order('created_at').limit(60);
    dbCheck(listed.error);
    const items = listed.data as AutologItem[];
    lastItems = items;
    if (!items.length) return { state: 'empty', document_id: null };
    const dates = items.filter(i => i.sync_status !== 'deleting').map(i => i.work_date);
    const first = dates[0] ?? items[0].work_date;
    const last = dates[dates.length - 1] ?? first;
    const created = documentCreatedAt(first);
    profile ??= await userProfile(admin, userId);
    const inputs = { ...profile, __template_name: '주간업무', work_rows: '[]', report_period: weekPeriod(start, dates), report_date: last };
    const ensured = await admin.rpc('autolog_ensure_week_document', { p_user: userId, p_week_start: start,
      p_title: `주간업무 (${todayKst(new Date(created))})`, p_content: '', p_input_values: inputs, p_created_at: created });
    dbCheck(ensured.error);
    const ensure = ensured.data?.[0] as { document_id: string | null; state: string } | undefined;
    if (!ensure) throw new Error('autolog ensure returned no state');
    if (!ensure.document_id) { await defer(admin, userId, start, ensure.state, items); return ensure; }
    const [document, week] = await Promise.all([
      admin.from('documents').select('id,input_values,status').eq('id', ensure.document_id).eq('created_by', userId).maybeSingle(),
      admin.from('autolog_weeks').select(WEEK_COLUMNS).eq('user_id', userId).eq('week_start', start).single(),
    ]);
    dbCheck(document.error); dbCheck(week.error);
    if (!document.data) { await defer(admin, userId, start, 'dismissed', items); return { state: 'missing', document_id: null }; }
    const w = week.data as AutologWeek;
    const values = (document.data.input_values ?? {}) as Record<string, string>;
    const parsed = parseWorkRows(values.work_rows ?? '');
    if (!parsed.ok) { await defer(admin, userId, start, 'conflict', items); return { state: 'conflict', document_id: ensure.document_id }; }
    const prefixes = markerPrefixes(parsed.rows).filter(p => !items.some(i => i.id.startsWith(p)));
    const existing = prefixes.length ? await admin.rpc('autolog_existing_markers', { p_user: userId, p_prefixes: prefixes }) : { data: [], error: null };
    dbCheck(existing.error); // Never interpret a failed lookup as a deleted item.
    if (!Array.isArray(existing.data) || !existing.data.every(p => typeof p === 'string' && /^[0-9a-f]{8}$/.test(p))) {
      throw new Error('Invalid autolog marker lookup result');
    }
    const merged = mergeWeekRows(parsed.rows, items, forceIds, existing.data);
    const rows = JSON.stringify(merged.rows);
    const period = values.report_period === w.period_written ? weekPeriod(start, dates) : null;
    const reportDate = values.report_date === w.report_date_written ? last : null;
    const statesEqual = merged.results.every(r => items.some(i => i.id === r.id && i.sync_status === r.sync_status && i.pending_reason === null && r.sync_status !== 'deleting'));
    if (!['approved', 'in_approval', 'submitted'].includes(document.data.status) && hash(rows) === w.rows_hash && rows === values.work_rows && (period === null || period === values.report_period)
      && (reportDate === null || reportDate === values.report_date) && statesEqual) return { state: 'unchanged', document_id: ensure.document_id };
    const applied = await admin.rpc('autolog_apply_rows', { p_document: ensure.document_id, p_user: userId, p_week_start: start,
      p_expected_rows: values.work_rows ?? null, p_expected_period: values.report_period ?? null, p_expected_date: values.report_date ?? null,
      p_rows: rows, p_period: period, p_report_date: reportDate, p_content: rowsMarkdown(merged.rows), p_item_results: merged.results });
    dbCheck(applied.error);
    const state = applied.data as string;
    if (state === 'conflict') continue;
    if (state !== 'applied') await defer(admin, userId, start, state, items);
    // '문서에서 빠진 행' 알림은 이번 반영에서 새로 빠진 항목이 있을 때만(매일 정리가 같은 행으로 반복 알리지 않게, 설계 §21 R4)
    else if (merged.results.some(r => r.sync_status === 'missing_in_doc' && items.find(i => i.id === r.id)?.sync_status !== 'missing_in_doc')) {
      await notifyPending(admin, userId, start, messages.missing_in_doc);
    }
    return { state, document_id: ensure.document_id };
  }
  await defer(admin, userId, start, 'conflict', lastItems);
  return { state: 'conflict', document_id: null };
}
