import { uuid } from '@/lib/attendance/date';
import { MESSAGE_MAX_LENGTH } from './message-list';

/** DB 가 돌려주는 timestamptz 문자열 — 마이크로초까지 그대로 비교해야 같은 시각 메시지를 빠뜨리지 않는다 */
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

export type BeforeCursor = { createdAt: string; id: string | null };

/**
 * 이전 페이지 기준점 — '이 메시지(created_at, id)보다 앞'.
 * 값은 PostgREST 필터 문자열에 들어가므로 형식을 엄격히 확인한다(없으면 null, 틀리면 'invalid').
 */
export function parseBeforeCursor(before: string | null, beforeId: string | null): BeforeCursor | null | 'invalid' {
  if (!before) return beforeId ? 'invalid' : null;
  if (!TIMESTAMP_RE.test(before) || !Number.isFinite(Date.parse(before.replace(' ', 'T')))) return 'invalid';
  if (beforeId !== null && !uuid(beforeId)) return 'invalid';
  return { createdAt: before, id: beforeId };
}

/** PostgREST or() 필터 — created_at 이 더 이르거나, 같으면 id 가 더 작은 것 */
export function beforeCursorFilter(cursor: { createdAt: string; id: string }): string {
  return `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`;
}

/** 보낼 메시지 내용 확인 — 다듬은 내용 또는 거절 사유 */
export function validateMessageContent(content: unknown): { ok: true; content: string } | { ok: false; error: string } {
  if (typeof content !== 'string' || content.trim().length === 0) return { ok: false, error: '메시지 내용이 필요합니다.' };
  const trimmed = content.trim();
  if (trimmed.length > MESSAGE_MAX_LENGTH) {
    return { ok: false, error: `메시지는 ${MESSAGE_MAX_LENGTH.toLocaleString()}자까지 보낼 수 있습니다.` };
  }
  return { ok: true, content: trimmed };
}
