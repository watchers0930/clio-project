// 문서 다운로드 실패 문구 — 뷰어(use-document-viewer-actions)·생성 직후(use-generated-file-download)가 함께 쓴다.
// 서버가 거부 사유({ error }, 예: "PDF로만 받을 수 있습니다")를 준 경우만 그 문구를, 그 밖(네트워크·blob 오류 등)은 일반 문구.

export const DOWNLOAD_FAILED_MESSAGE = '다운로드에 실패했습니다.';

/** 서버 응답이 실패일 때 던진다 — message 는 화면에 그대로 보여도 되는 서버 사유 */
export class DownloadRejectedError extends Error {}

export async function downloadRejectedError(res: Response): Promise<DownloadRejectedError> {
  const json = await res.json().catch(() => null);
  const reason = typeof json?.error === 'string' && json.error.trim() ? json.error : DOWNLOAD_FAILED_MESSAGE;
  return new DownloadRejectedError(reason);
}

/** catch 한 오류 → 토스트 문구(서버 사유가 아닌 영문 원문 오류는 노출하지 않는다) */
export function downloadErrorText(e: unknown): string {
  return e instanceof DownloadRejectedError ? e.message : DOWNLOAD_FAILED_MESSAGE;
}
