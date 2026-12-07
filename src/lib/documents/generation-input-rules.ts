import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';
import { isContractTemplate } from '@/lib/contract-fields';

/**
 * 새 문서 생성 입력 규칙 — 화면('다음' 버튼·형식 안내)과 생성 API 서버 검증이 같은 함수를 쓴다(규칙 복제 금지).
 * 순수 함수(화면 번들에 들어가므로 서버 전용 모듈을 불러오지 않는다).
 */

/**
 * 생성 단계 검증용 필드 — 필수값은 사용자가 직접 채우는 칸만(자동입력·AI 보강 칸 제외), 계약서 양식은 필수 검사 없음
 * (계약서는 계약서 입력 단계가 따로 받는다). 형식 규칙(금액·전화·선택지)은 그대로 — validateDocumentInputs 가 보이는 칸만 본다.
 */
export function generationValidationFields(fields: TemplateFieldDefinition[] | undefined, templateName: string | null | undefined): TemplateFieldDefinition[] {
  const skipRequired = isContractTemplate(templateName ?? '');
  return (fields ?? []).map((field) => ({
    ...field,
    required: Boolean(field.required) && !skipRequired && !field.autoFill && !field.aiAssist,
  }));
}

const KR_COUNTRY_PHONE = /^\+?82\s*-?\s*0?/;

/**
 * 참조파일 자동입력(AI 추출) 값을 칸 형식에 맞춘다. 확실히 바꿀 수 없으면 '' — 틀린 값을 넣지 않고 비워 사용자가 채우게 한다
 * ('약 300만원'을 '300'으로 넣는 식의 오입력 방지). 형식 없는 칸은 그대로.
 */
export function normalizeExtractedValue(field: TemplateFieldDefinition, raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const options = (field.options ?? []).map((o) => o.trim()).filter(Boolean);
  if (field.type === 'select' && options.length) return options.includes(value) ? value : '';
  if (field.type === 'checkbox' && options.length) {
    const picked = value.split(',').map((v) => v.trim()).filter((v) => options.includes(v));
    return picked.join(',');
  }
  if (field.format === 'currency' || field.format === 'integer') {
    // 숫자·쉼표(+ 끝의 '원')만 있는 값만 — '300만원'·'약 1억' 은 비운다
    const m = value.match(/^([0-9][0-9,]*)\s*원?$/);
    return m ? m[1].replace(/,/g, '') : '';
  }
  if (field.format === 'phone') {
    const local = value.replace(KR_COUNTRY_PHONE, (prefix) => (prefix ? '0' : ''));
    const cleaned = local.replace(/[\s().]/g, '');
    return /^[0-9-]{7,20}$/.test(cleaned) ? cleaned : '';
  }
  return value;
}
