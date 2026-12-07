import { ApiError } from '@/lib/http/api-error';
import { validateDocumentInputs, type InputValidationResult } from '@/lib/documents/input-validation';
import { inputFormKindOfTemplateId } from '@/lib/documents/resolve-input-form';
import { isContractTemplate } from '@/lib/contract-fields';
import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';

/**
 * 생성 API(POST /api/generate) 입력값 서버 검증 — 화면 검증만으로 끝내지 않는다(5대 원칙 3).
 * 형태(문자열 값 객체)·길이·키 개수·주간업무 표·견적 품목 구조는 문서 수정(PATCH)과 같은 validateDocumentInputs 로,
 * 필수값은 화면(use-documents-page canNext)과 같은 규칙 — 자동입력·AI 보강 칸 제외, 계약서 양식 제외.
 * 형식 규칙(금액·전화·선택지)은 생성 화면에 검사가 없어 보지 않는다 — 참조파일 자동입력('3,000,000원')·숨은 칸 값이
 * 화면에선 통과하고 서버에서만 막혀 고칠 수 없는 400이 됐다(12-07 리뷰). 형식은 문서 수정(PATCH)에서 지금처럼 검사.
 * 서버가 화면보다 엄격하면 정상 요청이 거부되므로 화면 규칙보다 넓히지 않는다.
 */

const MAX_KEY_LENGTH = 100;
/** 형태 단계 키 개수 상한 — 양식 로드·DB 조회 전에 터무니없는 요청을 끊는다(양식 규칙의 키 개수 검사는 아래에서 다시) */
const MAX_KEYS = 500;

/** 요청 본문의 documentInputs → 문자열 값만 가진 객체. 없으면 {}, 형태가 틀리면 400 */
export function parseGenerationInputs(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError('입력값 형식이 올바르지 않습니다.', 400);
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_KEYS) throw new ApiError('입력값 형식이 올바르지 않습니다.', 400);
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!key || key.length > MAX_KEY_LENGTH || typeof value !== 'string') {
      throw new ApiError('입력값 형식이 올바르지 않습니다.', 400);
    }
    out[key] = value;
  }
  return out;
}

export type GenerationInputsViolation = {
  error: string;
  code: 'invalid_inputs';
  missingLabels: string[];
  invalidFields: InputValidationResult['invalidFields'];
};

/** 위반이 없으면 null — 응답 형식은 PATCH(inputsViolation)와 같다 */
export function validateGenerationInputs(input: {
  templateId: string | null | undefined;
  templateName: string;
  /** 양식 필드(빌트인·DB 사용자 양식 번들). 없으면(양식 파일·직접 작성) 길이·키 개수만 */
  fields: TemplateFieldDefinition[] | undefined;
  values: Record<string, string>;
}): GenerationInputsViolation | null {
  const skipRequired = isContractTemplate(input.templateName);
  const fields = (input.fields ?? []).map((field) => ({
    ...field,
    required: Boolean(field.required) && !skipRequired && !field.autoFill && !field.aiAssist,
    // 형식 규칙 끔(위 주석) — format·options 가 없으면 validateDocumentInputs 가 금액·전화·선택지를 보지 않는다
    format: undefined,
    options: undefined,
  }));
  const result = validateDocumentInputs({ kind: inputFormKindOfTemplateId(input.templateId), fields }, input.values);
  if (result.valid) return null;
  return {
    error: result.missingLabels.length
      ? `필수 입력값을 완성해야 합니다: ${result.missingLabels.join(', ')}`
      : `입력값 형식을 확인해 주세요: ${result.invalidFields.map((f) => f.label).join(', ')}`,
    code: 'invalid_inputs',
    missingLabels: result.missingLabels,
    invalidFields: result.invalidFields,
  };
}
