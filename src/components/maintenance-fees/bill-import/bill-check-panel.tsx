'use client';

import { CheckCircle2, XCircle } from 'lucide-react';
import { won } from '@/lib/maintenance-fees/format';
import type { BillImportPreview, BillTotals } from '@/lib/maintenance-fees/bill-import-types';

interface Props {
  preview: BillImportPreview;
}

// 전역 td{font-size:14px} 가 @layer 밖이라 글자 크기 유틸이 먹지 않는다 → 셀 스타일로 직접 지정 (monthly-fee-table 과 같은 방식)
const td = { fontSize: '13px', padding: '10px 14px' };

const TOTAL_LABELS: [keyof BillTotals, string][] = [
  ['supply', '공급가액'],
  ['vat', '부가세'],
  ['taxableTotal', '과세합'],
  ['exemptTotal', '비과세합'],
  ['grandTotal', '당월부과액계'],
  ['other', '기타항목'],
];

/** 'YYYY-MM' → '2026년 11월분' */
export function billMonthText(month: string | null): string {
  if (!month) return '월을 찾지 못함';
  const [y, m] = month.split('-');
  return `${y}년 ${Number(m)}월분`;
}

const money = (n: number | null) => (n === null ? '—' : `${won(n)}원`);

/** 고지서 월·합계·검산 네 식·차단 사유·경고 */
export function BillCheckPanel({ preview }: Props) {
  const errors = preview.issues.filter((i) => i.severity === 'error');
  const warnings = preview.issues.filter((i) => i.severity === 'warning');
  const allOk = preview.checks.length > 0 && preview.checks.every((c) => c.ok);

  return (
    <section className="flex flex-col gap-3" aria-label="검산 결과">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h3 className="text-[14px] font-semibold text-foreground">{billMonthText(preview.month)} 고지서</h3>
        {allOk && errors.length === 0 ? (
          <span className="flex items-center gap-2.5 text-[12px] font-medium text-success">
            <CheckCircle2 size={14} strokeWidth={1.8} />
            검산 4식 모두 일치
          </span>
        ) : (
          <span className="flex items-center gap-2.5 text-[12px] font-medium text-danger">
            <XCircle size={14} strokeWidth={1.8} />
            저장할 수 없습니다
          </span>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {TOTAL_LABELS.map(([key, label]) => (
          <div key={key} className="flex flex-col gap-2.5 rounded-xl border border-border px-3 py-2.5">
            <dt className="text-[11px] text-foreground-tertiary">{label}</dt>
            <dd className="font-mono text-[13px] font-semibold text-foreground">{money(preview.totals[key])}</dd>
          </div>
        ))}
      </dl>

      {preview.checks.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[480px]">
            <thead className="bg-surface-secondary">
              <tr className="text-left text-foreground-secondary">
                <th style={td} className="font-medium">검산 식</th>
                <th style={td} className="text-right font-medium">계산값</th>
                <th style={td} className="text-right font-medium">고지서</th>
                <th style={td} className="text-center font-medium">결과</th>
              </tr>
            </thead>
            <tbody>
              {preview.checks.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td style={td} className="text-foreground">{c.label}</td>
                  <td style={td} className="text-right font-mono">{won(c.left)}</td>
                  <td style={td} className="text-right font-mono">{won(c.right)}</td>
                  <td style={td} className="text-center">
                    {c.ok ? (
                      <span className="text-success">일치</span>
                    ) : (
                      <span className="text-danger">
                        차이 {c.left - c.right > 0 ? '+' : ''}
                        {won(c.left - c.right)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {errors.length > 0 && (
        <ul className="flex flex-col gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-600">
          {errors.map((i, n) => (
            <li key={`${i.code}-${n}`}>{i.message}</li>
          ))}
        </ul>
      )}
      {errors.length === 0 && !preview.token && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-600">이 고지서는 저장할 수 없습니다. 직접 입력해 주세요.</p>
      )}
      {warnings.length > 0 && (
        <ul className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-700">
          {warnings.map((i, n) => (
            <li key={`${i.code}-${n}`}>{i.message}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
