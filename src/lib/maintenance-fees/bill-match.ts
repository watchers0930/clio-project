import type { BillImportPreview, BillRow, DecisionCheck, RowDecision, RowMatch } from './bill-import-types';
import type { FeeItem } from './types';
import { normalizeItemName } from './validate';

export const itemKey = (name: string) => normalizeItemName(name).replace(/\s/g, '');

export function matchRows(rows: BillRow[], items: FeeItem[]): RowMatch[] {
  return rows.map((row) => {
    const candidates = items.filter((item) => item.is_active && (row.source === 'vat' ? item.tax_type === 'vat' : itemKey(item.name) === row.key));
    const status = candidates.length === 0 ? 'unmatched' : candidates.length > 1 ? 'ambiguous' : candidates[0].tax_type === row.taxType ? 'matched' : 'tax_mismatch';
    return { rowIndex: row.index, status, itemId: status === 'matched' ? candidates[0].id : null, candidateIds: candidates.map((item) => item.id) };
  });
}

export function checkDecisions(preview: BillImportPreview, decisions: RowDecision[], overwrite: boolean): DecisionCheck {
  const blockers: DecisionCheck['blockers'] = [];
  const overwriteTargets: DecisionCheck['overwriteTargets'] = [];
  const block = (rowIndex: number | null, message: string) => blockers.push({ rowIndex, message });
  if (preview.issues.some((issue) => issue.severity === 'error')) block(null, '검산이 맞지 않아 저장할 수 없습니다. 직접 입력해 주세요.');
  const seenRows = new Set<number>();
  const seenItems = new Set<string>();
  const proposed = new Set<string>();
  let newCount = 0;
  for (const decision of decisions) {
    const row = preview.rows.find((r) => r.index === decision.rowIndex);
    if (!row || seenRows.has(decision.rowIndex)) { block(decision.rowIndex, '항목별 결정을 확인해 주세요.'); continue; }
    seenRows.add(decision.rowIndex);
    const item = decision.mode === 'existing' ? preview.items.find((i) => i.id === decision.itemId) : undefined;
    if (decision.mode === 'existing') {
      if (!item || !item.is_active) { block(row.index, '사용할 수 없는 항목입니다.'); continue; }
      if (item.tax_type !== row.taxType) block(row.index, `항목 관리에서 '${item.name}'의 구분을 ${row.taxType === 'taxable' ? '과세' : row.taxType === 'exempt' ? '비과세' : '부가세'}로 바꿔 주세요`);
      if (seenItems.has(item.id)) block(row.index, '같은 항목을 두 번 연결할 수 없습니다.');
      seenItems.add(item.id);
      const before = preview.existing.find((entry) => entry.itemId === item.id);
      if (before) overwriteTargets.push({ rowIndex: row.index, itemId: item.id, before, afterAmount: row.amount, afterUsage: row.usage });
    } else {
      newCount++;
      if (row.source === 'vat' && preview.items.some((i) => i.tax_type === 'vat')) block(row.index, '부가세 항목이 이미 있습니다.');
    }
    if (decision.mode === 'new' || (decision.mode === 'existing' && decision.rename && item?.name !== row.name)) {
      if (preview.items.some((i) => i.id !== item?.id && itemKey(i.name) === row.key) || proposed.has(row.key)) block(row.index, `'${row.name}'과(와) 같은 이름의 항목이 있습니다(숨긴 항목 포함). 항목 관리에서 확인해 주세요.`);
      proposed.add(row.key);
    }
  }
  if (seenRows.size !== preview.rows.length) block(null, '모든 항목의 연결을 선택해 주세요.');
  // 저장 후 그 달 합계 = 고지서 총액 — 고지서에 없는 항목의 이번 달 기록이 남으면 합계가 어긋난다
  const leftovers = preview.existing.filter((e) => !seenItems.has(e.itemId));
  if (leftovers.length) {
    const names = leftovers.map((e) => preview.items.find((i) => i.id === e.itemId)?.name ?? '알 수 없는 항목').join(', ');
    block(null, `고지서에 없는 항목의 이번 달 기록이 있습니다(${names}). 고지서 행에 연결하거나 월별 화면에서 지운 뒤 다시 불러와 주세요.`);
  }
  if (preview.items.length + newCount > 200) block(null, '항목은 최대 200개까지 등록할 수 있습니다. 쓰지 않는 항목을 삭제해 주세요.');
  if (overwriteTargets.length && !overwrite) block(null, '기존 기록을 덮어쓰려면 동의해 주세요');
  return { ok: blockers.length === 0, blockers, overwriteTargets };
}

