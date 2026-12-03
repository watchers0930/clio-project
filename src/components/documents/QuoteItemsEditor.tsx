'use client';

import { useMemo } from 'react';
// 서버 PATCH 검증·PDF 렌더도 같은 파서·계산을 쓴다(quote_items 구조 계약 단일 출처)
import {
  computeQuote, isBlankQuoteItem, normalizeVatMode, parseQuoteItems, QUOTE_ITEM_LIMITS, type QuoteItem,
} from '@/lib/documents/quote-items';
import { AutoGrowTextarea } from '@/components/ui/auto-grow-textarea';

const EMPTY: QuoteItem = { name: '', spec: '', qty: '', price: '', note: '' };
const won = (n: number) => n.toLocaleString('en-US');
/** 숫자만 남기고 천 단위 쉼표 — 출력 계산(quoteNumber)이 인정하는 형식으로만 저장 */
const toAmount = (raw: string) => {
  const digits = raw.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '').slice(0, QUOTE_ITEM_LIMITS.digits);
  return digits ? Number(digits).toLocaleString('en-US') : '';
};
/** 수량 — 소수점은 한 번, 둘째 자리까지 남긴다('1.5' 를 '15' 로 만들지 않게). 정수 부분은 쉼표 */
const toQuantity = (raw: string) => {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot < 0) return toAmount(cleaned);
  const whole = toAmount(cleaned.slice(0, dot)) || '0';
  return `${whole}.${cleaned.slice(dot + 1).replace(/\./g, '').slice(0, QUOTE_ITEM_LIMITS.qtyDecimals)}`;
};

/**
 * 견적서 품목 표 편집기. 표에 직접 입력하면 상위 documentInputs.quote_items(JSON 문자열)에 즉시 반영되고,
 * 마지막 빈 행에 입력하면 새 빈 행이 생긴다(주간업무 행 편집기와 같은 방식). 금액은 수량×단가로 자동 계산해 보여만 준다.
 */
export function QuoteItemsEditor({
  value,
  vatMode,
  onChange,
}: {
  value: string;
  vatMode: string;
  onChange: (json: string) => void;
}) {
  const parsed = useMemo(() => parseQuoteItems(value), [value]);
  const mode = normalizeVatMode(vatMode);

  // 손상 데이터는 표로 편집하지 않는다(덮어쓰기 방지). 명시적으로 비우는 것만 허용.
  if (!parsed.ok) {
    return (
      <div className="rounded-xl border border-danger/40 bg-danger/5 px-4 py-3">
        <p className="text-sm font-medium text-danger">품목 데이터가 손상되어 표로 편집할 수 없습니다.</p>
        <p className="text-xs text-foreground-secondary" style={{ marginTop: 4 }}>
          기존 값을 덮어쓰지 않도록 편집을 막았습니다. <strong>원문 편집</strong>에서 확인하거나, 아래 버튼으로 표를 비우고 다시 입력하세요.
        </p>
        <button
          type="button"
          onClick={() => onChange('[]')}
          className="rounded-lg border border-danger px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10"
          style={{ marginTop: 8 }}
        >
          품목 표 비우고 다시 입력
        </button>
      </div>
    );
  }

  const rows = parsed.rows;
  const full = rows.length >= QUOTE_ITEM_LIMITS.rows;
  // 편집용: 저장된 행 + (한도 전이면) 마지막에 빈 입력 행 1개
  const editRows = full ? rows : [...rows, { ...EMPTY }];
  const quote = computeQuote(rows, mode);
  const lineAmount = (row: QuoteItem) => {
    const line = computeQuote([row], mode).lines[0];
    return line && line.supply !== null ? won(line.supply + (line.tax ?? 0)) : '';
  };

  // 완전히 빈 행은 제외하고 저장(렌더의 computeQuote 필터와 같음)
  const commit = (next: QuoteItem[]) => onChange(JSON.stringify(next.filter((r) => !isBlankQuoteItem(r))));
  const updateCell = (index: number, key: keyof QuoteItem, v: string) =>
    commit(editRows.map((r, i) => (i === index ? { ...r, [key]: v } : r)));
  const removeRow = (index: number) => commit(editRows.filter((_, i) => i !== index));

  const gridCls = 'grid-cols-[3fr_2fr_0.9fr_1.5fr_1.6fr_1.4fr_auto]';
  const cellCls =
    'w-full px-3 py-2.5 border-0 bg-transparent text-sm text-foreground placeholder:text-foreground-quaternary focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white rounded';
  const numCls = `${cellCls} text-right`;
  // 전역 textarea 규칙(@layer 밖)을 이기려면 inline — 옆 input 칸(py-2.5 px-3)과 같은 여백
  const growStyle = { padding: '10px 12px', lineHeight: 1.5 };

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-xl border border-border">
        <div style={{ minWidth: 640 }}>
          <div className={`grid ${gridCls} bg-surface-secondary text-xs font-medium text-foreground-secondary`}>
            <div className="px-3 py-2">품명</div>
            <div className="px-3 py-2">규격</div>
            <div className="px-3 py-2 text-right">수량</div>
            <div className="px-3 py-2 text-right">{mode === '포함' ? '단가(VAT포함)' : '단가'}</div>
            <div className="px-3 py-2 text-right">{mode === '면세' ? '금액' : '금액(VAT포함)'}</div>
            <div className="px-3 py-2">비고</div>
            <div className="px-3 py-2" style={{ width: 36 }} />
          </div>

          {editRows.map((row, index) => {
            const isLast = !full && index === editRows.length - 1;
            return (
              <div key={index} className={`grid ${gridCls} border-t border-border items-center`}>
                <AutoGrowTextarea singleLine className={`${cellCls} block`} style={growStyle} maxLength={QUOTE_ITEM_LIMITS.name}
                  placeholder={isLast ? '품명' : ''} value={row.name} onChange={(v) => updateCell(index, 'name', v)} />
                <input className={cellCls} maxLength={QUOTE_ITEM_LIMITS.spec} placeholder={isLast ? '규격' : ''}
                  value={row.spec} onChange={(e) => updateCell(index, 'spec', e.target.value)} />
                <input className={numCls} inputMode="decimal" placeholder={isLast ? '수량' : ''}
                  value={row.qty} onChange={(e) => updateCell(index, 'qty', toQuantity(e.target.value))} />
                <input className={numCls} inputMode="numeric" placeholder={isLast ? '단가' : ''}
                  value={row.price} onChange={(e) => updateCell(index, 'price', toAmount(e.target.value))} />
                <div className="px-3 py-2.5 text-right text-sm text-foreground-secondary">{lineAmount(row)}</div>
                <input className={cellCls} maxLength={QUOTE_ITEM_LIMITS.note} placeholder={isLast ? '비고' : ''}
                  value={row.note} onChange={(e) => updateCell(index, 'note', e.target.value)} />
                {isLast ? (
                  <span style={{ width: 36 }} />
                ) : (
                  <button type="button" onClick={() => removeRow(index)} aria-label="품목 삭제"
                    className="px-3 py-2 text-foreground-quaternary hover:text-danger" style={{ width: 36 }}>
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap justify-end gap-x-5 gap-y-1 text-sm text-foreground-secondary">
        <span>공급가액 <strong className="text-foreground">{won(quote.supply)}</strong>원</span>
        <span>세액 <strong className="text-foreground">{won(quote.tax)}</strong>원</span>
        <span>합계 <strong className="text-foreground">{won(quote.total)}</strong>원</span>
      </div>
      <p className="text-xs text-foreground-quaternary">
        표에 직접 입력하면 바로 반영되고, 마지막 줄에 입력하면 새 품목이 추가됩니다(최대 {QUOTE_ITEM_LIMITS.rows}개). 수량은 소수 둘째 자리까지, 단가는 원 단위 숫자만 입력합니다. 단위(식·대·M/M)는 규격 칸에 적습니다.
      </p>
    </div>
  );
}
