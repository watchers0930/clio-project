import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, databaseError } from '@/lib/http/api-error';

const SUBMIT_REJECTIONS: Record<string, { message: string; status: number }> = {
  '23001:workflow_locked': { message: '이미 결재가 진행 중이거나 승인된 문서입니다.', status: 409 },
  '23001:leave_linkage_required': { message: '휴가 신청 연결 후 상신해 주세요.', status: 409 },
  '42501:not_owner': { message: '본인이 작성한 문서만 상신할 수 있습니다.', status: 403 },
  '42501:actor_inactive': { message: '활성 사용자만 요청할 수 있습니다.', status: 403 },
  'P0002:document_not_found': { message: '문서를 찾을 수 없습니다.', status: 404 },
  '22023:invalid_approval_line': { message: '결재선을 확인해 주세요.', status: 400 },
  '22023:invalid_argument': { message: '입력값을 확인해 주세요.', status: 400 },
};

/** The DB locks the document and commits request, steps and status together.
 * Transport failures never trigger destructive compensation. */
export async function submitDocumentApproval(
  admin: SupabaseClient, documentId: string, actorId: string,
  line: { step_order: number; approver_id: string; rank_title: string | null }[],
  signaturePath: string | null,
): Promise<string> {
  const { data, error } = await admin.rpc('submit_document_approval', {
    p_document: documentId, p_actor: actorId, p_line: line, p_signature: signaturePath,
  });
  if (error) {
    // DB 함수가 거부 사유를 DETAIL 로 준다 — 공용 databaseError 로 넘기면 "연결된 자료가 있어 변경할 수 없습니다"로 뭉개진다
    const reason = SUBMIT_REJECTIONS[`${error.code}:${error.details ?? ''}`];
    if (reason) throw new ApiError(reason.message, reason.status);
    if (['23503', '23505', '40001', '40P01', '55P03'].includes(error.code))
      throw new ApiError('문서가 삭제되었거나 다른 상신과 충돌했습니다. 문서 상태를 확인해 주세요.', 409);
    databaseError(error);
  }
  if (typeof data !== 'string') throw new ApiError('상신 결과를 확인할 수 없습니다. 문서 상태를 확인해 주세요.', 503);
  return data;
}
