// 주간업무 자동기록 화면 ↔ API 응답 계약 — 서버 응답은 { success, data } + snake_case(설계 §9·§21 R10).
// 화면·hook 은 여기서 바꾼 camelCase 타입(types/autolog.ts 의 *View)만 쓴다. 순수 함수(서버 전용 의존성 없음).
import type {
  ApiTokenView, AutologItemView, AutologSettingsView, AutologWeekView, PendingReason, SyncStatus,
} from '@/types/autolog';

export const AUTOLOG_LIMITS = { title: 60, content: 300, progress: 20, tokenName: 50, activeTokens: 5 } as const;
export const TOKEN_EXPIRY_OPTIONS = [30, 90, 365] as const;

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function toItem(raw: Raw): AutologItemView {
  return {
    id: str(raw.id), workDate: str(raw.work_date), taskKey: str(raw.task_key), title: str(raw.title),
    content: str(raw.content), progress: str(raw.progress), project: str(raw.project),
    source: raw.source === 'dashboard' ? 'dashboard' : 'mcp', client: str(raw.client),
    syncStatus: (str(raw.sync_status) || 'pending') as SyncStatus,
    pendingReason: (strOrNull(raw.pending_reason) as PendingReason),
    updatedAt: str(raw.updated_at),
  };
}

function toWeek(raw: Raw): AutologWeekView {
  const candidates = Array.isArray(raw.candidates) ? raw.candidates.filter(isRaw) : [];
  return {
    weekStart: str(raw.week_start), documentId: strOrNull(raw.document_id), documentTitle: strOrNull(raw.document_title),
    candidates: candidates.map((c) => ({ id: str(c.id), title: str(c.title), createdAt: str(c.created_at) })),
  };
}

/** GET /api/autolog/items → data = { items, weeks } */
export function parseItemsPayload(data: unknown): { items: AutologItemView[]; weeks: AutologWeekView[] } {
  if (!isRaw(data)) return { items: [], weeks: [] };
  const items = Array.isArray(data.items) ? data.items.filter(isRaw).map(toItem).filter((i) => i.id) : [];
  const weeks = Array.isArray(data.weeks) ? data.weeks.filter(isRaw).map(toWeek).filter((w) => w.weekStart) : [];
  return { items, weeks };
}

/** GET·PUT /api/autolog/settings → data = { enabled, reminder, configured? } */
export function parseSettings(data: unknown): AutologSettingsView | null {
  if (!isRaw(data) || typeof data.enabled !== 'boolean') return null;
  return { enabled: data.configured === false ? null : data.enabled, reminder: data.reminder !== false };
}

export function parseToken(raw: Raw, now = Date.now()): ApiTokenView {
  const expiresAt = str(raw.expires_at);
  return {
    id: str(raw.id), name: str(raw.name), tokenPrefix: str(raw.token_prefix), createdAt: str(raw.created_at),
    expiresAt, lastUsedAt: strOrNull(raw.last_used_at), expired: !!expiresAt && Date.parse(expiresAt) < now,
  };
}

/** GET /api/settings/api-tokens → data = 토큰 배열 */
export function parseTokenList(data: unknown): ApiTokenView[] {
  return Array.isArray(data) ? data.filter(isRaw).map((t) => parseToken(t)).filter((t) => t.id) : [];
}

/** POST /api/settings/api-tokens 응답에서 평문 토큰(이 응답에서만 존재) */
export function extractPlainToken(data: unknown): string | null {
  return isRaw(data) && typeof data.token === 'string' && data.token.startsWith('clio_pat_') ? data.token : null;
}
