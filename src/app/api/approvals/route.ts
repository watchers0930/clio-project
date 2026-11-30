import { submitDocumentApproval } from '@/lib/approval/submit-guard';
import { isWorkflowLockedStatus } from '@/lib/documents/document-status';
import { uuid } from '@/lib/attendance/date';
import { linkedLeave, submitLeaveApproval } from '@/lib/leave/leave-approval';
import { errorResponse } from '@/lib/http/api-error';
import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createNotifications } from '@/lib/notifications/create-notification';
import { buildApprovalLine, type OrgMember } from '@/lib/approval/build-line';
import { checkRowStoragePath } from '@/lib/storage/files-bucket';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';
import { approvalDepthFor, requiresLeaveLinkage } from '@/lib/approval/approval-template-rules';
import { loadApprovalDbTemplate, type ApprovalDbTemplate } from '@/lib/approval/approval-template-source';

export const maxDuration = 30;

// POST /api/approvals — 문서 상신(결재 올리기)
// body { documentId } — 본인이 작성한 문서만 상신 가능
export async function POST(request: NextRequest) {
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  const supabase = mutation.supabase;
  if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

  const authUserId = mutation.userId;
  if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

  let documentId = '';
  try { const b = await request.json(); documentId = typeof b?.documentId === 'string' ? b.documentId : ''; } catch { /* */ }
  if (!uuid(documentId)) return NextResponse.json({ success: false, error: '문서 id가 필요합니다.' }, { status: 400 });

  const admin = mutation.admin;

  // 문서 조회 + 본인 문서 검증
  const { data: doc } = await admin
    .from('documents')
    .select('id, title, template_id, created_by, content, input_values, status')
    .eq('id', documentId)
    .maybeSingle();
  if (!doc) return NextResponse.json({ success: false, error: '문서를 찾을 수 없습니다.' }, { status: 404 });
  if (doc.created_by !== authUserId) {
    return NextResponse.json({ success: false, error: '본인이 작성한 문서만 상신할 수 있습니다.' }, { status: 403 });
  }
  // 결재 중·승인 문서 재상신 차단(승인 상태를 in_approval로 덮어써 승인 증적이 사라지는 것 방지)
  if (isWorkflowLockedStatus(doc.status as string)) {
    return NextResponse.json({ success: false, error: '이미 결재 중이거나 승인된 문서입니다.' }, { status: 409 });
  }

  try {
    if (await linkedLeave(admin,documentId)) {
      const {requestId,line}=await submitLeaveApproval(admin,authUserId,documentId);
      return NextResponse.json({success:true,requestId,line});
    }
  } catch(error) { return errorResponse(error); }

  // 양식 판정은 단일 함수(저장 양식명 우선) — 제목만 '휴가원'인 직접 작성 문서는 휴가 연결을 요구하지 않는다
  const resolved = resolveDocumentTemplate(doc);
  let dbTemplate: ApprovalDbTemplate | null;
  try { dbTemplate = await loadApprovalDbTemplate(admin, resolved); }
  catch (error) { return errorResponse(error); }
  if (requiresLeaveLinkage(resolved, dbTemplate?.name ?? null)) return NextResponse.json({success:false,error:'휴가 신청 연결 후 상신해 주세요.'},{status:409});

  // 진행 중 결재 중복 방지
  const { data: existing } = await admin
    .from('approval_requests')
    .select('id, status')
    .eq('document_id', documentId)
    .eq('status', 'pending')
    .maybeSingle();
  if (existing) return NextResponse.json({ success: false, error: '이미 결재가 진행 중입니다.' }, { status: 409 });

  // 결재 깊이 — 미리보기·휴가 상신과 같은 규칙(approvalDepthFor)
  const depth = approvalDepthFor({
    resolved, dbTemplateName: dbTemplate?.name ?? null, dbTemplateDepth: dbTemplate?.approvalDepth ?? null, leaveLinked: false,
  });

  // 조직도 + 신청자 서명
  const { data: members } = await admin
    .from('users')
    .select('id, name, email, manager_user_id, rank_level, rank_title, signature_path')
    .eq('is_active', true); // 비활성(퇴사)자는 결재선 제외 — 휴가 결재(leave-approval)와 동일
  const byId = new Map<string, OrgMember>((members ?? []).map((m: OrgMember) => [m.id, m]));
  const requesterSigPath = (members ?? []).find((m: { id: string; signature_path?: string | null }) => m.id === authUserId)?.signature_path;
  // 결재 단계에는 신청자 본인 서명 폴더 경로만 복사한다(위조된 users.signature_path 로 남의 서명 주입 차단)
  const requesterSig = checkRowStoragePath(requesterSigPath, 'signature', 'approvals', authUserId, { userId: authUserId }) ? requesterSigPath : null;

  const line = buildApprovalLine(authUserId, byId, depth);
  if (line.length < 2) {
    return NextResponse.json(
      { success: false, error: '결재선을 만들 수 없습니다. 조직도에서 직속 상위자를 설정해 주세요.', code: 'no_approver' },
      { status: 400 },
    );
  }

  let requestId: string;
  try { requestId = await submitDocumentApproval(admin, documentId, authUserId, line, requesterSig ?? null); }
  catch (error) { return errorResponse(error); }

  // 문서 상태 표시(선택) + 첫 결재자 알림

  const firstApprover = line.find((s) => s.step_order === 2);
  if (firstApprover) {
    try { await createNotifications(admin, {
      recipientIds: [firstApprover.approver_id],
      actorId: authUserId,
      type: 'approval_requested',
      title: '결재 요청',
      body: `${doc.title} 문서의 결재를 요청했습니다.`,
      link: `/documents/${documentId}`,
    }); } catch (error) { console.error('[approvals/notification]', error); }
  }

  return NextResponse.json({ success: true, requestId, line });
}
