// 문서 다운로드 형식 — 다운로드 라우트·화면이 같은 상수와 파서를 쓴다.
// 형식을 지정하지 않은 요청(문서 상세·버전 목록·검색 결과)은 문서별 기본 형식(output-format-rules.defaultDownloadFormat)을 따른다.
// 목록 밖 값은 조용히 다른 형식으로 바꾸지 않고 거부한다(예전엔 'exe' 를 docx 로 바꿔 내려 사용자가 고른 형식과 다른 파일이 받아졌다).

export const DOWNLOAD_FORMATS = ['pdf', 'docx', 'hwpx', 'xlsx', 'pptx'] as const;
export type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number];

export function isDownloadFormat(value: string | null | undefined): value is DownloadFormat {
  return !!value && (DOWNLOAD_FORMATS as readonly string[]).includes(value);
}

/** 미지정(null/'') → { ok:true, format:null } / 목록 밖 값 → { ok:false } (대소문자 구분 — 'PDF' 도 거부) */
export function parseDownloadFormat(raw: string | null): { ok: true; format: DownloadFormat | null } | { ok: false } {
  if (raw === null || raw === '') return { ok: true, format: null };
  return isDownloadFormat(raw) ? { ok: true, format: raw } : { ok: false };
}

/** 저장 경로의 확장자(소문자). 경로가 없거나 확장자가 없으면 null — 경로 자체는 응답에 내리지 않는다 */
export function storageExtOf(storagePath: string | null | undefined): string | null {
  if (!storagePath) return null;
  const name = storagePath.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : null;
}
