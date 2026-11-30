import type { AutologItemView } from '@/types/autolog';

// 항목 반영 상태의 화면 문구(설계서 §3.3 sync_status·pending_reason, D4·D5) — 설정 목록과 대시보드 위젯 공용, 순수 함수

const PENDING_LABEL: Record<string, string> = {
  locked: '결재 중 — 반려·완료 후 반영',
  new_version: '새 버전 있음 — 반영 대상 확인',
  manual_report: '직접 쓴 주간업무 있음 — 반영 대상 선택',
  conflict: '동시 편집 — 다시 반영 대기',
  week_dismissed: '이번 주 자동 문서 삭제됨',
  error: '반영 오류 — 다시 반영 대기',
};

export type AutologStatusTone = 'default' | 'success' | 'warning' | 'danger' | 'info';

export function autologStatusMeta(item: AutologItemView): { label: string; tone: AutologStatusTone } {
  switch (item.syncStatus) {
    case 'applied': return { label: '반영됨', tone: 'success' };
    case 'user_edited': return { label: '직접 고친 행', tone: 'info' };
    case 'missing_in_doc': return { label: '문서에서 빠짐', tone: 'danger' };
    case 'deleting': return { label: '삭제 대기', tone: 'default' };
    case 'dismissed': return { label: '마감(반영 안 함)', tone: 'default' };
    default: return { label: PENDING_LABEL[item.pendingReason ?? ''] ?? '반영 대기', tone: 'warning' };
  }
}

/** 되돌리기·다시 넣기 버튼 문구 — 해당 없는 상태면 null */
export function autologRestoreLabel(item: AutologItemView): string | null {
  if (item.syncStatus === 'user_edited') return '자동 기록으로 되돌리기';
  if (item.syncStatus === 'missing_in_doc') return '다시 넣기';
  return null;
}

/** 되돌리기가 사람의 편집을 덮는 경우의 확인 문구 — 확인이 필요 없으면 null(다시 넣기는 지운 행을 채울 뿐이다) */
export function autologRestoreConfirm(item: AutologItemView): { title: string; description: string } | null {
  if (item.syncStatus !== 'user_edited') return null;
  return {
    title: `'${item.title}' 행을 자동 기록으로 되돌릴까요?`,
    description: '주간업무 문서에서 직접 고친 이 행의 내용이 자동 기록 내용으로 바뀝니다. 고친 내용은 되살릴 수 없습니다.',
  };
}

/** 삭제 확인 문구 — 설정 목록과 위젯이 같은 안내를 쓴다 */
export function autologDeleteConfirm(item: AutologItemView): { title: string; description: string } {
  return {
    title: `'${item.title}' 항목을 삭제할까요?`,
    description: '이번 주 주간업무 문서에서도 이 행이 빠집니다(결재 중이면 결재가 끝난 뒤 반영).',
  };
}
