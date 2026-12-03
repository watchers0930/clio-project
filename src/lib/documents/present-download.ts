/**
 * 다운로드 응답(PDF 바이너리 또는 양식 HTML)을 사용자에게 보여 주는 공용 처리.
 *
 * 새 창은 클릭 제스처 안에서 await 전에 열어야 하므로 openPendingWindow 를 먼저 부르고,
 * 응답이 오면 presentDownloadResponse 에 넘긴다. 새 창이 열리지 않으면(데스크탑 앱은
 * about:blank 새 창을 막고, 브라우저는 팝업 차단 설정) 오류로 끝내지 않고
 * PDF 는 파일로 저장, 양식 HTML 은 화면 밖 iframe 에서 인쇄한다.
 */

const LOADING_HTML = '<!doctype html><meta charset="utf-8"><title>문서 여는 중…</title><body style="font-family:sans-serif;padding:24px;color:#555">문서를 불러오는 중입니다…</body>';
const PRINT_FRAME_ID = 'clio-print-frame';

/** 새 창을 열고 '불러오는 중'을 띄운다. 막히면 null(호출부는 그대로 진행). */
export function openPendingWindow(): Window | null {
  const win = window.open('', '_blank');
  win?.document.write(LOADING_HTML);
  return win;
}

export function saveBlobAsFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

/** 화면 밖 iframe 에 HTML 을 그려 인쇄 창을 띄운다. 직전 인쇄 iframe 은 지우고 하나만 둔다. */
export function printHtmlInFrame(html: string): void {
  document.getElementById(PRINT_FRAME_ID)?.remove();
  const frame = document.createElement('iframe');
  frame.id = PRINT_FRAME_ID;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  frame.onload = () => {
    const frameWindow = frame.contentWindow;
    if (!frameWindow) return;
    frameWindow.addEventListener('afterprint', () => frame.remove(), { once: true });
    window.setTimeout(() => frameWindow.print(), 300);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/**
 * fetch 응답을 보여 준다. win 이 있으면 그 창에(PDF 뷰어·인쇄 창), 없으면 파일 저장·iframe 인쇄.
 * pdfFileName: 새 창이 막혀 PDF 를 파일로 저장할 때의 이름(확장자 포함).
 */
export async function presentDownloadResponse(res: Response, win: Window | null, pdfFileName: string): Promise<void> {
  const contentType = res.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/pdf')) {
    const blob = await res.blob();
    if (!win) {
      saveBlobAsFile(blob, pdfFileName);
      return;
    }
    // 서버가 실제 PDF 바이너리를 반환(v7.68.0~): blob URL로 열어 브라우저 PDF 뷰어로 표시(보기·인쇄·저장 가능)
    const blobUrl = URL.createObjectURL(blob);
    win.location.href = blobUrl;
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return;
  }
  // 양식 HTML(휴가원·재직증명서 등)은 인쇄 창으로 렌더
  const html = await res.text();
  if (!win) {
    printHtmlInFrame(html);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.onload = () => {
    window.setTimeout(() => win.print(), 300);
  };
}
