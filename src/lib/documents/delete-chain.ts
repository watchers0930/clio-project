import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '@/lib/http/api-error';
export type DeletedDocumentRow = { id: string; storage_path: string | null };
export type DeleteChainResult = { rootId: string; deletedIds: string[]; storagePaths: string[] };
export type DeleteChainDenyCode = 'invalid_argument' | 'actor_inactive' | 'not_owner' | 'workflow_locked' | 'document_not_found' | 'locked_reference' | 'leave_linked' | 'conflict' | 'linked_resource';
const reasons: Record<string, [string, string, number]> = {
  '22023:invalid_argument': ['invalid_argument', '입력값을 확인해 주세요.', 400],
  '42501:actor_inactive': ['actor_inactive', '활성 사용자만 요청할 수 있습니다.', 403],
  '42501:not_owner': ['not_owner', '삭제 권한이 없습니다.', 403],
  '42501:workflow_locked': ['workflow_locked', '결재 중이거나 승인된 문서는 관리자만 삭제할 수 있습니다.', 403],
  'P0002:document_not_found': ['document_not_found', '문서를 찾을 수 없습니다.', 404],
  '23001:locked_reference': ['locked_reference', '결재 중이거나 승인된 다른 문서가 이 문서를 참조하고 있어 삭제할 수 없습니다.', 409],
  '23001:leave_linked': ['leave_linked', '휴가 신청에 연결된 문서는 삭제할 수 없습니다.', 409],
};
export function deleteChainError(error: { code?: string; details?: string | null }) {
  const reason = reasons[`${error.code}:${error.details}`];
  if (reason) return new ApiError(reason[1], reason[2], { code: reason[0] });
  if (error.code === '23503') return new ApiError('연결된 이력이 있어 삭제할 수 없습니다. 관리자에게 문의해 주세요.', 409, { code: 'linked_resource' });
  if (['40P01', '40001', '55P03'].includes(error.code ?? ''))
    return new ApiError('다른 작업과 충돌했습니다. 잠시 후 다시 시도해 주세요.', 409, { code: 'conflict' });
  return new ApiError('일시적인 오류입니다. 잠시 후 다시 시도해 주세요.', 503, { code: 'unavailable' });
}
export async function deleteDocumentChain(admin: SupabaseClient, rootId: string, actorId: string, isAdmin: boolean): Promise<DeleteChainResult> {
  const { data, error } = await admin.rpc('delete_document_chain', { p_root: rootId, p_actor: actorId, p_actor_is_admin: isAdmin });
  if (error) throw deleteChainError(error);
  if (!Array.isArray(data) || !data.length) throw deleteChainError({ code: 'P0002', details: 'document_not_found' });
  const rows = data as DeletedDocumentRow[];
  return { rootId, deletedIds: rows.map(r => r.id), storagePaths: rows.flatMap(r => r.storage_path ? [r.storage_path] : []) };
}

