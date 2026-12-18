'use client';

import { useId, useMemo } from 'react';
import { sortFeeItems } from '@/lib/maintenance-fees/calc';
import { won } from '@/lib/maintenance-fees/format';
import { TAX_TYPE_LABEL, TAX_TYPES } from '@/lib/maintenance-fees/types';
import type { BillImportPreview, BillRow, DecisionCheck, ExistingEntry, RowDecision, RowMatchStatus } from '@/lib/maintenance-fees/bill-import-types';

interface Props {
  preview: BillImportPreview;
  decisions: Record<number, RowDecision>;
  blockers: DecisionCheck['blockers'];
  disabled: boolean;
  onDecide: (rowIndex: number, value: string) => void;
  onRename: (rowIndex: number, rename: boolean) => void;
}

// 전역 td{font-size:14px} 가 @layer 밖이라 글자 크기 유틸이 먹지 않는다 → 셀 스타일로 직접 지정
const td = { fontSize: '13px', padding: '10px 14px', verticalAlign: 'top' as const };
const selectCls =
  'w-full rounded-xl border border-border bg-surface-secondary px-3 py-2.5 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50';

const STATUS_HINT: Partial<Record<RowMatchStatus, string>> = {
  ambiguous: '같은 이름의 항목이 여러 개입니다. 하나를 골라 주세요.',
  tax_mismatch: '같은 이름의 항목이 있지만 구분이 다릅니다.',
  unmatched: '같은 이름의 항목이 없습니다. 기존 항목에 연결하거나 새로 추가하세요.',
};

function selectValue(d: RowDecision | undefined): string {
  if (!d) return '';
  return d.mode === 'new' ? 'new' : d.itemId;
}

// 전역 label{display:inline-block; margin-bottom} 가 @layer 밖이라 flex·gap 유틸이 먹지 않는다 → 인라인 스타일
const checkLabel: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, paddingTop: 10, marginBottom: 0 };

/** 이 달 기존 기록 → 고지서 값 */
function BeforeAfter({ row, before }: { row: BillRow; before: ExistingEntry | null }) {
  if (!before) return <span className="text-foreground-tertiary">새 기록</span>;
  const changed = before.amount !== row.amount || before.usage !== row.usage;
  return (
    <span className={changed ? 'text-amber-700' : 'text-foreground-secondary'}>
      {won(before.amount)} → {won(row.amount)}
      {!changed && ' (같음)'}
    </span>
  );
}

/** 고지서 행마다 연결할 항목 고르기 · 이름 변경 · 기존값 → 새값 */
export function BillMappingTable({ preview, decisions, blockers, disabled, onDecide, onRename }: Props) {
  // 선택 후보는 활성 항목만 (숨김 포함 전체는 이름 충돌 안내용으로 서버가 쓴다)
  const groups = useMemo(() => {
    const active = sortFeeItems(preview.items).filter((it) => it.is_active);
    return TAX_TYPES.map((t) => ({ taxType: t, items: active.filter((it) => it.tax_type === t) })).filter((g) => g.items.length > 0);
  }, [preview.items]);
  const itemById = useMemo(() => new Map(preview.items.map((it) => [it.id, it])), [preview.items]);
  const existingByItem = useMemo(() => new Map(preview.existing.map((e) => [e.itemId, e])), [preview.existing]);
  const matchByRow = useMemo(() => new Map(preview.matches.map((m) => [m.rowIndex, m])), [preview.matches]);
  const uid = useId();

  return (
    <section className="flex flex-col gap-2.5" aria-label="항목 연결">
      <div className="flex flex-col gap-2.5">
        <h3 className="text-[14px] font-semibold text-foreground">항목 연결</h3>
        <p className="text-[12px] text-foreground-tertiary">고지서의 각 줄을 저장할 관리비 항목에 연결합니다. 금액은 고지서에서 읽은 값 그대로 저장됩니다.</p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[720px]">
          <thead className="bg-surface-secondary">
            <tr className="text-left text-foreground-secondary">
              <th style={td} className="font-medium">고지서 항목</th>
              <th style={td} className="text-right font-medium">금액</th>
              <th style={td} className="w-[300px] font-medium">연결할 항목</th>
              <th style={td} className="font-medium">이 달 기존 → 새 값</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => {
              const d = decisions[row.index];
              const item = d?.mode === 'existing' ? itemById.get(d.itemId) ?? null : null;
              const rowBlockers = blockers.filter((b) => b.rowIndex === row.index);
              const hint = d ? null : STATUS_HINT[matchByRow.get(row.index)?.status ?? 'unmatched'];
              const hintId = `${uid}-hint-${row.index}`;
              const errId = `${uid}-err-${row.index}`;
              const describedBy = [hint && hintId, rowBlockers.length > 0 && errId].filter(Boolean).join(' ') || undefined;
              return (
                <tr key={row.index} className="border-t border-border">
                  <td style={td}>
                    <div className="flex flex-col gap-2.5">
                      <span className="font-medium text-foreground">{row.name}</span>
                      <span className="text-[11px] text-foreground-tertiary">
                        {TAX_TYPE_LABEL[row.taxType]}
                        {row.usage !== null && ` · 사용량 ${row.usage.toLocaleString('ko-KR', { maximumFractionDigits: 3 })}`}
                      </span>
                    </div>
                  </td>
                  <td style={td} className="text-right font-mono">
                    {won(row.amount)}
                  </td>
                  <td style={td}>
                    {/* 오류 영역은 비어 있어도 live region 으로 남아야 해서 gap 대신 padding 으로 간격을 둔다(클리오 전역 margin·label 규칙이 @layer 밖이라 mt·flex 유틸 무효) */}
                    <div className="flex flex-col">
                      <select
                        value={selectValue(d)}
                        onChange={(e) => onDecide(row.index, e.target.value)}
                        disabled={disabled}
                        aria-label={`${row.name} 연결할 항목`}
                        aria-describedby={describedBy}
                        aria-invalid={rowBlockers.length > 0 || undefined}
                        className={selectCls}
                      >
                        <option value="">선택해 주세요</option>
                        <option value="new">＋ 새 항목으로 추가 ({TAX_TYPE_LABEL[row.taxType]})</option>
                        {groups.map((g) => (
                          <optgroup key={g.taxType} label={TAX_TYPE_LABEL[g.taxType]}>
                            {g.items.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      {d?.mode === 'existing' && item && item.name !== row.name && (
                        <label className="text-[12px] text-foreground-secondary" style={checkLabel}>
                          <input type="checkbox" checked={d.rename} disabled={disabled} onChange={(e) => onRename(row.index, e.target.checked)} />
                          항목 이름을 &lsquo;{row.name}&rsquo;(으)로 변경 (지난 기록도 새 이름으로 보입니다)
                        </label>
                      )}
                      {hint && (
                        <p id={hintId} className="pt-2.5 text-[12px] text-foreground-tertiary">
                          {hint}
                        </p>
                      )}
                      <div id={errId} aria-live="polite">
                        {rowBlockers.map((b, n) => (
                          <p key={n} className="pt-2.5 text-[12px] text-red-500">
                            {b.message}
                          </p>
                        ))}
                      </div>
                    </div>
                  </td>
                  <td style={td}>
                    {d?.mode === 'existing' ? (
                      <BeforeAfter row={row} before={existingByItem.get(d.itemId) ?? null} />
                    ) : d?.mode === 'new' ? (
                      <span className="text-foreground-tertiary">새 항목 · 새 기록</span>
                    ) : (
                      <span className="text-foreground-quaternary">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
