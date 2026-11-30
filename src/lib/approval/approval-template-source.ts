import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResolvedDocumentTemplate } from '@/lib/templates/resolve-document-template';
import { databaseError } from '@/lib/http/api-error';

export type ApprovalDbTemplate = { name: string | null; approvalDepth: number | null };

/**
 * 결재 규칙(approval-template-rules)에 넘길 DB 템플릿 값 — 커스텀 템플릿 문서만 조회한다(필요한 두 컬럼만).
 * 상신·결재선 미리보기·휴가 상신이 같은 조회를 쓴다. 조회 오류는 ApiError(databaseError)로 던진다 — 호출부는 errorResponse.
 */
export async function loadApprovalDbTemplate(
  admin: SupabaseClient,
  resolved: ResolvedDocumentTemplate,
): Promise<ApprovalDbTemplate | null> {
  if (resolved.kind !== 'custom') return null;
  const { data, error } = await admin
    .from('templates')
    .select('name, approval_depth')
    .eq('id', resolved.templateId)
    .maybeSingle();
  databaseError(error);
  if (!data) return null;
  const row = data as { name?: string | null; approval_depth?: number | null };
  return { name: row.name ?? null, approvalDepth: row.approval_depth ?? null };
}
