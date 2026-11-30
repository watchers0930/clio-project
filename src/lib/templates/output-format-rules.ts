import { isEmploymentCertificateTemplateName } from '@/lib/templates/employment-certificate';
import { isShareTransferTemplateName } from '@/lib/templates/share-transfer';

/**
 * PDF로만 생성하는 빌트인 양식 — 화면(새 문서 출력 포맷)과 서버(생성 API)가 같은 규칙을 쓴다.
 * 주식양수도계약서는 HTML→DOCX 변환에서 조항 제목·서명란·안내 상자가 빠지고 빈칸에 입력 안내문이 찍혀 PDF 전용으로 둔다.
 */
export function isPdfOnlyTemplateName(templateName: string | null | undefined): boolean {
  return isEmploymentCertificateTemplateName(templateName) || isShareTransferTemplateName(templateName);
}
