import { createHash } from 'node:crypto';
import type { AutologItem, ItemInput, ItemResult } from '@/types/autolog';
import { ApiError } from '@/lib/http/api-error';
import { consumeBudget } from '@/lib/http/rate-limit';
import { autologAdmin, dbCheck, ITEM_COLUMNS } from './db';
import { checkWriteDate, deleteSchema, itemSchema, listRange, normalizeKey, oneLine, parse, restoreSchema } from './item-request';
import { todayKst, weekStart } from './week';
import { syncWeek } from './sync-week';
async function budget(userId: string, admin = autologAdmin(), kind: 'write' | 'read' = 'write') {
  // 쓰기 120/시간, 조회 600/시간(설계 §6·§21 R8) — MCP·대시보드 공통
  const limit = kind === 'write' ? { limit: 120, windowSeconds: 3600 } : { limit: 600, windowSeconds: 3600 };
  try { await consumeBudget(admin, userId, `autolog:${kind}`, limit); }
  catch (e) { if (e instanceof ApiError) throw new ApiError(e.status === 429 ? '작업 올리기 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.' : '작업 올리기를 일시적으로 사용할 수 없습니다.', e.status, e.extra); throw e; }
}
export async function listItems(userId: string, input: { from?: string; to?: string } = {}) {
  const { from, to } = listRange(input);
  const admin = autologAdmin(); await budget(userId, admin, 'read');
  const { data, error } = await admin.from('autolog_items').select(ITEM_COLUMNS).eq('user_id', userId)
    .gte('work_date', from).lte('work_date', to).order('work_date').order('created_at').limit(620);
  dbCheck(error);
  return (data ?? []) as AutologItem[];
}
export async function upsertItem(userId: string, raw: unknown, source: 'mcp' | 'dashboard', client = ''): Promise<ItemResult> {
  const body = parse(itemSchema, raw);
  const date = body.date ?? todayKst(); checkWriteDate(date);
  const task_key = source === 'dashboard' ? dashboardKey(body.task_key, body.title) : body.task_key;
  if (!task_key) throw new ApiError('작업키가 필요합니다.');
  // d- 는 대시보드 전용 — AI 가 같은 키로 대시보드 항목을 덮어쓰지 못하게(설계 §21 R5)
  if (source === 'mcp' && task_key.startsWith('d-')) throw new ApiError("'d-'로 시작하는 작업키는 대시보드 전용입니다. 다른 키를 쓰세요.");
  // 진행률은 받지만 저장하지 않는다 — 주간업무에서 진행율을 쓰지 않기로 함(12-01 대장). 옛 연결이 보내도 오류 없이 무시
  const input: ItemInput = { ...body, date, task_key, progress: '' };
  const admin = autologAdmin(); await budget(userId, admin);
  const { data, error } = await admin.rpc('autolog_save_item', { p_user: userId, p_body: input, p_source: source, p_client: oneLine(client).slice(0, 40) });
  dbCheck(error);
  const result = data as ItemResult;
  // 같은 내용 재전송이라도 항목이 아직 대기 중이면 반영을 다시 시도한다 — 반영 실패 뒤 재시도가 복구되게(R19)
  if (result.status === 'unchanged' && result.item?.sync_status !== 'pending') return { ...result, sync: null };
  // Upsert allows a missing row back, but still respects rows the user edited.
  const sync = await syncWeek(userId, weekStart(date), [], admin);
  return { ...result, item: await readItem(userId, result.item!.id), sync };
}
/** 대시보드 키 = d- + 제목 정규화. 기호만 있는 제목처럼 정규화 결과가 비면 제목 해시로 — 서로 다른 제목이 한 키로 모이지 않게(R5) */
export function dashboardKey(given: string | undefined, title: string) {
  if (given?.startsWith('d-')) return given;
  const base = normalizeKey(given ?? title);
  return `d-${base ? base.slice(0, 38) : createHash('sha256').update(title.normalize('NFC')).digest('hex').slice(0, 8)}`;
}
async function readItem(userId: string, id: string) {
  const { data, error } = await autologAdmin().from('autolog_items').select(ITEM_COLUMNS).eq('user_id', userId).eq('id', id).maybeSingle();
  dbCheck(error); return data as AutologItem | null;
}
export { budget as autologBudget };
export async function deleteItem(userId: string, raw: unknown): Promise<ItemResult> {
  const body = parse(deleteSchema, raw); checkWriteDate(body.date);
  const admin = autologAdmin(); await budget(userId, admin);
  let query = admin.from('autolog_items').select('id').eq('user_id', userId).eq('work_date', body.date).eq('task_key', body.task_key);
  if (body.id) query = query.eq('id', body.id);
  const found = await query.maybeSingle(); dbCheck(found.error);
  if (!found.data) throw new ApiError('항목을 찾을 수 없습니다.', 404);
  const { data, error } = await admin.rpc('autolog_mutate_item', { p_user: userId, p_id: found.data.id, p_restore: false });
  dbCheck(error);
  const sync = await syncWeek(userId, weekStart(body.date), [], admin);
  return { status: 'deleted', item: await readItem(userId, data.id), sync };
}
export async function restoreItem(userId: string, raw: unknown): Promise<ItemResult> {
  const body = parse(restoreSchema, raw);
  const admin = autologAdmin(); await budget(userId, admin);
  let query = admin.from('autolog_items').select(ITEM_COLUMNS).eq('user_id', userId);
  query = 'id' in body ? query.eq('id', body.id) : query.eq('work_date', body.date).eq('task_key', body.task_key);
  const { data, error } = await query.maybeSingle(); dbCheck(error);
  if (!data) throw new ApiError('항목을 찾을 수 없습니다.', 404);
  checkWriteDate(data.work_date);
  dbCheck((await admin.rpc('autolog_mutate_item', { p_user: userId, p_id: data.id, p_restore: true })).error);
  const sync = await syncWeek(userId, weekStart(data.work_date), [data.id], admin);
  return { status: 'restored', item: await readItem(userId, data.id), sync };
}
