'use client';

import { Badge } from '@/components/ui';
import { autologStatusMeta } from '@/lib/autolog/item-view';
import type { AutologItemView } from '@/types/autolog';

// 항목 반영 상태 배지·빠진 행 안내 — 설정 목록과 대시보드 위젯 공용 UI(문구 판단은 lib/autolog/item-view)

export function AutologStatusBadge({ item }: { item: AutologItemView }) {
  const { label, tone } = autologStatusMeta(item);
  return <Badge variant={tone} className="shrink-0 whitespace-nowrap text-[11px]">{label}</Badge>;
}

/** 문서에서 빠진 자동 행 안내(설계 D4) */
export function AutologMissingNotice({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <p role="status" className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-2.5 text-[12px] text-danger">
      문서에서 빠진 자동 행 {count}개 — 직접 지운 게 아니라면 [다시 넣기]를 눌러 주세요. 열린 편집 화면의 저장이 덮어썼을 수 있습니다.
    </p>
  );
}
