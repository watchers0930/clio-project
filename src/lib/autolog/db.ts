import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { ApiError } from '@/lib/http/api-error';
export const autologAdmin = (): SupabaseClient => createAdminSupabaseClient();
export const ITEM_COLUMNS = 'id,user_id,work_date,task_key,title,content,progress,project,source,client,sync_status,pending_reason,notified_at,created_at,updated_at';
export const WEEK_COLUMNS = 'user_id,week_start,document_id,automatic_document_id,document_created_at,period_written,report_date_written,rows_hash,embedded_at';
export function dbCheck(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.message?.includes('item_limit')) throw new ApiError('이번 주 항목이 너무 많습니다');
  // 화면이 코드로 '꺼짐'을 알아보고 켜기 카드를 보이게(R23)
  if (error.message?.includes('autolog_disabled')) throw new ApiError('설정에서 주간업무 자동기록을 켜 주세요.', 403, { code: 'autolog_disabled' });
  if (error.message?.includes('token_limit')) throw new ApiError('활성 토큰은 최대 5개까지 발급할 수 있습니다.');
  if (error.code === 'P0002') throw new ApiError('항목을 찾을 수 없습니다.', 404);
  if (error.code === '42501') throw new ApiError('요청 권한이 없습니다.', 403);
  if (error.code === '22023') throw new ApiError('입력값 또는 반영 대상 문서를 확인해 주세요.');
  // 매핑 안 된 오류는 원인 코드를 남긴다 — 일반 문구만으로는 운영에서 원인을 못 찾는다(12-01 PostgREST 300 조인 모호)
  // message 는 JSON 아닌 응답이면 본문 전체가 들어오므로 첫 줄 200자만 남긴다(codex 검토 MED)
  console.error('[autolog-db] unmapped', { code: error.code, message: error.message?.split('\n')[0].slice(0, 200) });
  throw new ApiError('자동기록 처리에 실패했습니다. 다시 시도해 주세요.', 503);
}
