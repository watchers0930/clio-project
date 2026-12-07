import { parseEmbeddedInputs } from '@/lib/documents/embedded-inputs';
import { resolveBuiltinTemplateBundle } from '@/lib/templates/builtin';
import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';
import { BUILTIN_TEMPLATES, type BuiltinTemplateKey } from '@/lib/templates/builtin-registry';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';

/**
 * 입력값 편집 정책 — 어떤 양식인지는 resolveDocumentTemplate 이 정하고, 여기는 "편집 대상 7종인가 + 필드·UI 플래그"만.
 * 순수 함수(서버 PATCH 검증·화면 편집기 공용).
 */
export type InputFormKind =
  | 'leave' | 'weekly' | 'employment-cert' | 'worklog'
  | 'standard-labor-contract' | 'share-transfer' | 'quote';
export interface ResolvedInputForm {
  kind: InputFormKind;
  templateName: string;
  fields: TemplateFieldDefinition[];
  ui: { leavePicker: boolean; certAutofill: boolean; weeklyRows: boolean };
}
export type ResolveInputFormResult =
  | { ok: true; form: ResolvedInputForm }
  | { ok: false; reason: 'not-target' | 'ambiguous' | 'no-inputs' | 'parse-error' };

/** 편집 대상 양식(품의서는 결재 본문이라 원문 편집만) */
const EDITABLE_KIND: Partial<Record<BuiltinTemplateKey, InputFormKind>> = {
  'leave-application': 'leave',
  'weekly-report': 'weekly',
  'employment-certificate': 'employment-cert',
  'worklog': 'worklog',
  'standard-labor-contract': 'standard-labor-contract',
  'share-transfer': 'share-transfer',
  'quote': 'quote',
};

/** 빌트인 양식 id → 편집 양식 종류(생성 API 검증용). 빌트인이 아니거나 편집 대상이 아니면 undefined */
export function inputFormKindOfTemplateId(templateId: string | null | undefined): InputFormKind | undefined {
  const builtin = BUILTIN_TEMPLATES.find((t) => t.id === templateId);
  return builtin ? EDITABLE_KIND[builtin.key] : undefined;
}

export function resolveDocumentInputForm(input: {
  title: string;
  templateId?: string | null;
  /** 호환용(화면이 넘김) — 판정에는 쓰지 않는다. DB 템플릿 문서는 template_id 로 커스텀 판정 */
  templateName?: string | null;
  content: string;
  /** 서버 행의 입력값 칸. 화면은 주석 합성 content 로 넘긴다 */
  input_values?: unknown;
}): ResolveInputFormResult {
  const resolved = resolveDocumentTemplate({
    title: input.title,
    template_id: input.templateId ?? null,
    content: input.content,
    input_values: input.input_values,
  });
  const parsed = parseEmbeddedInputs(input.content);
  const hasColumnInputs = input.input_values !== undefined && input.input_values !== null;

  if (resolved.kind === 'custom') return { ok: false, reason: 'not-target' };
  if (resolved.kind === 'none') {
    if (resolved.reason === 'ambiguous-title') return { ok: false, reason: 'ambiguous' };
    if (resolved.reason !== 'no-inputs') return { ok: false, reason: 'not-target' };
    // 입력값이 없다: 주석이 깨졌으면 손상, 제목이 양식처럼 보이면 '입력값 없음', 아니면 대상 아님
    if (parsed.ok === false && (parsed.reason === 'invalid-json' || parsed.reason === 'invalid-shape')) {
      return { ok: false, reason: 'parse-error' };
    }
    if (parsed.ok === false && parsed.reason === 'proposal') return { ok: false, reason: 'not-target' };
    const looksLikeForm = BUILTIN_TEMPLATES.some((t) => t.matchesLegacyName(input.title));
    return { ok: false, reason: looksLikeForm ? 'no-inputs' : 'not-target' };
  }

  const kind = EDITABLE_KIND[resolved.key];
  if (!kind) return { ok: false, reason: 'not-target' };
  // 편집기는 '주석 + 본문'을 다룬다 — 칸 값이 없고 주석도 없으면 복원할 값이 없다
  if (!hasColumnInputs && !parsed.ok) {
    return { ok: false, reason: parsed.reason === 'no-comment' ? 'no-inputs'
      : parsed.reason === 'proposal' ? 'not-target' : 'parse-error' };
  }
  const bundle = resolveBuiltinTemplateBundle(resolved.id);
  if (!bundle) return { ok: false, reason: 'not-target' };
  return { ok: true, form: {
    kind,
    templateName: bundle.name,
    fields: bundle.bundle.fields,
    ui: { leavePicker: kind === 'leave', certAutofill: kind === 'employment-cert', weeklyRows: kind === 'weekly' },
  } };
}
