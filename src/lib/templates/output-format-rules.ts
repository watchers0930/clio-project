import { isEmploymentCertificateTemplateName } from '@/lib/templates/employment-certificate';
import { isShareTransferTemplateName } from '@/lib/templates/share-transfer';
import { isQuoteTemplateName } from '@/lib/templates/quote';
import { isProposalTemplateName } from '@/lib/templates/proposal';
import { isDownloadFormat, type DownloadFormat } from '@/lib/documents/download-format';
import type { ResolvedDocumentTemplate } from '@/lib/templates/resolve-document-template';

/**
 * PDF로만 생성하는 빌트인 양식 — 화면(새 문서 출력 포맷)과 서버(생성 API)가 같은 규칙을 쓴다.
 * 주식양수도계약서는 HTML→DOCX 변환에서 조항 제목·서명란·안내 상자가 빠지고 빈칸에 입력 안내문이 찍혀 PDF 전용으로 둔다.
 * 견적서도 공급자 표·직인·품목 합계 행을 DOCX 변환이 살리지 못해 PDF 전용(12-03 대장 결정).
 */
export function isPdfOnlyTemplateName(templateName: string | null | undefined): boolean {
  return isEmploymentCertificateTemplateName(templateName) || isShareTransferTemplateName(templateName) || isQuoteTemplateName(templateName);
}

/** 다운로드 포맷 판단 재료 — 서버(다운로드 라우트)와 화면(뷰어 선택지)이 같은 값을 만들어 넘긴다 */
export interface DownloadFormatFacts {
  resolved: ResolvedDocumentTemplate;
  /** 커스텀 DB 템플릿 이름(제안서 판정용). 빌트인은 resolved.name 을 쓴다 */
  templateName: string | null;
  /** 저장 파일 확장자(소문자), 없으면 null */
  storageExt: string | null;
  /** 업로드·파일 기반 라벨 문서(첫 줄 '[…]' && 입력값 없음) */
  isLabelContent: boolean;
}

/** 재렌더할 수 없어 저장 원본만 내줄 수 있는 포맷 */
const STORED_ONLY_FORMATS: readonly DownloadFormat[] = ['xlsx', 'pptx'];
const GENERAL_FORMATS: DownloadFormat[] = ['docx', 'hwpx', 'pdf'];

/** 허용 포맷(앞이 기본) — 설계 §2.6 규칙 1~6. 비어 있지 않음 보장 */
export function allowedDownloadFormats(facts: DownloadFormatFacts): DownloadFormat[] {
  const stored = isDownloadFormat(facts.storageExt) ? facts.storageExt : null;
  // 1. 라벨 문서는 재렌더할 본문이 없다 → 원본만
  if (facts.isLabelContent && stored) return [stored];
  // 2. 제안서(현행)
  if (isProposalTemplateName(facts.templateName)) return ['pdf'];
  // 2-1. PDF 전용 양식 이름의 DB 템플릿(옛 재직증명서 등) — 생성 API(generate-document)와 같은 규칙.
  //      빌트인 이름만 보면 DB 템플릿으로 만든 같은 양식 문서가 DOCX 로 받아졌다
  if (isPdfOnlyTemplateName(facts.templateName)) return ['pdf'];
  if (facts.resolved.kind === 'builtin') {
    // 2-2. 빌트인 견적서는 PDF(기본)와 엑셀 — 엑셀은 다운로드 때 최신 입력값으로 그린다(quote-xlsx-renderer, 12-07 대장 지시).
    //      생성(새 문서)은 PDF 전용 그대로(isPdfOnlyTemplateName). DB 사용자 양식 '견적서'는 위 2-1 에서 PDF 전용
    if (isQuoteTemplateName(facts.resolved.name)) return ['pdf', 'xlsx'];
    // 3. PDF 전용 빌트인
    if (isPdfOnlyTemplateName(facts.resolved.name)) return ['pdf'];
    // 4. 그 밖 빌트인 — HWPX는 번들 없이 본문만 렌더돼 양식이 사라지므로 제외(결정 D2)
    return ['pdf', 'docx'];
  }
  // 5. 재렌더 불가 포맷으로 저장된 문서
  if (stored && STORED_ONLY_FORMATS.includes(stored)) return [stored];
  // 6. 커스텀·일반 문서(현행 화면 목록)
  return [...GENERAL_FORMATS];
}

/** outputFormat 이 허용 목록에 있으면 그것, 아니면 허용 목록 첫 값 */
export function defaultDownloadFormat(facts: DownloadFormatFacts, outputFormat: string | null): DownloadFormat {
  const allowed = allowedDownloadFormats(facts);
  return outputFormat && (allowed as string[]).includes(outputFormat) ? (outputFormat as DownloadFormat) : allowed[0];
}

/** 허용 목록 밖 요청의 400 사유 문구 */
export function downloadFormatRejection(facts: DownloadFormatFacts): string {
  const label = facts.resolved.kind === 'builtin'
    ? facts.resolved.name
    : facts.templateName?.trim() || '이 문서';
  const formats = allowedDownloadFormats(facts).map((f) => f.toUpperCase()).join('·');
  return `${label}은(는) ${formats}로만 받을 수 있습니다.`;
}
