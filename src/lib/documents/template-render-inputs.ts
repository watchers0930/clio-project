import { pickSignatureSlotImage } from '@/lib/settings/company-seal';

/**
 * 양식 렌더에 넘길 입력값 — 미리보기(inline)와 다운로드(PDF·DOCX)가 같은 함수로 만든다(결정 D1: 빌트인 렌더 경로 하나).
 * 예전엔 미리보기(renderLatestInputForm)와 다운로드가 따로 만들어 작성자 칸이 서로 달랐다.
 * 순수 함수 — 이미지 값은 data URL 문자열로 받는다.
 */
export function composeTemplateInputs(options: {
  inputs: Record<string, string>;
  /** 빌트인 양식이면 사용자가 입력값 편집으로 고친 작성자(author)를 지킨다. 그 밖 문서는 현행대로 문서 작성자 이름 */
  isBuiltin: boolean;
  signerName: string;
  /** 회사 발급 문서(재직증명서·근로계약서)는 서명 자리에 회사 직인만 */
  companyIssued: boolean;
  companySealSrc: string;
  personalSignatureSrc: string;
  companyLogoSrc: string;
  companyLogoPatternSize: string;
}): Record<string, string> {
  const { inputs, isBuiltin, signerName } = options;
  const storedAuthor = typeof inputs.author === 'string' && inputs.author.trim() ? inputs.author : '';
  return {
    ...inputs,
    author: isBuiltin && storedAuthor ? storedAuthor : signerName,
    // 재직증명서·근로계약서는 회사 직인만(없으면 빈칸), 그 밖의 문서는 작성자 서명
    signature_image_src: pickSignatureSlotImage(options.companyIssued, options.companySealSrc || null, options.personalSignatureSrc || null) ?? '',
    // 근로계약서 근로자 서명란: 작성자 개인 서명
    employee_signature_src: options.personalSignatureSrc,
    company_logo_src: options.companyLogoSrc,
    company_logo_pattern_size: options.companyLogoPatternSize,
  };
}
