/**
 * 문서 본문 맨 앞에 임베드되는 입력값 메타 주석
 * (<!--DOCUMENT_INPUTS:...--> / <!--PROPOSAL_INPUTS:...-->) 처리 유틸.
 *
 * 이 주석은 레이아웃(서버 양식) 렌더 시 입력값을 복원하는 내부 메타데이터로,
 * 저장 content에는 보존되어야 하지만 사용자에게 보이는 편집 화면에는 노출되면 안 된다.
 */

/**
 * content 맨 앞의 입력값 메타 주석 1건(첫 줄 전체). JSON.stringify 는 줄바꿈을 이스케이프하므로 주석은 항상 한 줄이다.
 * 첫 줄의 '마지막' --> 까지 잡는다 — 옛 저장분 중 값 안의 '-->' 를 이스케이프하지 않은 경우에도 중간에서 끊기지 않게.
 */
const EMBEDDED_INPUTS_RE = /^<!--(?:PROPOSAL_INPUTS|DOCUMENT_INPUTS):[^\r\n]*-->(?:\r?\n)?/;

/** 입력값 메타 주석을 제거한 본문을 반환한다(없으면 원본 그대로). */
export function stripEmbeddedInputs(content: string): string {
  return content.replace(EMBEDDED_INPUTS_RE, '');
}

/** content 맨 앞의 입력값 메타 주석 접두부를 반환한다(없으면 빈 문자열). */
export function getEmbeddedInputsPrefix(content: string): string {
  const match = content.match(EMBEDDED_INPUTS_RE);
  return match ? match[0] : '';
}


export type ParseEmbeddedInputsResult =
  | { ok: true; inputs: Record<string, string>; prefix: string }
  | { ok: false; reason: 'no-comment' | 'proposal' | 'invalid-json' | 'invalid-shape' };

/** Only the leading, single-line DOCUMENT_INPUTS comment is editable. */
export function parseEmbeddedInputs(content: string): ParseEmbeddedInputsResult {
  if (content.startsWith('<!--PROPOSAL_INPUTS:')) return { ok: false, reason: 'proposal' };
  if (!content.startsWith('<!--DOCUMENT_INPUTS:')) return { ok: false, reason: 'no-comment' };
  const match = content.match(/^<!--DOCUMENT_INPUTS:([^\r\n]*)-->(?:\r?\n)?/);
  if (!match) return { ok: false, reason: 'invalid-json' };
  let inputs: unknown;
  try { inputs = JSON.parse(match[1]); }
  catch { return { ok: false, reason: 'invalid-json' }; }
  if (!isStringRecord(inputs)) return { ok: false, reason: 'invalid-shape' };
  return { ok: true, inputs, prefix: match[0] };
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Object.values(value).every((entry) => typeof entry === 'string');
}

export type BuildContentResult =
  | { ok: true; content: string; changed: boolean }
  | { ok: false; reason: 'no-comment' | 'proposal' | 'invalid-json' | 'invalid-shape' };

export function buildContentWithInputs(content: string, patch: Record<string, string>): BuildContentResult {
  const parsed = parseEmbeddedInputs(content);
  if (!parsed.ok) return parsed;
  if (!isStringRecord(patch)) return { ok: false, reason: 'invalid-shape' };
  const merged = { ...parsed.inputs, ...patch };
  const keys = Object.keys(merged);
  if (keys.length === Object.keys(parsed.inputs).length
    && keys.every((key) => Object.hasOwn(parsed.inputs, key) && merged[key] === parsed.inputs[key])) {
    return { ok: true, content, changed: false };
  }
  return { ok: true, content: `${serializeInputsComment(merged)}\n${content.slice(parsed.prefix.length)}`, changed: true };
}

/**
 * 입력값을 본문 앞 주석으로 직렬화 — 모든 저장 경로가 이 함수만 쓴다.
 * 값 안의 '-->' 는 이스케이프(JSON.parse 가 되돌림)해 주석이 중간에 닫히지 않게 한다.
 */
export function serializeInputsComment(inputs: Record<string, string>): string {
  return `<!--DOCUMENT_INPUTS:${JSON.stringify(inputs).replace(/-->/g, '--\\u003e')}-->`;
}

export type DocumentInputsSource = { content?: string | null; input_values?: unknown };
export type DocumentInputs = { inputs: Record<string, string>; body: string; hasInputs: boolean };

/**
 * 문서의 입력값과 순수 본문 — 입력값은 DB 칸(input_values)을 먼저, 없으면 본문 주석에서 읽는다.
 * 본문은 언제나 주석을 걷어낸 값이다. 화면 표시·AI 문맥·검색 벡터는 body 만 써야 한다.
 */
export function readDocumentInputs(doc: DocumentInputsSource): DocumentInputs {
  const content = doc.content ?? '';
  const body = stripEmbeddedInputs(content);
  if (isStringRecord(doc.input_values)) {
    return { inputs: doc.input_values, body, hasInputs: true };
  }
  const match = content.match(/^<!--(?:PROPOSAL_INPUTS|DOCUMENT_INPUTS):([^\r\n]*)-->/);
  if (match) {
    try {
      const parsed: unknown = JSON.parse(match[1]);
      if (isStringRecord(parsed)) return { inputs: parsed, body, hasInputs: true };
    } catch { /* 깨진 주석은 입력값 없음으로 본다 */ }
  }
  return { inputs: {}, body, hasInputs: false };
}

/**
 * 화면 편집용 합성 — 편집 화면(입력값 편집·원문 편집)은 '주석 + 본문' 한 덩어리로 다루므로,
 * 칸(input_values)에만 값이 있는 문서는 열 때 주석을 앞에 붙여 준다. 이미 주석이 있으면 그대로.
 */
export function composeInputsContent(content: string | null | undefined, inputValues: unknown): string {
  const text = content ?? '';
  if (!isStringRecord(inputValues) || EMBEDDED_INPUTS_RE.test(text)) return text;
  return `${serializeInputsComment(inputValues)}\n${text}`;
}

/**
 * 저장용 분리 — 본문 앞 주석이 유효하면 본문과 칸 값으로 나눈다(서버 PATCH 가 저장 직전에 호출).
 * 주석이 없거나 깨졌으면 본문을 그대로 두고 칸은 건드리지 않는다(깨진 주석은 사용자 내용일 수 있어 지우지 않음).
 */
export function splitInputsContent(content: string): { content: string; inputValues: Record<string, string> | undefined } {
  const match = content.match(/^<!--(?:PROPOSAL_INPUTS|DOCUMENT_INPUTS):([^\r\n]*)-->(?:\r?\n)?/);
  if (!match) return { content, inputValues: undefined };
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (isStringRecord(parsed)) return { content: content.slice(match[0].length), inputValues: parsed };
  } catch { /* 깨진 주석 — 그대로 둔다 */ }
  return { content, inputValues: undefined };
}

/**
 * 서버만 정하는 입력값 키 — 양식명(__template_name)은 문서가 어떤 양식인지(결재 깊이·휴가 연결·서명 정책)를 정하므로
 * 사용자 편집(PATCH 본문 주석·REST 직접 수정)으로 바꾸지 못한다. DB 트리거 trg_protect_template_name(076)이 같은 규칙.
 */
// work_layout: 주간업무 금주 업무 표 모양(12-07 프로젝트별) — 새 문서 생성·자동기록 문서 확보 때 서버가 정하고, 고쳐 저장해도 유지
export const SERVER_OWNED_INPUT_KEYS = ['__template_name', 'work_layout'] as const;

/** prev에 키가 있으면 prev 값으로 덮고, 없으면 next에서 지운다(칸 비우기·새 키 추가 우회도 무효) */
export function preserveServerOwnedInputs(prev: Record<string, string> | null, next: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...next };
  for (const key of SERVER_OWNED_INPUT_KEYS) {
    if (prev && Object.hasOwn(prev, key)) out[key] = prev[key];
    else delete out[key];
  }
  return out;
}

/** 저장된 입력값 칸이 문자열 객체일 때만 그대로, 아니면 null(서버 행의 input_values 를 안전하게 읽기) */
export function inputValuesRecord(value: unknown): Record<string, string> | null {
  return isStringRecord(value) ? value : null;
}

/**
 * INSERT 경계에서 양식명을 서버 값으로 확정(설계 규칙 N1).
 * undefined = 입력값 그대로(버전 복사·스냅샷), null = 키 삭제, 문자열 = 그 값으로.
 */
export function withServerTemplateName(
  inputs: Record<string, string> | undefined,
  serverTemplateName: string | null | undefined,
): Record<string, string> | undefined {
  if (serverTemplateName === undefined) return inputs;
  if (serverTemplateName === null) {
    if (!inputs || !Object.hasOwn(inputs, '__template_name')) return inputs;
    const rest = { ...inputs };
    delete rest.__template_name;
    return rest;
  }
  return { ...(inputs ?? {}), __template_name: serverTemplateName };
}

/** 생성 경로 공통 규칙: 빌트인 양식(또는 템플릿 없는 생성)만 양식명을 저장하고, DB 템플릿 문서는 양식명을 두지 않는다 */
export function serverTemplateNameFor(templateId: string | null | undefined, templateName: string | null | undefined): string | null {
  return templateName && (!templateId || templateId.startsWith('__builtin_')) ? templateName : null;
}

/**
 * 입력값이 같은가(키 집합·값 모두) — 서버 PATCH 검증(api/documents/[id])과 화면 저장 게이트(document-input-editor)가 같이 쓴다.
 * 두 곳에 같은 식을 복사해 두면 한쪽만 바뀌어 '화면은 저장 가능·서버는 거부'가 다시 생긴다.
 */
export function sameInputs(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}
