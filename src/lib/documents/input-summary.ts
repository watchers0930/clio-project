import { parseWorkRows } from '@/lib/documents/weekly-work-rows';
import { computeQuote, normalizeVatMode, parseQuoteItems } from '@/lib/documents/quote-items';

/**
 * 입력값 한 칸의 요약 표시(새 문서 확인 단계) — 표 칸(JSON 배열)은 원문 대신 건수·합계로.
 * 파서·계산은 편집기·서버 검증과 같은 공용 함수. 순수 함수.
 */
export function summarizeInputValue(key: string, value: string, inputs: Record<string, string>): string {
  if (key === 'quote_items') {
    const parsed = parseQuoteItems(value);
    if (!parsed.ok) return '품목 형식 오류';
    const quote = computeQuote(parsed.rows, normalizeVatMode(inputs.vat_mode));
    if (quote.lines.length === 0) return '품목 없음';
    if (!quote.hasAmount) return `${quote.lines.length}개 품목`;
    // 일부 품목만 금액이 계산되면 부분 합계임을 밝힌다(전체 합계로 오해 방지)
    const partial = quote.lines.some((line) => line.supply === null);
    return `${quote.lines.length}개 품목 · ${partial ? '계산된 합계' : '합계'} ${quote.total.toLocaleString('en-US')}원`;
  }
  if (key === 'work_rows') {
    const parsed = parseWorkRows(value);
    if (!parsed.ok) return '금주 업무 형식 오류';
    const count = parsed.rows.filter((row) => row.content.trim()).length;
    return count ? `${count}건` : '없음';
  }
  return value;
}
