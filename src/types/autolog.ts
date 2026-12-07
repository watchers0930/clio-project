export type SyncStatus = 'pending' | 'applied' | 'user_edited' | 'missing_in_doc' | 'deleting' | 'dismissed';
export type PendingReason = 'locked' | 'new_version' | 'manual_report' | 'conflict' | 'week_dismissed' | 'error' | null;
export interface AutologItem {
  id: string; user_id: string; work_date: string; task_key: string;
  title: string; content: string; progress: string; source: 'mcp' | 'dashboard'; client: string;
  /** 프로젝트명(086, 12-07) — 비면 문서에서 '기타'로 묶임 */
  project?: string;
  sync_status: SyncStatus; pending_reason: PendingReason; notified_at: string | null;
  created_at: string; updated_at: string;
}
export interface AutologSettings { enabled: boolean; reminder: boolean; }
export interface AutologWeek {
  user_id: string; week_start: string; document_id: string | null; automatic_document_id: string | null; document_created_at: string | null;
  period_written: string | null; report_date_written: string | null; rows_hash: string | null;
  embedded_at: string | null;
}
export interface ItemInput { date: string; task_key: string; title: string; content: string; progress: string; project: string; }
export interface SyncResult { state: string; document_id: string | null; }
export interface ItemResult { status: 'created' | 'updated' | 'unchanged' | 'deleted' | 'restored'; item: AutologItem | null; sync: SyncResult | null; }

// ── 화면용(camelCase) — 서버 응답(snake_case)을 lib/autolog/client-contract.ts 가 이 모양으로 바꾼다(설계 §21 R10) ──
export interface AutologItemView {
  id: string; workDate: string; taskKey: string; title: string; content: string; progress: string; project: string;
  source: AutologItem['source']; client: string; syncStatus: SyncStatus; pendingReason: PendingReason; updatedAt: string;
}
export interface AutologCandidateView { id: string; title: string; createdAt: string; }
export interface AutologWeekView { weekStart: string; documentId: string | null; documentTitle: string | null; candidates: AutologCandidateView[]; }
/** enabled=null → 아직 한 번도 안 씀(첫 항목 저장 시 서버가 켬) */
export interface AutologSettingsView { enabled: boolean | null; reminder: boolean; }
export interface ApiTokenView {
  id: string; name: string; tokenPrefix: string; createdAt: string; expiresAt: string; lastUsedAt: string | null;
  /** 불러온 시점 기준 만료 여부(렌더 중 현재 시각을 읽지 않도록 여기서 계산) */
  expired: boolean;
}

/** 화면에서 항목 올리기 입력 */
export interface AutologItemInput { date: string; title: string; content?: string; progress?: string; taskKey?: string }
/** 화면 작업 결과 — 실패면 error(+서버 code), 성공이면 서버 결과 상태로 만든 message 와 안내 색(tone) (설계 §21 R11, §21.1 R22) */
export interface AutologActionResult { error: string | null; code: string | null; message: string | null; tone: 'success' | 'info' }
