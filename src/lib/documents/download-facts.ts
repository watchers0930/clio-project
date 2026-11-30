import { readDocumentInputs, type DocumentInputsSource } from '@/lib/documents/embedded-inputs';
import type { DownloadFormat } from '@/lib/documents/download-format';
import { allowedDownloadFormats, defaultDownloadFormat, type DownloadFormatFacts } from '@/lib/templates/output-format-rules';
import type { ResolvedDocumentTemplate } from '@/lib/templates/resolve-document-template';

/**
 * 다운로드 포맷 판단 재료 — 단일 출처.
 * 서버(다운로드 라우트 허용 목록)와 화면(뷰어·목록의 포맷 선택지)이 이 함수로만 만든다(화면에서도 쓰므로 서버 모듈 import 금지).
 * 예전엔 같은 식이 두 곳에 복사돼 있어 한쪽만 고치면 화면 선택지 ≠ 서버 허용 목록 → 400 회귀가 생길 자리였다.
 */
/** 업로드·파일 기반 라벨 문서(입력값 없는 '[…]' 짧은 본문) — 다시 그릴 본문이 없어 저장 원본만 내줄 수 있다 */
export function isLabelDocument(doc: DocumentInputsSource): boolean {
  const { body, hasInputs } = readDocumentInputs(doc);
  return !hasInputs && body.startsWith('[') && body.length < 200;
}

export function buildDownloadFacts(input: {
  doc: DocumentInputsSource;
  resolved: ResolvedDocumentTemplate;
  /** 커스텀 DB 템플릿 이름(제안서 판정용) */
  templateName: string | null;
  /** 저장 파일 확장자 — 서버는 safeStorageExt(files-bucket), 화면은 목록 API 가 같은 함수로 만든 값 */
  storageExt: string | null;
}): { facts: DownloadFormatFacts; rerenderable: boolean } {
  const { body } = readDocumentInputs(input.doc);
  const isLabelContent = isLabelDocument(input.doc);
  return {
    facts: { resolved: input.resolved, templateName: input.templateName, storageExt: input.storageExt, isLabelContent },
    rerenderable: !isLabelContent && body.length > 50,
  };
}

// output_format 이 비어 있는 옛 MOU 문서는 PDF 로 받던 동작 유지
const LEGACY_PDF_TEMPLATE = '업무협약서(MOU)';

/** 문서 하나의 허용 포맷과 기본 포맷(서버 output-format-rules 와 같은 규칙). */
export function resolveDownloadFormats(
  facts: DownloadFormatFacts,
  outputFormat: string | null,
  templateName: string | null,
): { allowed: DownloadFormat[]; fallback: DownloadFormat } {
  const effectiveOutput = outputFormat ?? (templateName === LEGACY_PDF_TEMPLATE ? 'pdf' : null);
  return { allowed: allowedDownloadFormats(facts), fallback: defaultDownloadFormat(facts, effectiveOutput) };
}

/** 요청 포맷이 허용 목록에 있으면 그것, 아니면 문서 기본 포맷. */
export function pickFormat(formats: { allowed: DownloadFormat[]; fallback: DownloadFormat }, requested?: string | null): DownloadFormat {
  return requested && (formats.allowed as string[]).includes(requested) ? (requested as DownloadFormat) : formats.fallback;
}
