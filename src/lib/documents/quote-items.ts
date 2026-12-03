/**
 * 견적서 품목(quote_items) 구조 계약과 금액 계산 — 단일 출처.
 * 화면 편집기(QuoteItemsEditor)·서버 PATCH 검증(input-validation)·미리보기·PDF 렌더(applyQuoteDisplay)가 같은 함수를 쓴다.
 * 순수 함수.
 */
export interface QuoteItem {
  name: string;
  spec: string;
  qty: string;
  price: string;
  note: string;
}

export type VatMode = '별도' | '포함' | '면세';
export const VAT_MODES: readonly VatMode[] = ['별도', '포함', '면세'];

export const QUOTE_ITEM_LIMITS = { rows: 30, name: 100, spec: 100, note: 60, digits: 12, qtyDecimals: 2 } as const;
/** 품목 한 줄 금액 상한(900조 원) — 넘으면 계산하지 않는다(부동소수 오차 없이 정수로 나누기 위한 범위) */
const MAX_LINE_AMOUNT = 900_000_000_000_000;

/** 손상 데이터는 ok:false — 표로 편집·저장하지 않는다(정상 빈 행으로 덮어쓰기 방지). 빈 값은 품목 없음 */
export function parseQuoteItems(value: string | undefined | null): { ok: true; rows: QuoteItem[] } | { ok: false } {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return { ok: true, rows: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(parsed) || parsed.length > QUOTE_ITEM_LIMITS.rows) return { ok: false };
  const rows: QuoteItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false };
    const r = item as Record<string, unknown>;
    const fields = [r.name, r.spec, r.qty, r.price, r.note];
    if (fields.some((f) => typeof f !== 'string')) return { ok: false };
    const row = { name: r.name as string, spec: r.spec as string, qty: r.qty as string, price: r.price as string, note: r.note as string };
    if (row.name.length > QUOTE_ITEM_LIMITS.name || row.spec.length > QUOTE_ITEM_LIMITS.spec || row.note.length > QUOTE_ITEM_LIMITS.note
      || row.qty.length > QUOTE_ITEM_LIMITS.digits + 4 || row.price.length > QUOTE_ITEM_LIMITS.digits + 4) {
      return { ok: false };
    }
    rows.push(row);
  }
  return { ok: true, rows };
}

export const isBlankQuoteItem = (r: QuoteItem) =>
  !r.name.trim() && !r.spec.trim() && !r.qty.trim() && !r.price.trim() && !r.note.trim();

/** 숫자·쉼표만으로 된 0 이상 정수만 인정 — '1.5'·'약 10'·'-3' 은 null(틀린 금액을 찍지 않고 빈칸) */
export function quoteNumber(raw: string | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  if (!/^[0-9][0-9,]*$/.test(trimmed)) return null;
  const digits = trimmed.replace(/,/g, '');
  if (digits.length > QUOTE_ITEM_LIMITS.digits) return null;
  const num = Number(digits);
  return Number.isSafeInteger(num) ? num : null;
}

/**
 * 수량 — 정수 또는 소수 둘째 자리까지(예: 1.5 M/M). 100배 한 정수(센트 단위)로 돌려줘 금액을 정수로만 계산한다.
 * '1식'·'-1'·'1.234' 는 null(빈칸).
 */
export function quoteQuantityCents(raw: string | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  const m = trimmed.match(/^([0-9][0-9,]*)(?:\.([0-9]{1,2}))?$/);
  if (!m) return null;
  const whole = m[1].replace(/,/g, '');
  if (whole.length > QUOTE_ITEM_LIMITS.digits) return null;
  const cents = Number(whole) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return Number.isSafeInteger(cents) ? cents : null;
}

export function normalizeVatMode(raw: string | undefined): VatMode {
  return VAT_MODES.includes(raw as VatMode) ? (raw as VatMode) : '별도';
}

export interface QuoteLine extends QuoteItem {
  /** 수량·단가가 모두 숫자일 때만 계산값, 아니면 null(빈칸) */
  supply: number | null;
  tax: number | null;
}

export interface QuoteTotals {
  lines: QuoteLine[];
  supply: number;
  tax: number;
  total: number;
  /** 금액이 계산된 품목이 하나라도 있는지 — 없으면 합계 칸을 비운다 */
  hasAmount: boolean;
}

/**
 * 품목별 공급가액·세액과 합계.
 * - 별도: 공급가액 = 수량×단가(소수 수량은 원 미만 반올림), 세액 = 공급가액의 10%(원 미만 버림)
 * - 포함: 수량×단가를 부가세 포함 금액으로 보고 공급가액 = 반올림(금액÷1.1), 세액 = 금액 − 공급가액
 * - 면세: 세액 0
 * 세액 합계는 품목별 세액의 합(표에 찍힌 숫자와 합계가 어긋나지 않게).
 */
export function computeQuote(rows: QuoteItem[], vatMode: VatMode): QuoteTotals {
  const lines: QuoteLine[] = rows.filter((r) => !isBlankQuoteItem(r)).map((r) => {
    const qtyCents = quoteQuantityCents(r.qty);
    const price = quoteNumber(r.price);
    // 금액 = 수량×단가(소수 수량은 원 미만 반올림). 정수부·소수부를 나눠 곱해 중간값이 넘치지 않게. 상한을 넘으면 빈칸
    const amount = qtyCents !== null && price !== null
      ? Math.floor(qtyCents / 100) * price + Math.floor(((qtyCents % 100) * price + 50) / 100)
      : null;
    if (amount === null || !Number.isSafeInteger(amount) || amount > MAX_LINE_AMOUNT) return { ...r, supply: null, tax: null };
    if (vatMode === '면세') return { ...r, supply: amount, tax: 0 };
    if (vatMode === '포함') {
      // 공급가액 = 반올림(금액×10/11) — 정수 연산(상한 안에서 정확)
      const supply = Math.floor((amount * 10 + 5) / 11);
      return { ...r, supply, tax: amount - supply };
    }
    return { ...r, supply: amount, tax: Math.floor(amount / 10) };
  });
  const priced = lines.filter((l) => l.supply !== null);
  const supply = priced.reduce((sum, l) => sum + (l.supply ?? 0), 0);
  const tax = priced.reduce((sum, l) => sum + (l.tax ?? 0), 0);
  // 합계가 정수 정밀도를 넘으면(상한×30행 근처) 틀린 숫자를 찍지 않고 합계를 비운다
  if (!Number.isSafeInteger(supply + tax)) return { lines, supply: 0, tax: 0, total: 0, hasAmount: false };
  return { lines, supply, tax, total: supply + tax, hasAmount: priced.length > 0 };
}
