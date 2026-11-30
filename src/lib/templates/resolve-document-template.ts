import { readDocumentInputs } from '@/lib/documents/embedded-inputs';
import {
  asciiTrim,
  BUILTIN_TEMPLATES,
  builtinByExactName,
  builtinById,
  type BuiltinTemplateKey,
} from '@/lib/templates/builtin-registry';

/**
 * "이 문서가 어떤 양식인가"의 단일 판정(설계 §2.3 R1~R6). 서버(다운로드·결재·PATCH)·화면이 모두 이 함수만 쓴다.
 * 같은 규칙을 DB 함수 public.document_builtin_template_name(076)이 SQL로 한 번 더 구현한다 — 바꿀 때 함께.
 * 순수 함수(DB·React·node 의존 없음).
 */
export type TemplateResolutionSource = 'template_id' | 'stored-name' | 'legacy-title' | 'legacy-keys';
export type ResolvedDocumentTemplate =
  | { kind: 'builtin'; key: BuiltinTemplateKey; id: string; name: string; source: TemplateResolutionSource }
  | { kind: 'custom'; templateId: string }
  | { kind: 'none'; reason: 'named-non-builtin' | 'no-inputs' | 'no-match' | 'ambiguous-title' };

/** 서버 행(input_values)과 화면 항목(주석 합성 content) 모두 받는다 — readDocumentInputs와 같은 입력 */
export interface TemplateResolutionInput {
  title: string | null | undefined;
  template_id?: string | null;
  content?: string | null;
  input_values?: unknown;
}

/** 양식명이 저장되기 전(v7.92 이전) 주간업무 문서에만 있는 입력값 키 */
const LEGACY_WEEKLY_INPUT_KEYS = ['work_rows', 'report_period'] as const;

export function resolveDocumentTemplate(doc: TemplateResolutionInput): ResolvedDocumentTemplate {
  // R1/R1': template_id가 있으면 이름·제목은 보지 않는다
  const templateId = doc.template_id?.trim() ? doc.template_id : null;
  if (templateId) {
    const builtin = builtinById(templateId);
    if (builtin) return { kind: 'builtin', key: builtin.key, id: builtin.id, name: builtin.name, source: 'template_id' };
    return { kind: 'custom', templateId };
  }

  const { inputs, hasInputs } = readDocumentInputs(doc);
  // R2: 저장된 양식명이 있으면 그것만 본다(정식 이름 정확 일치) — 제목 폴백 금지
  const storedName = typeof inputs.__template_name === 'string' ? asciiTrim(inputs.__template_name) : '';
  if (storedName) {
    const named = builtinByExactName(storedName);
    if (!named) return { kind: 'none', reason: 'named-non-builtin' };
    return { kind: 'builtin', key: named.key, id: named.id, name: named.name, source: 'stored-name' };
  }

  // R3: 입력값이 없는 문서는 양식 문서가 아니다(제목만 같은 직접 작성 문서)
  if (!hasInputs) return { kind: 'none', reason: 'no-inputs' };

  // R4: 양식명이 없는 옛 문서 — 제목으로, 두 종 이상 걸리면 판정하지 않는다
  const title = doc.title ?? '';
  const byTitle = BUILTIN_TEMPLATES.filter((t) => t.matchesLegacyName(title));
  if (byTitle.length > 1) return { kind: 'none', reason: 'ambiguous-title' };
  if (byTitle.length === 1) {
    const [t] = byTitle;
    return { kind: 'builtin', key: t.key, id: t.id, name: t.name, source: 'legacy-title' };
  }

  // R5: 제목이 바뀐 옛 주간업무 — 고유 입력값 키
  if (LEGACY_WEEKLY_INPUT_KEYS.every((key) => Object.hasOwn(inputs, key))) {
    const weekly = BUILTIN_TEMPLATES.find((t) => t.key === 'weekly-report')!;
    return { kind: 'builtin', key: weekly.key, id: weekly.id, name: weekly.name, source: 'legacy-keys' };
  }

  // R6
  return { kind: 'none', reason: 'no-match' };
}

/** 확정된 빌트인 양식 이름(서명·직인 정책·포맷 규칙용). 빌트인이 아니면 null. */
export function resolvedBuiltinName(resolved: ResolvedDocumentTemplate): string | null {
  return resolved.kind === 'builtin' ? resolved.name : null;
}
