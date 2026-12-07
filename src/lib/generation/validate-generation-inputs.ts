import { ApiError } from '@/lib/http/api-error';
import { uuid } from '@/lib/attendance/date';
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

/** 지시사항·문서 구조(긴 글) / AI 보강 지시 / 글꼴 이름 상한 — 입력값 긴 글 상한(50,000)과 같은 기준 */
const MAX_TEXT = 50_000;
const MAX_PROMPT = 5_000;
const MAX_FONT = 50;
const MAX_CONTRACT_KEYS = 200;
const MAX_CONTRACT_VALUE = 10_000;
const BUILTIN_ID = /^__builtin_[a-z0-9_]+__$/;

const bad = (label: string) => new ApiError(`${label} 형식이 올바르지 않습니다.`, 400);

function optionalText(value: unknown, max: number, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > max) throw bad(label);
  return value;
}

/** 계약서 입력(contractFormData) — 문자열 값 객체만. 계약서 직접 치환·저장(instructions 에 JSON)으로 간다 */
function parseContractFormData(raw: unknown): Record<string, string> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('계약서 입력값');
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_CONTRACT_KEYS) throw bad('계약서 입력값');
  for (const [key, value] of entries) {
    if (!key || key.length > MAX_KEY_LENGTH || typeof value !== 'string' || value.length > MAX_CONTRACT_VALUE) throw bad('계약서 입력값');
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

/**
 * 생성 요청 본문 전체의 형태 검사 — 입력값(documentInputs) 외 필드도 서버에서 검증한다(12-07 리뷰 L2).
 * 문서 연결(parentId·originDocumentId·originContext)은 resolveDocumentLinks 가, 출력 형식은 VALID_FORMATS 가 따로 검사하므로 그대로 넘긴다.
 */
export function parseGenerationBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('요청');
  const b = body as Record<string, unknown>;
  const templateId = optionalText(b.templateId, 100, '양식');
  if (templateId && !uuid(templateId) && !BUILTIN_ID.test(templateId)) throw bad('양식');
  const sourceFileIds = b.sourceFileIds;
  if (sourceFileIds !== undefined && (!Array.isArray(sourceFileIds) || sourceFileIds.some((id) => typeof id !== 'string' || !uuid(id)))) {
    throw new ApiError('참조 파일 ID는 UUID 배열이어야 합니다.', 400);
  }
  const referenceDocId = b.referenceDocId === undefined || b.referenceDocId === null ? undefined : b.referenceDocId;
  if (referenceDocId !== undefined && !uuid(referenceDocId)) throw bad('참조 문서');
  if (b.aiAssist !== undefined && typeof b.aiAssist !== 'boolean') throw bad('AI 보강');
  return {
    templateId,
    sourceFileIds: sourceFileIds as string[] | undefined,
    instructions: optionalText(b.instructions, MAX_TEXT, '추가 지시사항'),
    customStructure: optionalText(b.customStructure, MAX_TEXT, '문서 구조'),
    aiAssistPrompt: optionalText(b.aiAssistPrompt, MAX_PROMPT, 'AI 보강 지시'),
    font: optionalText(b.font, MAX_FONT, '글꼴'),
    outputFormat: b.outputFormat ?? 'docx',
    aiAssist: b.aiAssist === true,
    contractFormData: parseContractFormData(b.contractFormData),
    referenceDocId: referenceDocId as string | undefined,
    documentInputs: parseGenerationInputs(b.documentInputs),
    parentId: b.parentId,
    originDocumentId: b.originDocumentId,
    originContext: b.originContext,
  };
}

