import { EMPLOYMENT_CERTIFICATE_TEMPLATE_NAME, isEmploymentCertificateTemplateName } from '@/lib/templates/employment-certificate';
import { LEAVE_APPLICATION_TEMPLATE_NAME, isLeaveApplicationTemplateName } from '@/lib/templates/leave-application';
import { APPROVAL_REQUEST_TEMPLATE_NAME, isApprovalRequestTemplateName } from '@/lib/templates/approval-request';
import { STANDARD_LABOR_CONTRACT_TEMPLATE_NAME, isStandardLaborContractTemplateName } from '@/lib/templates/standard-labor-contract';
import { WEEKLY_REPORT_TEMPLATE_NAME, isWeeklyReportTemplateName } from '@/lib/templates/weekly-report';
import { WORKLOG_TEMPLATE_NAME, isWorklogTemplateName } from '@/lib/templates/worklog';
import { SHARE_TRANSFER_TEMPLATE_NAME, isShareTransferTemplateName } from '@/lib/templates/share-transfer';
import { QUOTE_TEMPLATE_NAME, isQuoteTemplateName } from '@/lib/templates/quote';

/**
 * 빌트인(코드 내장) 양식 8종의 식별 표 — key·id·정식 이름·레거시 제목 판정기만 둔다(번들 생성 없음).
 * 순수 모듈(서버·화면 공용). 번들이 필요하면 builtin.ts 의 resolveBuiltinTemplateBundle(id).
 * 레거시 제목 정규식은 076 SQL public.document_builtin_template_name 과 같아야 한다 — 바꿀 때 함께.
 */
export type BuiltinTemplateKey =
  | 'employment-certificate' | 'leave-application' | 'approval-request'
  | 'standard-labor-contract' | 'weekly-report' | 'worklog' | 'share-transfer' | 'quote';

export interface BuiltinTemplateDescriptor {
  key: BuiltinTemplateKey;
  id: `__builtin_${string}__`;
  name: string;
  /** 레거시 제목 폴백 전용 — 저장된 양식명이 없는 옛 문서만 쓴다 */
  matchesLegacyName: (text: string) => boolean;
}

export const BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID = '__builtin_employment_certificate__';
export const BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID = '__builtin_leave_application__';
export const BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID = '__builtin_approval_request__';
export const BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID = '__builtin_standard_labor_contract__';
export const BUILTIN_WORKLOG_TEMPLATE_ID = '__builtin_worklog__';
export const BUILTIN_WEEKLY_REPORT_TEMPLATE_ID = '__builtin_weekly_report__';
export const BUILTIN_SHARE_TRANSFER_TEMPLATE_ID = '__builtin_share_transfer__';
export const BUILTIN_QUOTE_TEMPLATE_ID = '__builtin_quote__';

export const BUILTIN_TEMPLATES: readonly BuiltinTemplateDescriptor[] = [
  { key: 'employment-certificate', id: BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID, name: EMPLOYMENT_CERTIFICATE_TEMPLATE_NAME, matchesLegacyName: isEmploymentCertificateTemplateName },
  { key: 'leave-application', id: BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID, name: LEAVE_APPLICATION_TEMPLATE_NAME, matchesLegacyName: isLeaveApplicationTemplateName },
  { key: 'approval-request', id: BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID, name: APPROVAL_REQUEST_TEMPLATE_NAME, matchesLegacyName: isApprovalRequestTemplateName },
  { key: 'standard-labor-contract', id: BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID, name: STANDARD_LABOR_CONTRACT_TEMPLATE_NAME, matchesLegacyName: isStandardLaborContractTemplateName },
  { key: 'weekly-report', id: BUILTIN_WEEKLY_REPORT_TEMPLATE_ID, name: WEEKLY_REPORT_TEMPLATE_NAME, matchesLegacyName: isWeeklyReportTemplateName },
  { key: 'worklog', id: BUILTIN_WORKLOG_TEMPLATE_ID, name: WORKLOG_TEMPLATE_NAME, matchesLegacyName: isWorklogTemplateName },
  { key: 'share-transfer', id: BUILTIN_SHARE_TRANSFER_TEMPLATE_ID, name: SHARE_TRANSFER_TEMPLATE_NAME, matchesLegacyName: isShareTransferTemplateName },
  // 견적서는 12-03 신설 — 양식명이 저장되지 않은 옛 문서가 없으므로 제목이 정확히 '견적서'일 때만(076 SQL 은 휴가원 판정에만 쓰여 목록에 넣지 않음)
  { key: 'quote', id: BUILTIN_QUOTE_TEMPLATE_ID, name: QUOTE_TEMPLATE_NAME, matchesLegacyName: isQuoteTemplateName },
];

export function builtinById(id: string | null | undefined): BuiltinTemplateDescriptor | null {
  if (!id) return null;
  return BUILTIN_TEMPLATES.find((t) => t.id === id) ?? null;
}

/** 앞뒤 ASCII 공백만 제거 — SQL(076)의 regexp_replace 와 같은 규칙(String.trim 은 유니코드 공백까지 지워 DB와 갈린다) */
export function asciiTrim(text: string): string {
  return text.replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, '');
}

/** 앞뒤 공백 제거 후 정식 이름과 정확히 같을 때만 — 부분 일치('표준근로계약서 검토')는 빌트인이 아니다 */
export function builtinByExactName(name: string | null | undefined): BuiltinTemplateDescriptor | null {
  const trimmed = name ? asciiTrim(name) : '';
  if (!trimmed) return null;
  return BUILTIN_TEMPLATES.find((t) => t.name === trimmed) ?? null;
}
