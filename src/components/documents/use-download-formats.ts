'use client';

import { useMemo, useState } from 'react';
import type { DocumentItem } from '@/components/documents/page-types';
import type { DownloadFormat } from '@/lib/documents/download-format';
import { buildDownloadFacts, pickFormat, resolveDownloadFormats } from '@/lib/documents/download-facts';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';

type DownloadTarget = Pick<DocumentItem, 'title' | 'template' | 'templateId' | 'content' | 'outputFormat' | 'storageExt'>;

/** 문서 하나의 허용 포맷과 기본 포맷 — 판단 재료는 서버와 같은 공용 함수(lib/documents/download-facts)로 만든다. */
export function resolveDocumentDownloadFormats(doc: DownloadTarget): { allowed: DownloadFormat[]; fallback: DownloadFormat } {
  const content = doc.content ?? '';
  const { facts } = buildDownloadFacts({
    doc: { content },
    resolved: resolveDocumentTemplate({ title: doc.title, template_id: doc.templateId ?? null, content }),
    templateName: doc.template || null,
    storageExt: doc.storageExt ?? null,
  });
  return resolveDownloadFormats(facts, doc.outputFormat ?? null, doc.template || null);
}

/** 요청 포맷이 허용 목록에 있으면 그것, 아니면 문서 기본 포맷. */
export function pickDownloadFormat(doc: DownloadTarget, requested?: string | null): DownloadFormat {
  return pickFormat(resolveDocumentDownloadFormats(doc), requested);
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
