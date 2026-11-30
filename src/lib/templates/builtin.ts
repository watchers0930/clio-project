import { createWorklogTemplateBundle, WORKLOG_TEMPLATE_NAME, isWorklogTemplateName } from '@/lib/templates/worklog';
import {
  BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID,
  BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID,
  BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID,
  BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID,
  BUILTIN_WORKLOG_TEMPLATE_ID,
  BUILTIN_WEEKLY_REPORT_TEMPLATE_ID,
  BUILTIN_SHARE_TRANSFER_TEMPLATE_ID,
} from '@/lib/templates/builtin-registry';
import type { DbTemplate } from '@/lib/supabase/types';
import { parseTemplateBundle, type TemplateBundle } from '@/lib/templates/template-schema';
import {
  createEmploymentCertificateTemplateBundle,
  EMPLOYMENT_CERTIFICATE_TEMPLATE_NAME,
  isEmploymentCertificateTemplateName,
} from '@/lib/templates/employment-certificate';
import {
  createLeaveApplicationTemplateBundle,
  LEAVE_APPLICATION_TEMPLATE_NAME,
  isLeaveApplicationTemplateName,
} from '@/lib/templates/leave-application';
import {
  createApprovalRequestTemplateBundle,
  APPROVAL_REQUEST_TEMPLATE_NAME,
  isApprovalRequestTemplateName,
} from '@/lib/templates/approval-request';
import {
  createStandardLaborContractTemplateBundle,
  STANDARD_LABOR_CONTRACT_TEMPLATE_NAME,
  isStandardLaborContractTemplateName,
} from '@/lib/templates/standard-labor-contract';
import {
  createShareTransferTemplateBundle,
  SHARE_TRANSFER_TEMPLATE_NAME,
  isShareTransferTemplateName,
  SHARE_TRANSFER_TEMPLATE_DESCRIPTION,
} from '@/lib/templates/share-transfer';
import {
  createWeeklyReportTemplateBundle,
  WEEKLY_REPORT_TEMPLATE_NAME,
  isWeeklyReportTemplateName,
} from '@/lib/templates/weekly-report';

/**
 * 빌트인(코드 내장) 템플릿 — DB `templates` 테이블에 없고 코드에서 생성한다.
 * 생성(generate/route-helpers)과 다운로드(documents/[id]/download)가 동일한 번들을 써야
 * PDF가 템플릿 양식(표·조항·결재란)으로 렌더된다. 단일 소스로 두어 경로 간 불일치를 막는다.
 * id·정식 이름 표는 builtin-registry.ts 가 단일 출처(여기서는 재수출).
 */
export {
  BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID,
  BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID,
  BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID,
  BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID,
  BUILTIN_WORKLOG_TEMPLATE_ID,
  BUILTIN_WEEKLY_REPORT_TEMPLATE_ID,
  BUILTIN_SHARE_TRANSFER_TEMPLATE_ID,
};

type BuiltinTemplateRecord = Pick<
  DbTemplate,
  'name' | 'content' | 'description' | 'placeholders' | 'template_file_id'
>;

/** 빌트인 템플릿 ID면 tmpl 레코드(content=번들 JSON) 반환, 아니면 null. */
export function resolveBuiltinTemplate(
  templateId: string | undefined | null,
): BuiltinTemplateRecord | null {
  switch (templateId) {
    case BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID:
      return {
        name: EMPLOYMENT_CERTIFICATE_TEMPLATE_NAME,
        content: JSON.stringify(createEmploymentCertificateTemplateBundle()),
        description: '직원 재직 사실 증명서 발급용 템플릿',
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID:
      return {
        name: LEAVE_APPLICATION_TEMPLATE_NAME,
        content: JSON.stringify(createLeaveApplicationTemplateBundle()),
        description: '휴가 신청서 (남은 휴가일수 자동계산)',
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID:
      return {
        name: APPROVAL_REQUEST_TEMPLATE_NAME,
        content: JSON.stringify(createApprovalRequestTemplateBundle()),
        description: '기안-검토-승인 결재란 품의서 (기안자 전자서명)',
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID:
      return {
        name: STANDARD_LABOR_CONTRACT_TEMPLATE_NAME,
        content: JSON.stringify(createStandardLaborContractTemplateBundle()),
        description: '고용노동부 표준근로계약서(기간의 정함이 없는 경우)',
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_SHARE_TRANSFER_TEMPLATE_ID:
      return {
        name: SHARE_TRANSFER_TEMPLATE_NAME,
        content: JSON.stringify(createShareTransferTemplateBundle()),
        description: SHARE_TRANSFER_TEMPLATE_DESCRIPTION,
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_WEEKLY_REPORT_TEMPLATE_ID:
      return {
        name: WEEKLY_REPORT_TEMPLATE_NAME,
        content: JSON.stringify(createWeeklyReportTemplateBundle()),
        description: '담당-팀장-대표 결재란 주간업무 보고 (작성자 전자서명)',
        placeholders: [],
        template_file_id: null,
      };
    case BUILTIN_WORKLOG_TEMPLATE_ID:
      return {
        name: WORKLOG_TEMPLATE_NAME,
        content: JSON.stringify(createWorklogTemplateBundle()),
        description: '일일 업무보고서',
        placeholders: [],
        template_file_id: null,
      };
    default:
      return null;
  }
}

/** 빌트인 템플릿 ID면 파싱된 번들+이름 반환(다운로드/PDF 렌더 경로용), 아니면 null. */
export function resolveBuiltinTemplateBundle(
  templateId: string | undefined | null,
): { name: string; bundle: TemplateBundle } | null {
  const rec = resolveBuiltinTemplate(templateId);
  if (!rec) return null;
  const bundle = parseTemplateBundle(rec.content, {
    name: rec.name,
    description: rec.description,
    placeholders: rec.placeholders,
  });
  return bundle ? { name: rec.name, bundle } : null;
}

/**
 * 이름으로 빌트인 번들 조회(테스트·미리보기 샘플용 번들 조회기).
 * ⚠️ 문서가 어떤 양식인지 판정하는 데 쓰지 않는다 — 판정은 resolveDocumentTemplate(resolve-document-template.ts) 하나만.
 *    이 함수는 부분 일치('근로계약서 초안'도 근로계약서)라 판정에 쓰면 직접 작성 문서가 양식으로 오판된다.
 */
export function resolveBuiltinTemplateBundleByName(
  name: string | undefined | null,
): { name: string; bundle: TemplateBundle } | null {
  if (!name) return null;
  let id: string | null = null;
  if (isStandardLaborContractTemplateName(name)) id = BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID;
  else if (isEmploymentCertificateTemplateName(name)) id = BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID;
  else if (isLeaveApplicationTemplateName(name)) id = BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID;
  else if (isApprovalRequestTemplateName(name)) id = BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID;
  else if (isWeeklyReportTemplateName(name)) id = BUILTIN_WEEKLY_REPORT_TEMPLATE_ID;
  else if (isWorklogTemplateName(name)) id = BUILTIN_WORKLOG_TEMPLATE_ID;
  else if (isShareTransferTemplateName(name)) id = BUILTIN_SHARE_TRANSFER_TEMPLATE_ID;
  return id ? resolveBuiltinTemplateBundle(id) : null;
}
