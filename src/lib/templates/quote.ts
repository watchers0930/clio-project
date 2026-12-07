import type { TemplateBundle, TemplateFieldDefinition } from '@/lib/templates/template-schema';
import { formatPhoneNumber, numberToKorean } from '@/lib/templates/standard-labor-contract';
import { computeQuote, normalizeVatMode, parseQuoteItems, VAT_MODES } from '@/lib/documents/quote-items';

export const QUOTE_TEMPLATE_NAME = '견적서';
export const QUOTE_TEMPLATE_DESCRIPTION = '공급자·품목·부가세 자동 계산 견적서 (회사 직인)';

/** 회사 기본값 — 재직증명서·근로계약서 기본값과 같은 값(그 양식들은 각자 상수를 둔다). 업태·종목 = 사업자등록증 주업종(2026-04-14 발급) */
const COMPANY = {
  name: '주식회사 비엠아이씨앤에스',
  representative: '김동의',
  registrationNo: '263-87-03481',
  address: '서울시 금천구 디지털로10길 78. 813호',
  phone: '010-8490-9271',
  businessType: '정보통신업',
  businessItem: '시스템 소프트웨어 개발 및 공급업',
} as const;

const GROUP_DOC = '견적 정보';
const GROUP_TO = '수신 (견적을 받는 곳)';
const GROUP_SUPPLIER = '공급자 (우리 회사)';
const GROUP_ITEMS = '품목';
const GROUP_TERMS = '조건';

// 숫자 칸 placeholder 에는 숫자 예시를 넣지 않는다(미입력 시 안내문이 값으로 들어가 파생값에 섞이는 것 차단).
// group 순서 = 입력 화면 섹션 순서. quote_items 는 품목 편집기(QuoteItemsEditor)가 JSON 배열로 채운다.
export const QUOTE_FIELDS: TemplateFieldDefinition[] = [
  { key: 'report_title', label: '문서 제목', type: 'text', required: true, defaultValue: '견적서', group: GROUP_DOC },
  { key: 'project_name', label: '건명', type: 'text', required: true, placeholder: '예: 사무용 PC 교체 및 설치', group: GROUP_DOC },
  { key: 'quote_no', label: '견적번호', type: 'text', placeholder: '비워 두면 생성할 때 자동으로 붙습니다', group: GROUP_DOC },
  { key: 'quote_date', label: '견적일자', type: 'date', required: true, defaultValue: '{{report_date}}', group: GROUP_DOC },
  { key: 'valid_period', label: '유효기간', type: 'text', defaultValue: '견적일로부터 30일', group: GROUP_DOC },
  { key: 'recipient_name', label: '수신처(상호 또는 성명)', type: 'text', required: true, placeholder: '예: 주식회사 OOO', group: GROUP_TO },
  { key: 'recipient_contact_person', label: '수신 담당자', type: 'text', placeholder: '예: 홍길동 과장', group: GROUP_TO },
  { key: 'recipient_contact', label: '수신 담당자 연락처', type: 'text', format: 'phone', placeholder: '숫자만 입력', group: GROUP_TO },
  { key: 'author', label: '담당자', type: 'text', autoFill: 'user' },
  { key: 'supplier_name', label: '상호', type: 'text', required: true, defaultValue: COMPANY.name, group: GROUP_SUPPLIER },
  { key: 'business_registration_no', label: '사업자등록번호', type: 'text', defaultValue: COMPANY.registrationNo, group: GROUP_SUPPLIER },
  { key: 'representative_name', label: '대표자', type: 'text', defaultValue: COMPANY.representative, group: GROUP_SUPPLIER },
  { key: 'company_phone', label: '연락처', type: 'text', format: 'phone', defaultValue: COMPANY.phone, group: GROUP_SUPPLIER },
  { key: 'company_address', label: '주소', type: 'textarea', defaultValue: COMPANY.address, group: GROUP_SUPPLIER },
  { key: 'business_type', label: '업태', type: 'text', defaultValue: COMPANY.businessType, group: GROUP_SUPPLIER },
  { key: 'business_item', label: '종목', type: 'text', defaultValue: COMPANY.businessItem, group: GROUP_SUPPLIER },
  { key: 'company_email', label: '이메일(선택)', type: 'text', group: GROUP_SUPPLIER },
  { key: 'vat_mode', label: '부가세', type: 'select', required: true, options: [...VAT_MODES], defaultValue: '별도', group: GROUP_ITEMS },
  { key: 'quote_items', label: '품목', type: 'textarea', group: GROUP_ITEMS },
  { key: 'delivery_terms', label: '납기', type: 'text', placeholder: '예: 발주 후 2주 이내', group: GROUP_TERMS },
  { key: 'payment_terms', label: '결제조건', type: 'text', placeholder: '예: 납품 완료 후 30일 이내 현금 결제', group: GROUP_TERMS },
  { key: 'special_notes', label: '특기사항', type: 'textarea', placeholder: '예: 포함되지 않는 비용, 별도 사항', group: GROUP_TERMS },
];

export const QUOTE_OUTLINE = ['# 견적서', '## 견적 개요', '## 품목 및 금액', '## 견적 조건'].join('\n');

/**
 * 여백 원칙: 블록 간격은 padding 으로만 준다(margin 겹침·앱 전역 리셋 영향 배제).
 * 인쇄(PDF)는 @page 여백이 매 쪽 여백을 만들고, 화면 미리보기는 본문 padding 이 같은 여백을 낸다(품목이 많아 다음 쪽으로 넘어가도 유지).
 */
export const QUOTE_TEMPLATE_HTML = `
<style>
@page{size:A4;margin:18mm 18mm 16mm;}
html,body{margin:0;padding:0;background:#fff;}
.quote{box-sizing:border-box;width:210mm;margin:0 auto;padding:18mm 18mm 16mm;background:#fff;color:#111;font-family:Batang,"AppleMyungjo","Nanum Myeongjo","Noto Serif KR",serif;font-size:3.4mm;line-height:1.5;word-break:keep-all;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.quote *{box-sizing:border-box;margin:0;}
.quote .title{padding:0 0 7mm;text-align:center;font-size:9mm;font-weight:700;letter-spacing:6mm;}
.quote .head{display:grid;grid-template-columns:1fr 100mm;column-gap:5mm;padding:0 0 4mm;break-inside:avoid;page-break-inside:avoid;}
.quote .left{display:flex;flex-direction:column;justify-content:space-between;}
.quote .left .row{display:grid;grid-template-columns:18mm 1fr;padding:0 0 1.6mm;}
.quote .left .k{color:#444;}
.quote .to{padding:2mm 0 3mm;font-size:4.6mm;font-weight:700;}
.quote .to strong{display:inline-block;min-width:52mm;padding:0 2mm 0.5mm;border-bottom:0.3mm solid #333;}
.quote .contact{display:flex;flex-wrap:wrap;column-gap:3mm;}
.quote .msg{padding:2mm 0 0;}
.quote table{width:100%;border-collapse:collapse;table-layout:fixed;}
.quote th,.quote td{border:0.3mm solid #444;padding:1.6mm 2mm;vertical-align:middle;}
.quote th{background:#f1f3f5;font-weight:700;text-align:center;}
.quote .sup .side{background:#f1f3f5;font-weight:700;text-align:center;line-height:1.9;}
.quote .sup th{font-size:3.1mm;padding:1.6mm 1mm;}
.quote .sup td{font-size:3.1mm;}
.quote .sup td.multiline{white-space:pre-wrap;}
.quote .sup td.nowrap{white-space:nowrap;}
.quote .seal{position:relative;padding-right:15mm;}
.quote .seal-text{position:absolute;right:3.5mm;top:50%;transform:translateY(-50%);color:#777;}
.quote .seal-image{position:absolute;right:0.5mm;top:50%;z-index:2;width:14mm;height:14mm;object-fit:contain;transform:translateY(-50%);}
.quote .seal-image[src=""],.quote .seal-image:not([src]){display:none;}
.quote .total{display:grid;grid-template-columns:44mm 1fr;border:0.5mm solid #222;break-inside:avoid;page-break-inside:avoid;}
.quote .total div{padding:3mm 4mm;}
.quote .total .k{background:#f1f3f5;font-weight:700;text-align:center;border-right:0.3mm solid #444;}
.quote .total .k span{display:block;font-weight:400;font-size:3mm;}
.quote .total .v{display:flex;align-items:center;font-size:4.4mm;font-weight:700;letter-spacing:0.3mm;white-space:pre;}
.quote .gap{padding:4mm 0 0;}
.quote .items th,.quote .items td{font-size:3.2mm;}
.quote .items td{height:8mm;}
.quote .items tr{break-inside:avoid;page-break-inside:avoid;}
.quote .items .c{text-align:center;}
.quote .items .r{text-align:right;font-size:3mm;overflow-wrap:anywhere;}
.quote .items th,.quote .items td.r,.quote .items td.c{padding-left:1.2mm;padding-right:1.2mm;}
.quote .items tfoot td{background:#fafbfc;font-weight:700;}
.quote .cond{break-inside:avoid;page-break-inside:avoid;}
.quote .cond th{width:26mm;}
.quote .cond td{white-space:pre-wrap;}
.quote .foot{padding:5mm 0 0;color:#555;font-size:3mm;text-align:center;}
@media print{
  html,body{margin:0!important;padding:0!important;}
  .quote{width:auto;padding:0;}
}
</style>
<article class="quote">
  <h1 class="title">견적서</h1>
  <div class="head">
    <div class="left">
      <div>
        <div class="row"><span class="k">견적번호</span><span>{{quote_no}}</span></div>
        <div class="row"><span class="k">견적일자</span><span>{{quote_date_line}}</span></div>
        <div class="row"><span class="k">건&nbsp;&nbsp;&nbsp;&nbsp;명</span><span>{{project_name}}</span></div>
        <div class="to"><strong>{{recipient_name}}</strong> 귀하</div>
        <div class="row"><span class="k">담당자</span><span class="contact"><span>{{recipient_contact_person}}</span><span>{{recipient_contact_display}}</span></span></div>
      </div>
      <div class="msg">아래와 같이 견적합니다.</div>
    </div>
    <table class="sup">
      <colgroup><col style="width:7mm" /><col style="width:15mm" /><col style="width:32mm" /><col style="width:14mm" /><col /></colgroup>
      <tbody>
        <tr><td class="side" rowspan="6">공<br />급<br />자</td><th>등록번호</th><td colspan="3">{{business_registration_no}}</td></tr>
        <tr><th>상호</th><td>{{supplier_name}}</td><th>대표자</th><td class="seal">{{representative_name}}<span class="seal-text">(인)</span><img class="seal-image" src="{{signature_image_src}}" alt="직인" /></td></tr>
        <tr><th>주소</th><td colspan="3" class="multiline">{{company_address}}</td></tr>
        <tr><th>업태</th><td>{{business_type}}</td><th>종목</th><td>{{business_item}}</td></tr>
        <tr><th>담당자</th><td>{{author}}</td><th>연락처</th><td class="nowrap">{{company_phone_display}}</td></tr>
        <tr><th>이메일</th><td colspan="3">{{company_email}}</td></tr>
      </tbody>
    </table>
  </div>

  <div class="total"><div class="k">합계금액<span>{{quote_total_note}}</span></div><div class="v">{{quote_total_korean}}</div></div>

  <div class="gap"></div>
  <table class="items">
    <colgroup><col style="width:7mm" /><col /><col style="width:22mm" /><col style="width:12mm" /><col style="width:24mm" /><col style="width:28mm" /><col style="width:24mm" /><col style="width:14mm" /></colgroup>
    <thead><tr><th>No</th><th>품명</th><th>규격</th><th>수량</th><th>{{quote_price_head}}</th><th>공급가액</th><th>세액</th><th>비고</th></tr></thead>
    <tbody>
{{quote_items_html}}
    </tbody>
    <tfoot>
      <tr><td colspan="5" class="c">합 계</td><td class="r">{{quote_sum_supply}}</td><td class="r">{{quote_sum_tax}}</td><td></td></tr>
      <tr><td colspan="5" class="c">총 액 (공급가액 + 세액)</td><td colspan="3" class="r">{{quote_sum_total}}</td></tr>
    </tfoot>
  </table>

  <div class="gap"></div>
  <table class="cond">
    <tbody>
      <tr><th>유효기간</th><td>{{valid_period}}</td></tr>
      <tr><th>납기</th><td>{{delivery_terms}}</td></tr>
      <tr><th>결제조건</th><td>{{payment_terms}}</td></tr>
      <tr><th>특기사항</th><td>{{special_notes}}</td></tr>
    </tbody>
  </table>
  <p class="foot">본 견적서는 위 유효기간 내에서만 유효합니다.</p>
</article>
`.trim();

/** 정식 이름과 정확히 같을 때만 — '견적서 검토 보고서' 같은 직접 작성 문서를 양식으로 오판하지 않게 */
export function isQuoteTemplateName(templateName: string | null | undefined) {
  return Boolean(templateName && /^[ \t\n\r\f\v]*견적서[ \t\n\r\f\v]*$/.test(templateName));
}

/** 표가 비어 보이지 않게 채우는 최소 행 수(손으로 써 넣을 자리) */
const MIN_ITEM_ROWS = 5;
const BLANK_DATE_LINE = '            년        월        일';
// '₩'·'￦'는 운영 PDF 내장 폰트(나눔명조·DejaVu 부분)에 없어 빈칸으로 찍힌다(12-03 실측) — 금액은 '원'으로 적는다
/** 계산된 품목이 없을 때 손으로 쓸 합계금액 줄 — PDF·XLSX 공용 */
export const QUOTE_BLANK_TOTAL = '일금                              원정 (                    원)';
const won = (n: number) => n.toLocaleString('en-US');

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * 견적서 표시값 — 미리보기(template-preview)와 생성·다운로드(template-render-data)가 같은 함수를 쓴다.
 * 금액은 입력받지 않고 품목의 수량×단가로만 만든다(품목 금액과 합계 불일치 차단). 계산은 computeQuote 단일 출처.
 * quote_items_html 은 HTML 조각(pdf-renderer 가 이스케이프하지 않는 키) — 사용자 값은 여기서 이스케이프한다.
 */
export function applyQuoteDisplay(replacements: Record<string, string>) {
  if (!Object.prototype.hasOwnProperty.call(replacements, 'quote_items')) return;
  const vatMode = normalizeVatMode(replacements.vat_mode);
  const parsed = parseQuoteItems(replacements.quote_items);
  const quote = computeQuote(parsed.ok ? parsed.rows : [], vatMode);

  const cells = quote.lines.map((line, index) => {
    const qty = line.qty.trim();
    const price = line.price.trim();
    return `<tr><td class="c">${index + 1}</td><td>${escapeHtml(line.name)}</td><td>${escapeHtml(line.spec)}</td>`
      + `<td class="c">${escapeHtml(qty)}</td><td class="r">${escapeHtml(price)}</td>`
      + `<td class="r">${line.supply === null ? '' : won(line.supply)}</td><td class="r">${line.tax === null ? '' : won(line.tax)}</td>`
      + `<td>${escapeHtml(line.note)}</td></tr>`;
  });
  while (cells.length < MIN_ITEM_ROWS) cells.push('<tr><td class="c"></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>');
  replacements.quote_items_html = cells.join('\n');

  replacements.quote_price_head = vatMode === '포함' ? '단가(VAT포함)' : '단가';
  replacements.quote_total_note = vatMode === '면세' ? '(면세)' : '(부가세 포함)';
  replacements.quote_sum_supply = quote.hasAmount ? won(quote.supply) : '';
  replacements.quote_sum_tax = quote.hasAmount ? won(quote.tax) : '';
  replacements.quote_sum_total = quote.hasAmount ? won(quote.total) : '';
  replacements.quote_total_korean = quote.hasAmount && quote.total > 0
    ? `일금 ${numberToKorean(quote.total)}원정 (${won(quote.total)}원)`
    : quote.hasAmount ? '일금 영원정 (0원)' : QUOTE_BLANK_TOTAL;

  replacements.quote_date_line = replacements.quote_date_ko || BLANK_DATE_LINE;
  // 숫자가 없으면(미입력 시 들어온 '숫자만 입력' 안내문 등) 빈칸
  const contact = replacements.recipient_contact ?? '';
  replacements.recipient_contact_display = /[0-9]/.test(contact) ? formatPhoneNumber(contact) : '';
  const phone = replacements.company_phone ?? '';
  replacements.company_phone_display = /[0-9]/.test(phone) ? formatPhoneNumber(phone) : '';
}

export function createQuoteTemplateBundle(): TemplateBundle {
  return {
    version: 1,
    mode: 'html-template',
    layoutHtml: QUOTE_TEMPLATE_HTML,
    outline: QUOTE_OUTLINE,
    fields: QUOTE_FIELDS,
    sections: [],
  };
}
