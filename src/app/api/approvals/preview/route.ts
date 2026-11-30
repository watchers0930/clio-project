import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { buildApprovalLine, type OrgMember } from '@/lib/approval/build-line';
import { uuid } from '@/lib/attendance/date';
import { canAccessDocument, getUserRoleInfo } from '@/lib/permissions';
import { linkedLeave } from '@/lib/leave/leave-approval';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';
import { approvalDepthFor } from '@/lib/approval/approval-template-rules';
import { loadApprovalDbTemplate } from '@/lib/approval/approval-template-source';
import { errorResponse } from '@/lib/http/api-error';

export const maxDuration = 20;

const NOT_FOUND = { success: false, error: '문서를 찾을 수 없습니다.' };

// GET /api/approvals/preview?documentId= — 상신 전 결재선 미리보기(저장하지 않음)
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

  const authUserId = await getAuthUserId(supabase);
  if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

  const documentId = request.nextUrl.searchParams.get('documentId') ?? '';
  if (!uuid(documentId)) return NextResponse.json({ success: false, error: '문서 id가 필요합니다.' }, { status: 400 });

  const admin = createAdminSupabaseClient();
  const { data: doc } = await admin
    .from('documents')
    .select('id, title, template_id, created_by, content, input_values')
    .eq('id', documentId)
    .maybeSingle();
  if (!doc) return NextResponse.json(NOT_FOUND, { status: 404 });

  // 볼 수 있는 문서만 — 남의 문서 id로 작성자 기준 결재선(이름·직급)을 떠보지 못하게(존재 여부도 404로 숨김)
  if (doc.created_by !== authUserId) {
    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    const canAccess = roleInfo
      ? await canAccessDocument(supabase, authUserId, roleInfo.role, roleInfo.department_id, documentId)
      : false;
    if (!canAccess) return NextResponse.json(NOT_FOUND, { status: 404 });
  }

  // 결재선은 문서 작성자 기준으로 생성된다.
  const requesterId = doc.created_by ?? authUserId;

  // 상신(approvals POST)·휴가 상신과 같은 깊이 규칙
  const resolved = resolveDocumentTemplate(doc);
  let depth: number;
  try {
    const dbTemplate = await loadApprovalDbTemplate(admin, resolved);
    depth = approvalDepthFor({
      resolved,
      dbTemplateName: dbTemplate?.name ?? null,
      dbTemplateDepth: dbTemplate?.approvalDepth ?? null,
      leaveLinked: Boolean(await linkedLeave(admin, documentId)),
    });
  } catch (error) { return errorResponse(error); }

  const { data: members } = await admin
    .from('users')
    .select('id, name, email, manager_user_id, rank_level, rank_title')
    .eq('is_active', true); // 상신(approvals POST)과 같은 결재선
  const byId = new Map<string, OrgMember>((members ?? []).map((m: OrgMember) => [m.id, m]));

  const line = buildApprovalLine(requesterId, byId, depth);
  return NextResponse.json({
    success: true,
    depth,
    line,
    complete: line.length >= 2,
  });
}
