'use client';

import { useState } from 'react';
import { Button, Modal } from '@/components/ui';
import { dateLabel } from '@/lib/autolog/week';
import type { AutologWeekView } from '@/types/autolog';
import { kstDateFromISO } from '@/lib/utils/date-kst';

// 반영 대상 바꾸기(설계서 §9 /api/autolog/target, D3·D5) — 후보는 서버가 고른 '본인 작성·잠금 아님·같은 주' 문서만.
// 직접 쓴 주간업무를 대상으로 하거나, 자동 문서를 따로 만든다(documentId=null).

const SEPARATE = '__separate__';
// 행 전체 클릭용 label — 전역 label 규칙(@layer 밖, display:inline-block·margin-bottom)이 Tailwind 를 이기므로
// 배치는 안쪽 div(flex) 가 맡고, 여기서는 block 과 아래 여백 0 을 명시한다(줄 간격은 부모 gap)
const ROW_LABEL = { display: 'block', marginBottom: 0 } as const;

interface Props {
  week: AutologWeekView | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (documentId: string | null) => void;
}

export function AutologTargetModal({ week, busy, onClose, onSubmit }: Props) {
  // 창을 열 때마다 새로 그린다(호출부가 key 로 week 를 넘김) — 지금 대상이 기본 선택
  // 지금 대상이 후보(직접 쓴 문서)에 없으면 자동 문서를 쓰는 중이다
  const [selected, setSelected] = useState<string>(
    week?.documentId && week.candidates?.some((c) => c.id === week.documentId) ? week.documentId : SEPARATE,
  );
  if (!week) return null;
  const candidates = week.candidates ?? [];

  return (
    <Modal open onClose={onClose} size="md" title="반영 대상 바꾸기" description={`${dateLabel(week.weekStart)} 주 자동 기록을 어느 문서에 반영할지 고릅니다.`}>
      <div className="flex flex-col gap-2.5">
        {candidates.map((c) => (
          <label key={c.id} style={ROW_LABEL} className="cursor-pointer rounded-xl border border-border px-4 py-3 hover:bg-surface-secondary">
            <div className="flex items-center gap-3">
              <input type="radio" name="autolog-target" checked={selected === c.id} onChange={() => setSelected(c.id)} />
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{c.title}</span>
              <span className="shrink-0 text-[11px] text-foreground-tertiary">{kstDateFromISO(c.createdAt)}</span>
              {c.id === week.documentId && <span className="shrink-0 text-[11px] font-medium text-primary">현재</span>}
            </div>
          </label>
        ))}
        <label style={ROW_LABEL} className="cursor-pointer rounded-xl border border-border px-4 py-3 hover:bg-surface-secondary">
          <div className="flex items-center gap-3">
            <input type="radio" name="autolog-target" checked={selected === SEPARATE} onChange={() => setSelected(SEPARATE)} />
            <span className="text-[13px] text-foreground">자동 문서 따로 만들기</span>
          </div>
        </label>
        {candidates.length === 0 && <p className="text-[12px] text-foreground-tertiary">이번 주에 반영 대상으로 고를 수 있는 다른 주간업무가 없습니다.</p>}
      </div>
      <div className="flex justify-end gap-2.5">
        <Button variant="secondary" size="sm" onClick={onClose}>취소</Button>
        <Button size="sm" loading={busy} onClick={() => onSubmit(selected === SEPARATE ? null : selected)}>바꾸기</Button>
      </div>
    </Modal>
  );
}
