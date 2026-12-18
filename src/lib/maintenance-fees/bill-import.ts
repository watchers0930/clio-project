import type { BillCheck, BillIssue, BillIssueCode, BillRow, BillTotals, ParsedBill } from './bill-import-types';
import { itemKey } from './bill-match';
import { AMOUNT_MAX, USAGE_MAX, optNum, normalizeItemName } from './validate';

const amount = '-?\\d{1,3}(?:,\\d{3})+|-?\\d+';
const error = (code: BillIssueCode, message: string): BillIssue => ({ code, severity: 'error', message: message + ' 직접 입력해 주세요.' });
export function normalizeBillText(raw: string): string {
  return raw.normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ');
}
export function parseBill(raw: string): ParsedBill {
  const text = normalizeBillText(raw);
  const issues: BillIssue[] = [];
  const months = [...text.matchAll(/(20\d{2})\s*년\s*(\d{1,2})\s*월\s*분/g)];
  const valid = [...new Set(months.filter((m) => +m[2] >= 1 && +m[2] <= 12).map((m) => `${m[1]}-${m[2].padStart(2, '0')}`))];
  const month = valid.length === 1 ? valid[0] : null;
  if (!month) issues.push(error(valid.length > 1 ? 'month_ambiguous' : 'month_missing', '고지서의 월을 확인할 수 없습니다.'));
  const totals: ParsedBill['totals'] = { supply: null, vat: null, taxableTotal: null, exemptTotal: null, grandTotal: null, other: null };
  const labels: Record<Exclude<keyof BillTotals, 'grandTotal'>, string> = { supply: '공급가액', vat: '부가세', taxableTotal: '(?<!비)과세합', exemptTotal: '비과세합?', other: '기타항목' };
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    const re = new RegExp(labels[key] + '\\s*(' + amount + ')(?![\\d,])', 'g');
    const values = [...new Set([...text.matchAll(re)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => Number.isSafeInteger(n) && Math.abs(n) <= AMOUNT_MAX))];
    if (values.length === 1) totals[key] = values[0];
    else issues.push(error(values.length ? 'total_ambiguous' : 'total_missing', '고지서 합계를 확인할 수 없습니다.'));
  }
  const grands = [...new Set(months.filter((m) => +m[2] >= 1 && +m[2] <= 12).flatMap((m) => {
    const found = text.slice((m.index ?? 0) + m[0].length).match(/^\s*(\d{1,3}(?:,\d{3})+)/);
    return found ? [Number(found[1].replace(/,/g, ''))] : [];
  }).filter((n) => Number.isSafeInteger(n) && Math.abs(n) <= AMOUNT_MAX))];
  if (grands.length === 1) totals.grandTotal = grands[0];
  else issues.push(error(grands.length ? 'total_ambiguous' : 'total_missing', '당월 부과액을 확인할 수 없습니다.'));
  if (totals.other !== null && totals.other !== 0) issues.push(error('other_nonzero', '기타항목이 있어 불러올 수 없습니다.'));
  const supplyMatch = new RegExp('공급가액\\s*(' + amount + ')(?![\\d,])').exec(text);
  const before = supplyMatch ? text.slice(0, supplyMatch.index) : '';
  const addresses = [...before.matchAll(/\d+동\s*\d+호/g)];
  let section = addresses.length ? before.slice((addresses.at(-1)?.index ?? 0) + (addresses.at(-1)?.[0].length ?? 0)) : '';
  const resident = text.match(/㎡\s*([^\d]{2,60}?)\s*\d/);
  if (resident && section.trimStart().startsWith(resident[1].trim())) section = section.trimStart().slice(resident[1].trim().length);
  const rows: BillRow[] = [];
  const pairs = new RegExp('([^\\d,]+?)\\s*(' + amount + ')\\s*(과|비)', 'g');
  let end = 0;
  for (const match of section.matchAll(pairs)) {
    if (section.slice(end, match.index).trim()) issues.push(error('row_invalid', '항목을 확인할 수 없습니다.'));
    end = (match.index ?? 0) + match[0].length;
    const name = normalizeItemName(match[1]);
    const value = Number(match[2].replace(/,/g, ''));
    if (!name || name.length > 50 || !Number.isSafeInteger(value) || Math.abs(value) > AMOUNT_MAX) { issues.push(error('row_invalid', '항목을 확인할 수 없습니다.')); continue; }
    const taxType = match[3] === '과' ? 'taxable' : 'exempt';
    if ((name.includes('(과)') && taxType !== 'taxable') || (name.includes('(비)') && taxType !== 'exempt')) issues.push(error('row_tax_conflict', '항목의 과세 구분이 일치하지 않습니다.'));
    rows.push({ index: rows.length, name, key: itemKey(name), amount: value, taxType, usage: null, source: 'line' });
  }
  if (section.slice(end).trim() || rows.length > 59) issues.push(error('row_invalid', '항목을 확인할 수 없습니다.'));
  if (!rows.length) issues.push(error('rows_missing', '고지서 항목을 찾지 못했습니다.'));
  if (totals.vat !== null) rows.push({ index: rows.length, name: '부가세', key: itemKey('부가세'), amount: totals.vat, taxType: 'vat', usage: null, source: 'vat' });
  const meters = [...text.matchAll(/전기\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/g)];
  const electricity = rows.filter((row) => row.key === '세대전기료' && row.source === 'line');
  let usage: number | null = null;
  if (meters.length === 1 && electricity.length === 1) {
    const [, a, b, c] = meters[0];
    const n = Number(c);
    if (optNum(n, '사용량', { min: 0, max: USAGE_MAX, decimals: 3 }).ok && Number((Number(b) - Number(a)).toFixed(3)) === n) { usage = n; electricity[0].usage = n; }
  }
  if (usage === null) issues.push({ code: 'usage_unverified', severity: 'warning', message: '전기 사용량을 확인하지 못해 기록하지 않습니다.' });
  return { month, rows, totals, usage, issues };
}

export function revalidateTokenRows(rows: BillRow[], totals: BillTotals): boolean {
  return totals.other === 0 && rows.every((r) => !(r.name.includes('(과)') && r.taxType !== 'taxable') && !(r.name.includes('(비)') && r.taxType !== 'exempt'));
}
export function verifyBill(parsed: ParsedBill): { checks: BillCheck[]; issues: BillIssue[] } {
  const issues = [...parsed.issues];
  const t = parsed.totals;
  if (!parsed.month || !parsed.rows.some((r) => r.source === 'line') || Object.values(t).some((v) => v === null)) return { checks: [], issues };
  const taxable = parsed.rows.filter((r) => r.source === 'line' && r.taxType === 'taxable').reduce((sum, r) => sum + r.amount, 0);
  const exempt = parsed.rows.filter((r) => r.source === 'line' && r.taxType === 'exempt').reduce((sum, r) => sum + r.amount, 0);
  const checks: BillCheck[] = [
    { id: 'supply', label: '과세 항목 합 = 공급가액', left: taxable, right: t.supply!, ok: taxable === t.supply },
    { id: 'taxTotal', label: '공급가액 + 부가세 = 과세합', left: t.supply! + t.vat!, right: t.taxableTotal!, ok: t.supply! + t.vat! === t.taxableTotal },
    { id: 'exemptTotal', label: '비과세 항목 합 = 비과세합', left: exempt, right: t.exemptTotal!, ok: exempt === t.exemptTotal },
    { id: 'grandTotal', label: '과세합 + 비과세합 = 당월부과액계', left: t.taxableTotal! + t.exemptTotal!, right: t.grandTotal!, ok: t.taxableTotal! + t.exemptTotal! === t.grandTotal },
  ];
  if (checks.some((c) => !c.ok)) issues.push(error('check_failed', '고지서 합계가 일치하지 않습니다.'));
  return { checks, issues };
}

