'use client';

import { useMemo, useState } from 'react';
import type { DocumentItem } from '@/components/documents/page-types';
import { readDocumentInputs } from '@/lib/documents/embedded-inputs';
import type { DownloadFormat } from '@/lib/documents/download-format';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';
import { allowedDownloadFormats, defaultDownloadFormat, type DownloadFormatFacts } from '@/lib/templates/output-format-rules';

type DownloadTarget = Pick<DocumentItem, 'title' | 'template' | 'templateId' | 'content' | 'outputFormat' | 'storageExt'>;

// output_format이 비어 있는 옛 MOU 문서는 PDF로 받던 동작 유지
const LEGACY_PDF_TEMPLATE = '업무협약서(MOU)';

function downloadFactsOf(doc: DownloadTarget): DownloadFormatFacts {
  const content = doc.content ?? '';
  const { body, hasInputs } = readDocumentInputs({ content });
  return {
    resolved: resolveDocumentTemplate({ title: doc.title, template_id: doc.templateId ?? null, content }),
    templateName: doc.template || null,
    storageExt: doc.storageExt ?? null,
    // 서버 판정(download-source)과 같은 기준: 입력값 없는 '[…]' 라벨 본문
    isLabelContent: !hasInputs && body.startsWith('[') && body.length < 200,
  };
}

/** 문서 하나의 허용 포맷과 기본 포맷(서버 output-format-rules와 같은 규칙). */
export function resolveDocumentDownloadFormats(doc: DownloadTarget): { allowed: DownloadFormat[]; fallback: DownloadFormat } {
  const facts = downloadFactsOf(doc);
  const outputFormat = doc.outputFormat ?? (doc.template === LEGACY_PDF_TEMPLATE ? 'pdf' : null);
  return { allowed: allowedDownloadFormats(facts), fallback: defaultDownloadFormat(facts, outputFormat) };
}

/** 요청 포맷이 허용 목록에 있으면 그것, 아니면 문서 기본 포맷. */
export function pickDownloadFormat(doc: DownloadTarget, requested?: string | null): DownloadFormat {
  const { allowed, fallback } = resolveDocumentDownloadFormats(doc);
  return requested && (allowed as string[]).includes(requested) ? (requested as DownloadFormat) : fallback;
}

const NO_FORMATS: readonly string[] = [];

/**
 * 뷰어의 다운로드 포맷 선택 상태. 선택값은 고른 문서에만 묶이고,
 * 다른 문서를 열거나 허용 목록 밖이면 그 문서의 기본 포맷으로 보인다(effect 없이 파생).
 */
export function useDownloadFormats(viewDoc: (DownloadTarget & { id: string }) | null) {
  const [selection, setSelection] = useState<{ docId: string; format: string } | null>(null);
  // viewDoc 은 열기·저장 때만 바뀐다 — 편집 키 입력마다 입력값 주석을 다시 파싱하지 않게 메모
  const formats = useMemo(() => (viewDoc ? resolveDocumentDownloadFormats(viewDoc) : null), [viewDoc]);
  const downloadFormat: string = !viewDoc || !formats
    ? 'docx'
    : selection?.docId === viewDoc.id && (formats.allowed as string[]).includes(selection.format)
      ? selection.format
      : formats.fallback;

  const setDownloadFormat = (format: string) => {
    if (viewDoc) setSelection({ docId: viewDoc.id, format });
  };

  return {
    downloadFormat,
    setDownloadFormat,
    downloadFormatOptions: (formats?.allowed ?? NO_FORMATS) as readonly string[],
  };
}
