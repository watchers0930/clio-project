// 문서 수정 번호(082 edit_version) — 다른 곳에서 먼저 저장한 내용을 덮어쓰지 않게(저장 충돌 확인).
// 사람이 내용(본문·제목)을 저장할 때만 +1. 상태만 바꾸는 저장·결재·주간업무 자동기록은 올리지 않는다.

export const EDIT_CONFLICT_CODE = 'EDIT_CONFLICT';
export const EDIT_CONFLICT_MESSAGE = '다른 곳에서 이 문서를 먼저 저장했습니다. 지금 고친 내용을 복사해 둔 뒤 문서를 다시 열어 주세요.';

/** 내용 저장인가 — 이때만 수정 번호를 확인하고 올린다 */
export function isContentEdit(updates: { content?: string; title?: string }): boolean {
  return updates.content !== undefined || updates.title !== undefined;
}

/**
 * 저장 기준 번호. 화면이 보낸 번호가 있으면 그 번호여야 한다(다르면 충돌).
 * 안 보내면(옛 화면·다른 호출부) 서버가 읽은 현재 번호 — 확인은 못 하지만 번호는 올라가 다른 화면의 덮어쓰기를 막는다.
 */
export function resolveEditBase(current: number, sent: number | undefined): { ok: true; base: number } | { ok: false } {
  if (sent !== undefined && sent !== current) return { ok: false };
  return { ok: true, base: current };
}

/** 요청 값 검증 — 0 이상 정수(DB integer 범위) */
export function isEditVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
}

/** API 행의 수정 번호(칼럼이 비면 0) */
export function editVersionOf(row: { edit_version?: unknown } | null | undefined): number {
  const value = row?.edit_version;
  return isEditVersion(value) ? value : 0;
}
