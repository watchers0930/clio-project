'use client';

import type { DocumentItem as Document } from '@/components/documents/page-types';
import type { useToast } from '@/components/ui/toast';
import { downloadErrorText, downloadRejectedError } from '@/lib/documents/download-error';
import { openPendingWindow, presentDownloadResponse, saveBlobAsFile } from '@/lib/documents/present-download';

type GeneratedDownloadMeta = {
  fileName: string | null;
  extension: string | null;
  mimeType: string | null;
};

interface UseGeneratedFileDownloadParams {
  generatedDoc: Document | null;
  generatedDownloadUrl: string | null;
  generatedDownloadMeta: GeneratedDownloadMeta;
  outputFormat: string;
  toast: ReturnType<typeof useToast>;
}

export function useGeneratedFileDownload({
  generatedDoc,
  generatedDownloadUrl,
  generatedDownloadMeta,
  outputFormat,
  toast,
}: UseGeneratedFileDownloadParams) {
  const handleDownloadGeneratedFile = async () => {
    if (!generatedDoc) return;
    const opensPrintWindow = generatedDownloadMeta.extension === 'html' || generatedDownloadMeta.mimeType?.startsWith('text/html');
    try {
      if (opensPrintWindow) {
        // 새 창은 클릭 제스처 안에서 await 전에 연다. 막히면(데스크탑 앱·팝업 차단) 파일 저장·iframe 인쇄로 대신한다.
        const printWindow = openPendingWindow();
        try {
          const res = generatedDoc.id
            ? await fetch(`/api/documents/${generatedDoc.id}/download?format=pdf`)
            : generatedDownloadUrl
            ? await fetch(generatedDownloadUrl)
            : null;
          if (!res) throw new Error('download target missing');
          // 서버 사유는 우리 다운로드 API 응답에서만 꺼낸다(Storage 서명 URL 오류 본문은 영문 코드)
          if (!res.ok) throw generatedDoc.id ? await downloadRejectedError(res) : new Error('storage download failed');
          await presentDownloadResponse(res, printWindow, `${generatedDoc.title}.pdf`);
        } catch (e) {
          printWindow?.close();
          throw e;
        }
        return;
      }

      if (generatedDownloadUrl) {
        const res = await fetch(generatedDownloadUrl);
        if (!res.ok) throw new Error('storage download failed');
        const blob = await res.blob();
        const extension = generatedDownloadMeta.extension ?? outputFormat;
        saveBlobAsFile(blob, generatedDownloadMeta.fileName ?? `${generatedDoc.title}.${extension}`);
      } else {
        // signed URL이 없는 경우 document ID로 직접 다운로드
        const res = await fetch(`/api/documents/${generatedDoc.id}/download?format=${outputFormat}`);
        if (!res.ok) throw await downloadRejectedError(res);
        const blob = await res.blob();
        saveBlobAsFile(blob, generatedDownloadMeta.fileName ?? `${generatedDoc.title}.${outputFormat}`);
      }
    } catch (e) {
      // 서버 거부 사유(예: 허용 형식 밖)는 그대로, 그 밖은 일반 문구
      toast.error(downloadErrorText(e));
    }
  };

  return {
    handleDownloadGeneratedFile,
  };
}
