import type { AutologItem, ItemResult, SyncResult } from '@/types/autolog';

// 작업 처리 결과의 한국어 요약(설계 §21 R6·R11) — MCP 도구 응답과 설정·대시보드 토스트가 같은 문구를 쓴다. 순수 함수.
const ACTION: Record<ItemResult['status'], string> = {
  created: '새로 올렸습니다',
  updated: '내용을 갱신했습니다',
  unchanged: '바뀐 내용이 없어 그대로 둡니다',
  deleted: '삭제를 요청했습니다',
  restored: '자동 기록으로 되돌렸습니다',
};

const SYNC: Record<string, string> = {
  applied: '주간업무 문서에 반영했습니다',
  unchanged: '주간업무 문서는 이미 최신입니다',
  locked: '결재 중인 문서라 반영을 기다립니다(반려되면 자동 반영)',
  approved: '승인된 문서라 더 반영하지 않습니다',
  new_version: '사용자가 만든 새 버전이 있어 대기합니다 — 클리오 설정에서 반영 대상을 골라 주세요',
  manual_report: '이번 주 직접 쓴 주간업무가 있어 대기합니다 — 클리오 설정에서 반영 대상을 골라 주세요',
  dismissed: '사용자가 지운 이번 주 자동 문서라 다시 만들지 않습니다',
  conflict: '문서가 동시에 수정되어 반영을 미뤘습니다(다음 정리 때 다시 시도)',
  missing: '반영 대상 문서를 찾지 못했습니다',
  empty: '이번 주 항목이 없습니다',
  forbidden: '자동기록이 꺼져 있거나 반영할 수 없는 문서라 반영하지 않았습니다',
};

// 반영이 끝났거나 할 일이 없는 상태 — 그 밖(대기·마감·충돌 등)은 정보로 안내한다(R22)
const SETTLED = new Set(['applied', 'unchanged', 'empty']);

const ITEM_STATE: Partial<Record<AutologItem['sync_status'], string>> = {
  user_edited: '문서에서 직접 고친 행이라 덮어쓰지 않았습니다(설정에서 되돌릴 수 있음)',
  missing_in_doc: '문서에서 빠진 행입니다(설정에서 다시 넣을 수 있음)',
  pending: '반영 대기 중입니다',
  dismissed: '마감된 항목입니다',
};

function itemLine(i: AutologItem) {
  const state = i.sync_status === 'applied' ? '반영됨' : ITEM_STATE[i.sync_status] ?? i.sync_status;
  return `- ${i.work_date} [${i.task_key}]${i.project ? ` <${i.project}>` : ''} ${i.title}${i.progress ? ` (${i.progress})` : ''} — ${state}`;
}

export function summarizeItemResult(result: ItemResult): string {
  const parts: string[] = [];
  const title = result.item ? `'${result.item.title}'` : '작업';
  parts.push(`${title}: ${ACTION[result.status]}.`);
  if (result.sync) parts.push(syncLine(result.sync));
  const extra = result.item ? ITEM_STATE[result.item.sync_status] : undefined;
  if (extra && result.item?.sync_status !== 'pending') parts.push(`${extra}.`);
  return parts.join(' ');
}

export function syncLine(sync: SyncResult) {
  return `${SYNC[sync.state] ?? `반영 상태: ${sync.state}`}.`;
}

/** 화면 안내용 — 서버 응답(ItemResult 또는 SyncResult)을 문구와 색으로. 모르는 모양이면 문구 없음 */
export function describeResult(data: unknown): { message: string | null; tone: 'success' | 'info' } {
  if (!data || typeof data !== 'object') return { message: null, tone: 'success' };
  if ('status' in data) {
    const r = data as ItemResult;
    const unsettled = (r.sync && !SETTLED.has(r.sync.state))
      || (r.item && ['user_edited', 'missing_in_doc', 'pending', 'dismissed'].includes(r.item.sync_status) && r.status !== 'deleted');
    return { message: summarizeItemResult(r), tone: unsettled ? 'info' : 'success' };
  }
  if ('state' in data) {
    const s = data as SyncResult;
    return { message: syncLine(s), tone: SETTLED.has(s.state) ? 'success' : 'info' };
  }
  return { message: null, tone: 'success' };
}

export function summarizeList(items: AutologItem[]): string {
  if (!items.length) return '해당 기간에 올린 작업이 없습니다.';
  const shown = items.slice(0, 40).map(itemLine);
  const more = items.length > 40 ? `\n…외 ${items.length - 40}개` : '';
  return `올린 작업 ${items.length}개(같은 작업이면 아래 task_key 로 갱신하세요):\n${shown.join('\n')}${more}`;
}
