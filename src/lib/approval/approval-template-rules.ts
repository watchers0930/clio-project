import type { ResolvedDocumentTemplate } from '@/lib/templates/resolve-document-template';
import type { BuiltinTemplateKey } from '@/lib/templates/builtin-registry';

/**
 * 결재 규칙(설계 §2.5) — 상신(approvals POST)·결재선 미리보기·휴가 상신이 같은 함수를 쓴다(단계 수 불일치 방지).
 * 순수 함수: DB 조회는 라우트가 하고 값만 넘긴다. 제목으로는 판정하지 않는다(판정은 resolveDocumentTemplate).
 */

/** 결재 깊이 미설정 문서의 기본값(담당 + 직속 상위 1명) */
export const DEFAULT_APPROVAL_DEPTH = 2;

/** 결재란 3칸 양식(품의서 기안/검토/승인, 휴가원·주간업무 담당/팀장/대표) */
const THREE_STEP_BUILTINS: readonly BuiltinTemplateKey[] = ['approval-request', 'leave-application', 'weekly-report'];
const LEAVE_DEPTH = 3;
const MEETING_MINUTES_TEMPLATE_NAME = '회의록';

/** 휴가 신청 연결 없이는 상신할 수 없는 문서 — 빌트인 휴가원, 또는 이름에 '휴가원'이 든 DB 템플릿(066 DB 규칙과 같음) */
export function requiresLeaveLinkage(resolved: ResolvedDocumentTemplate, dbTemplateName: string | null): boolean {
  if (resolved.kind === 'builtin') return resolved.key === 'leave-application';
  if (resolved.kind === 'custom') return /휴가원/.test(dbTemplateName ?? '');
  return false;
}

function configuredDepth(depth: number | null): number | null {
  return typeof depth === 'number' && Number.isInteger(depth) && depth >= 1 ? depth : null;
}

export function approvalDepthFor(input: {
  resolved: ResolvedDocumentTemplate;
  /** templates.name (template_id 있을 때만) */
  dbTemplateName: string | null;
  /** templates.approval_depth */
  dbTemplateDepth: number | null;
  leaveLinked: boolean;
}): number {
  const { resolved } = input;
  const configured = configuredDepth(input.dbTemplateDepth);
  // ① 휴가 연결 문서 — 템플릿 설정값, 없으면 3(현행 leave-approval 과 같은 값)
  if (input.leaveLinked) return configured ?? LEAVE_DEPTH;
  // ② 빌트인 결재란 3칸 양식
  if (resolved.kind === 'builtin') return THREE_STEP_BUILTINS.includes(resolved.key) ? 3 : DEFAULT_APPROVAL_DEPTH;
  // ③ 커스텀 — 설정값 우선, 미설정 회의록은 3
  if (resolved.kind === 'custom') {
    if (configured) return configured;
    return input.dbTemplateName?.trim() === MEETING_MINUTES_TEMPLATE_NAME ? 3 : DEFAULT_APPROVAL_DEPTH;
  }
  // ④ 그 밖(직접 작성 문서 등)
  return DEFAULT_APPROVAL_DEPTH;
}
