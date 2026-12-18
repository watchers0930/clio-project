import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '@/lib/http/api-error';
import { parseBill, verifyBill, revalidateTokenRows } from './bill-import';
import { checkDecisions, matchRows } from './bill-match';
import type { BillCommitInput, BillImportPreview, BillTotals, ExistingEntry } from './bill-import-types';
import { signPreviewToken, verifyPreviewToken } from './preview-token';
import { ITEM_SELECT, mapItem } from './map';
import { itemUniqueMessage, MAX_ITEMS } from './route-guard';
import { isUuid } from './validate';
import { resolveAmount } from './calc';

async function snapshot(db: SupabaseClient, month: string | null) {
  const itemsResult = await db.from('maintenance_fee_items').select(`${ITEM_SELECT}, updated_at`).order('sort_order').limit(MAX_ITEMS + 1);
  if (itemsResult.error || (itemsResult.data?.length ?? 0) > MAX_ITEMS) throw new ApiError('관리비 항목을 불러오지 못했습니다.', 500);
  const entriesResult = month ? await db.from('maintenance_fee_entries').select('item_id, amount, usage, unit_price, amount_overridden, updated_at').eq('month', month).limit(MAX_ITEMS + 1) : { data: [], error: null };
  if (entriesResult.error || (entriesResult.data?.length ?? 0) > MAX_ITEMS) throw new ApiError('관리비 기록을 불러오지 못했습니다.', 500);
  const items = itemsResult.data ?? [];
  const entries = entriesResult.data ?? [];
  const existing: ExistingEntry[] = entries.map((e) => ({ itemId: e.item_id, amount: Number(e.amount), usage: e.usage == null ? null : Number(e.usage), unitPrice: e.unit_price == null ? null : Number(e.unit_price), amountOverridden: e.amount_overridden }));
  return { items, entries, existing };
}

export async function buildPreview(db: SupabaseClient, text: string, userId: string): Promise<BillImportPreview> {
  const parsed = parseBill(text);
  const verified = verifyBill(parsed);
  const state = await snapshot(db, parsed.month);
  const items = state.items.map(mapItem);
  if (parsed.rows.some((r) => r.source === 'vat') && !items.some((i) => i.tax_type === 'vat' && i.is_active) && items.some((i) => i.tax_type === 'vat' && !i.is_active)) {
    verified.issues.push({ code: 'vat_hidden', severity: 'error', message: '항목 관리에서 숨긴 부가세 항목을 다시 사용으로 바꿔 주세요.' });
  }
  const iat = Math.floor(Date.now() / 1000);
  const canSign = parsed.month && !verified.issues.some((i) => i.severity === 'error') && verified.checks.length === 4 && Object.values(parsed.totals).every((v) => v !== null);
  const token = canSign ? signPreviewToken({ v: 1, uid: userId, iat, exp: iat + 1800, month: parsed.month!, rows: parsed.rows, totals: parsed.totals as BillTotals, items: state.items.map((i) => ({ id: i.id, name: i.name, tax_type: i.tax_type, is_active: i.is_active, updated_at: i.updated_at })), entries: state.entries.map((e) => ({ item_id: e.item_id, updated_at: e.updated_at })) }) : null;
  return { token, expiresAt: token ? new Date((iat + 1800) * 1000).toISOString() : null, month: parsed.month, rows: parsed.rows, totals: parsed.totals, checks: verified.checks, issues: verified.issues, items, matches: matchRows(parsed.rows, items), existing: state.existing };
}

function validateBody(value: unknown): BillCommitInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError('요청 형식이 올바르지 않습니다.');
  const b = value as Record<string, unknown>;
  if (Object.keys(b).some((k) => !['token', 'decisions', 'overwrite'].includes(k)) || typeof b.token !== 'string' || b.token.length > 200000 || typeof b.overwrite !== 'boolean' || !Array.isArray(b.decisions) || b.decisions.length < 1 || b.decisions.length > 60) throw new ApiError('요청 형식이 올바르지 않습니다.');
  for (const d of b.decisions) {
    if (!d || typeof d !== 'object' || Array.isArray(d) || !Number.isInteger(d.rowIndex) || d.rowIndex < 0 || (d.mode === 'new' ? Object.keys(d).some((k) => !['rowIndex', 'mode'].includes(k)) : d.mode !== 'existing' || !isUuid(d.itemId) || typeof d.rename !== 'boolean' || Object.keys(d).some((k) => !['rowIndex', 'mode', 'itemId', 'rename'].includes(k)))) throw new ApiError('항목별 결정을 확인해 주세요.');
  }
  return b as unknown as BillCommitInput;
}

export async function commitImport(db: SupabaseClient, userId: string, body: unknown) {
  const input = validateBody(body);
  const verified = verifyPreviewToken(input.token, userId);
  if (!verified.ok) throw new ApiError(verified.reason === 'expired' ? '분석 결과가 만료되었습니다. 다시 분석해 주세요.' : '분석 결과가 올바르지 않습니다.', verified.reason === 'expired' ? 409 : 400);
  const p = verified.payload;
  if (!revalidateTokenRows(p.rows, p.totals)) throw new ApiError('고지서 내용을 다시 확인해 주세요.');
  const checks = verifyBill({ month: p.month, rows: p.rows, totals: p.totals, usage: null, issues: [] });
  if (checks.checks.length !== 4 || checks.issues.some((i) => i.severity === 'error')) throw new ApiError('고지서 합계가 일치하지 않습니다.');
  const state = await snapshot(db, p.month);
  const items = state.items.map(mapItem);
  const preview: BillImportPreview = { token: input.token, expiresAt: null, month: p.month, rows: p.rows, totals: p.totals, checks: checks.checks, issues: checks.issues, items, matches: matchRows(p.rows, items), existing: state.existing };
  const decisionCheck = checkDecisions(preview, input.decisions, input.overwrite);
  if (!decisionCheck.ok) throw new ApiError(decisionCheck.blockers[0].message);
  const newItems: object[] = [], renames: object[] = [], expectedItems: object[] = [], expectedEntries: object[] = [], entries: object[] = [];
  for (const d of input.decisions) {
    const row = p.rows.find((r) => r.index === d.rowIndex)!;
    const fields = { usage: row.usage, unit_price: null, amount: row.amount, amount_overridden: false };
    const resolved = resolveAmount(fields);
    if ('error' in resolved || resolved.amount !== row.amount) throw new ApiError('항목 금액을 확인해 주세요.');
    if (d.mode === 'new') {
      const ref = `n${d.rowIndex}`;
      newItems.push({ ref, name: row.name, tax_type: row.taxType });
      entries.push({ item: { ref }, ...fields });
    } else {
      const old = p.items.find((i) => i.id === d.itemId);
      if (!old) throw new ApiError('분석 뒤 항목이 바뀌었습니다. 다시 분석해 주세요.', 409);
      expectedItems.push({ id: old.id, updated_at: old.updated_at, tax_type: old.tax_type });
      expectedEntries.push({ item_id: old.id, updated_at: p.entries.find((e) => e.item_id === old.id)?.updated_at ?? null });
      if (d.rename) renames.push({ id: old.id, name: row.name });
      entries.push({ item: { id: old.id }, ...fields });
    }
  }
  const { data, error } = await db.rpc('import_maintenance_fee_bill', { p_month: p.month, p_user: userId, p_payload: { new_items: newItems, renames, expected_items: expectedItems, expected_entries: expectedEntries, entries } });
  if (error) {
    const messages: Record<string, string> = { MF001: '분석 뒤 이 달 기록이 바뀌었습니다. 다시 분석해 주세요.', MF002: '분석 뒤 항목이 바뀌거나 숨겨졌습니다. 다시 분석해 주세요.', MF003: '항목은 최대 200개까지 등록할 수 있습니다. 쓰지 않는 항목을 삭제해 주세요.', MF004: '같은 이름의 항목이 있습니다(숨긴 항목 포함). 항목 관리에서 확인해 주세요.', MF005: '분석 뒤 이 달에 고지서에 없는 항목의 기록이 생겼습니다. 다시 분석해 주세요.', '23505': itemUniqueMessage(error) };
    throw new ApiError(messages[error.code] ?? '관리비를 저장하지 못했습니다. 변경은 모두 취소됐습니다.', messages[error.code] ? 409 : 500);
  }
  return { month: p.month, createdItems: newItems.length, renamedItems: data.renamed, insertedEntries: data.inserted, updatedEntries: data.updated };
}
