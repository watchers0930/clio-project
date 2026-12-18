'use client';

import { won } from '@/lib/maintenance-fees/format';
import type { BillImportPreview, DecisionCheck } from '@/lib/maintenance-fees/bill-import-types';

interface Props {
  preview: BillImportPreview;
  targets: DecisionCheck['overwriteTargets'];
  agreed: boolean;
  disabled: boolean;
  onAgree: (agree: boolean) => void;
}

/** 이 달에 이미 기록이 있는 항목을 덮어쓸 때 — 대상 요약과 동의 */
export function BillOverwriteNotice({ preview, targets, agreed, disabled, onAgree }: Props) {
  if (targets.length === 0) {
    return null;
  }
  const nameOf = (itemId: string) => preview.items.find((it) => it.id === itemId)?.name ?? '알 수 없는 항목';

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3" aria-label="덮어쓰기 확인">
      <p className="text-[13px] font-semibold text-amber-800">이 달에 이미 기록이 있는 항목 {targets.length}개를 고지서 값으로 덮어씁니다.</p>
      <ul className="flex flex-col gap-2.5 text-[12px] text-amber-800">
        {targets.map((t) => (
          <li key={t.itemId}>
            {nameOf(t.itemId)}: {won(t.before.amount)}원 → {won(t.afterAmount)}원
            {t.before.usage !== t.afterUsage && ` · 사용량 ${t.before.usage ?? '없음'} → ${t.afterUsage ?? '없음'}`}
            {t.before.unitPrice !== null && ' · 단가는 비워집니다'}
            {t.before.amountOverridden && ' · 직접 입력 표시가 풀립니다'}
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-amber-700">
        메모는 그대로 둡니다.
      </p>
      <label className="text-[13px] font-medium text-amber-900" style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 0 }}>
        <input type="checkbox" checked={agreed} disabled={disabled} onChange={(e) => onAgree(e.target.checked)} />
        기존 기록을 덮어쓰는 데 동의합니다
      </label>
    </section>
  );
}
