import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';
import type { InputFormKind, ResolvedInputForm } from '@/lib/documents/resolve-input-form';
import { parseWorkRows } from '@/lib/documents/weekly-work-rows';
import { parseQuoteItems } from '@/lib/documents/quote-items';
import { SERVER_OWNED_INPUT_KEYS } from '@/lib/documents/embedded-inputs';

/**
 * 양식 입력값 검증 — 서버 PATCH 와 화면 편집기가 같은 함수를 쓴다(화면 검증만으로 끝내지 않음, 설계 F3-R5).
 * 순수 함수.
 */
export type InputValidationRule = 'currency' | 'integer' | 'phone' | 'select' | 'checkbox' | 'length' | 'weekly-rows' | 'quote-items';
export interface InputValidationResult {
  valid: boolean;
  /** 필수 누락(보이는 필드만) */
  missingLabels: string[];
  invalidFields: { key: string; label: string; rule: InputValidationRule }[];
}

/** 한 칸 최대 길이 — 짧은 입력 필드 / 긴 글(textarea·금주 업무 표·생성 시 서버가 넣은 요약 등 그 밖의 키) */
const MAX_FIELD_LENGTH = 10_000;
const MAX_LONG_VALUE_LENGTH = 50_000;
/**
 * 양식 필드 외에 생성 경로가 함께 저장하는 키(작성자·소속·보고번호·작성시각·참조 파일 요약·휴가 잔여일 등 10여 개 +
 * 화면 자동채움 키)의 여유분. 설계값 20은 미리보기 샘플(빌트인 35~85키) 점검에서 정상 문서를 막을 수 있어 완화(설계 §3.2 ⚠️ 조항).
 */
const EXTRA_KEY_ALLOWANCE = 50;

const FORMAT_RULES: Record<NonNullable<TemplateFieldDefinition['format']>, RegExp> = {
  currency: /^\d{1,3}(,\d{3})*$|^\d+$/,
  integer: /^\d+$/,
  // 하이픈 표준(formatPhoneNumber 출력)과 숫자만 저장(입력란) 모두 허용
  phone: /^[0-9-]{7,20}$/,
};

/** showWhen 조건부 필드 노출 여부(입력폼과 같은 규칙) */
export function isFieldVisible(field: TemplateFieldDefinition, values: Record<string, string>): boolean {
  if (!field.showWhen) return true;
  const dep = (values[field.showWhen.field] ?? '').trim();
  if (field.showWhen.equals !== undefined) return dep === field.showWhen.equals;
  if (field.showWhen.notEquals !== undefined) return dep !== field.showWhen.notEquals;
  return true;
}

function fieldRuleViolation(field: TemplateFieldDefinition, value: string): InputValidationRule | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (field.format && !FORMAT_RULES[field.format].test(trimmed)) return field.format;
  // 선택지 앞뒤 공백은 무시(DB 사용자 양식의 ' A' 같은 선택지가 늘 400 이 되던 문제)
  const options = (field.options ?? []).map((o) => o.trim());
  if (field.type === 'select' && options.length && !options.includes(trimmed)) return 'select';
  if (field.type === 'checkbox' && options.length) {
    // 직렬화 = 선택값.join(',') (TemplateFieldInput)
    const picked = trimmed.split(',').map((v) => v.trim()).filter(Boolean);
    if (picked.some((v) => !options.includes(v))) return 'checkbox';
  }
  return null;
}

/**
 * @param previous 저장돼 있던 입력값(서버 PATCH). 주면 형식·길이 규칙은 이번에 바뀐 칸에만 적용한다 —
 *   옛 형식으로 저장된 값('3,000,000원' 등)이 남은 문서에서 다른 칸만 고친 저장이 막히지 않게. 필수 누락은 항상 전체를 본다.
 *   생략하면(또는 null) 모든 칸을 검사한다(새 입력값).
 */
export function validateDocumentInputs(
  // kind 가 없으면(DB 사용자 양식·양식 파일 — 생성 API) 주간업무 표·견적 품목 구조 검사는 건너뛴다
  form: Pick<ResolvedInputForm, 'fields'> & { kind?: InputFormKind },
  values: Record<string, string>,
  previous?: Record<string, string> | null,
): InputValidationResult {
  const missingLabels: string[] = [];
  const invalidFields: InputValidationResult['invalidFields'] = [];
  const fieldsByKey = new Map(form.fields.map((f) => [f.key, f]));
  const changed = (key: string) => !previous || !Object.hasOwn(previous, key) || previous[key] !== values[key];

  for (const field of form.fields) {
    const value = typeof values[field.key] === 'string' ? values[field.key] : '';
    const visible = isFieldVisible(field, values);
    if (field.required && visible && !value.trim()) missingLabels.push(field.label);
    // 형식 규칙은 보이는 칸만 — showWhen 으로 숨은 칸 값 때문에 보이지 않는 칸 이름으로 거부되지 않게(12-07 리뷰 M2)
    const rule = visible && changed(field.key) ? fieldRuleViolation(field, value) : null;
    if (rule) invalidFields.push({ key: field.key, label: field.label, rule });
  }

  for (const [key, value] of Object.entries(values)) {
    const field = fieldsByKey.get(key);
    const short = field && field.type !== 'textarea';
    if (changed(key) && typeof value === 'string' && value.length > (short ? MAX_FIELD_LENGTH : MAX_LONG_VALUE_LENGTH)) {
      invalidFields.push({ key, label: field?.label ?? key, rule: 'length' });
    }
  }
  // 키 개수 — 이미 넘던 옛 문서는 키를 더 늘릴 때만 거부
  const maxKeys = form.fields.length + SERVER_OWNED_INPUT_KEYS.length + EXTRA_KEY_ALLOWANCE;
  const keyCount = Object.keys(values).length;
  if (keyCount > maxKeys && (!previous || keyCount > Object.keys(previous).length)) {
    invalidFields.push({ key: '__keys', label: '입력값 개수', rule: 'length' });
  }

  if (form.kind === 'weekly' && changed('work_rows') && !parseWorkRows(values.work_rows ?? '').ok) {
    invalidFields.push({ key: 'work_rows', label: '금주 업무', rule: 'weekly-rows' });
  }
  // 견적서 품목: 구조·행 수·칸 길이(30행·품명 100자 등) — 화면 편집기와 같은 파서
  if (form.kind === 'quote' && changed('quote_items') && !parseQuoteItems(values.quote_items ?? '').ok) {
    invalidFields.push({ key: 'quote_items', label: '품목', rule: 'quote-items' });
  }

  return { valid: missingLabels.length === 0 && invalidFields.length === 0, missingLabels, invalidFields };
}
