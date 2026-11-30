import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';

/**
 * 주간업무 문서 여부(빌트인 양식 문서 전용) — 판정은 resolveDocumentTemplate 하나만(저장 양식명 우선,
 * 양식명 없는 옛 문서만 제목·고유 입력값). 입력값이 하나도 없는 문서는 제목이 '주간업무'여도 직접 작성 문서다(R3).
 */
export function isWeeklyReportDocument(doc: { title: string; content: string | null; input_values?: unknown; template_id?: string | null }): boolean {
  const resolved = resolveDocumentTemplate(doc);
  return resolved.kind === 'builtin' && resolved.key === 'weekly-report';
}

/** DB 1차 후보 필터(PostgREST or) — 최종 판정은 isWeeklyReportDocument로 한다 */
// 양식명·옛 문서 고유 키는 입력값 칸 기준(본문에 주석이 남은 옛 문서는 059 트리거·채우기로 칸에 이미 있다)
export const WEEKLY_REPORT_CANDIDATE_FILTER = 'title.ilike.%주간%업무%,input_values->>__template_name.eq.주간업무,input_values->>report_period.not.is.null';
