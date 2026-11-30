import type { TemplateBundle, TemplateFieldDefinition } from '@/lib/templates/template-schema';
import { formatSalaryAmount, formatPhoneNumber } from '@/lib/templates/standard-labor-contract';

export const SHARE_TRANSFER_TEMPLATE_NAME = '주식양수도계약서';
export const SHARE_TRANSFER_TEMPLATE_DESCRIPTION = '비상장 주식 유상 양도 계약서 + 별지 주식 명의개서 요청서';

const GROUP_DOC = '문서 정보';
const GROUP_TRANSFEROR = '양도인 (주식을 넘기는 분)';
const GROUP_TRANSFEREE = '양수인 (주식을 받는 분)';
const GROUP_SHARES = '양도 주식과 대금';
const GROUP_REQUEST = '명의개서 요청서';

// 숫자 칸 placeholder에는 숫자 예시를 넣지 않는다(안내문이 파생값으로 계산되는 것을 이중으로 막음).
// group 순서 = 입력 화면 섹션 순서
export const SHARE_TRANSFER_FIELDS: TemplateFieldDefinition[] = [
  { key: 'report_title', label: '문서 제목', type: 'text', required: true, defaultValue: '주식양수도계약서', group: GROUP_DOC },
  { key: 'contract_date', label: '계약 체결일', type: 'date', required: true, defaultValue: '{{report_date}}', group: GROUP_DOC },
  { key: 'transferor_name', label: '양도인 성명 또는 상호', type: 'text', required: true, placeholder: '예: 홍길동', group: GROUP_TRANSFEROR },
  { key: 'transferor_representative', label: '양도인 대표자(법인인 경우)', type: 'text', group: GROUP_TRANSFEROR },
  { key: 'transferor_address', label: '양도인 주소', type: 'textarea', placeholder: '예: 서울특별시 ...', group: GROUP_TRANSFEROR },
  { key: 'transferee_name', label: '양수인 성명 또는 상호', type: 'text', required: true, placeholder: '예: 김철수', group: GROUP_TRANSFEREE },
  { key: 'transferee_representative', label: '양수인 대표자(법인인 경우)', type: 'text', group: GROUP_TRANSFEREE },
  { key: 'transferee_address', label: '양수인 주소', type: 'textarea', placeholder: '예: 서울특별시 ...', group: GROUP_TRANSFEREE },
  { key: 'transferee_contact', label: '양수인 연락처', type: 'text', format: 'phone', placeholder: '숫자만 입력', group: GROUP_TRANSFEREE },
  { key: 'company_name', label: '발행회사(등기상 상호)', type: 'text', required: true, placeholder: '예: 주식회사 OOO', group: GROUP_SHARES },
  { key: 'share_class', label: '주식의 종류', type: 'select', required: true, options: ['보통주', '우선주'], defaultValue: '보통주', group: GROUP_SHARES },
  { key: 'share_quantity', label: '주식 수량(주)', type: 'text', required: true, format: 'integer', placeholder: '숫자만 입력', group: GROUP_SHARES },
  { key: 'price_per_share', label: '1주당 매매대금', type: 'text', required: true, format: 'currency', placeholder: '숫자만 입력', group: GROUP_SHARES },
  { key: 'closing_date', label: '거래종결 예정일(양도일)', type: 'date', required: true, group: GROUP_SHARES },
  { key: 'request_date', label: '명의개서 요청일(비워 두면 빈칸)', type: 'date', group: GROUP_REQUEST },
];

export const SHARE_TRANSFER_OUTLINE = [
  '# 주식양수도계약서',
  '## 양도 대상과 매매대금',
  '## 거래종결 조건과 이전 절차',
  '## 별지 주식 명의개서 요청서',
].join('\n');

/**
 * 여백 원칙: 블록 간격은 padding 으로만 준다(margin 겹침·리셋 영향 배제).
 * 인쇄(PDF)는 @page 여백이 매 쪽 위아래·좌우 여백을 만들고, 화면 미리보기는 본문 padding 이 같은 여백을 낸다.
 * 내용이 다음 쪽으로 넘어가도 @page 여백이 있어 종이 끝에 붙지 않는다.
 */
export const SHARE_TRANSFER_TEMPLATE_HTML = `
<style>
@page{size:A4;margin:20mm 20mm 18mm;}
html,body{margin:0;padding:0;background:#fff;}
.share-transfer{box-sizing:border-box;width:210mm;margin:0 auto;padding:20mm 20mm 18mm;background:#fff;color:#111;font-family:Batang,"AppleMyungjo","Nanum Myeongjo","Noto Serif KR",serif;font-size:3.5mm;line-height:1.7;letter-spacing:-0.1px;word-break:keep-all;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.share-transfer *{box-sizing:border-box;margin:0;}
.share-transfer .title{padding:0 0 8mm;text-align:center;font-size:7.5mm;font-weight:700;letter-spacing:1.5mm;}
.share-transfer .block{padding:0 0 5mm;}
.share-transfer .art{padding:0 0 4.5mm;break-inside:avoid;page-break-inside:avoid;}
.share-transfer .art-title{padding:0 0 1.5mm;font-weight:700;}
.share-transfer .clause{padding:0 0 1.2mm 4mm;text-indent:-4mm;}
.share-transfer .clause:last-child{padding-bottom:0;}
.share-transfer table{width:100%;border-collapse:collapse;table-layout:fixed;}
.share-transfer th,.share-transfer td{border:0.3mm solid #444;padding:2.2mm 3mm;vertical-align:middle;text-align:left;font-size:3.4mm;line-height:1.6;}
.share-transfer th{background:#f3f4f6;font-weight:700;text-align:center;}
.share-transfer td.multiline{white-space:pre-wrap;}
.share-transfer td.keep-space{white-space:pre;}
.share-transfer .table-gap{padding:1mm 0 3mm;}
.share-transfer .note{color:#555;font-size:3.1mm;}
.share-transfer .sign-date{padding:5mm 0 6mm;text-align:center;letter-spacing:0.5mm;white-space:pre;}
.share-transfer .sign{break-inside:avoid;page-break-inside:avoid;}
.share-transfer .sign-line{display:grid;grid-template-columns:18mm 1fr 30mm;column-gap:4mm;align-items:end;padding:0 0 5mm;}
.share-transfer .sign-role{font-weight:700;}
.share-transfer .sign-name{min-height:7mm;padding:0 2mm 1mm;border-bottom:0.3mm solid #444;}
.share-transfer .sign-seal{color:#555;text-align:right;}
.share-transfer .request{break-before:page;page-break-before:always;}
.share-transfer .recipient{padding:0 0 6mm;font-size:3.8mm;}
.share-transfer .recipient strong{display:inline-block;min-width:70mm;padding:0 3mm 0.5mm;border-bottom:0.3mm solid #444;text-align:center;}
.share-transfer .recipient span{padding:0 3mm 0 0;}
.share-transfer .attach{padding:0 0 0 4mm;}
.share-transfer .attach > div{padding:0 0 1mm;}
.share-transfer .guide strong{padding:0 2mm 0 0;}
.share-transfer .guide{padding:3mm 4mm;border:0.3mm solid #999;background:#fafafa;font-size:3.2mm;line-height:1.65;}
@media screen{
  .share-transfer .request{padding-top:20mm;border-top:0.3mm dashed #bbb;}
  .share-transfer .page1{padding-bottom:12mm;}
}
@media print{
  html,body{margin:0!important;padding:0!important;}
  .share-transfer{width:auto;padding:0;}
}
</style>
<article class="share-transfer">
  <section class="page1">
    <h1 class="title">{{report_title}}</h1>

    <p class="block">양도인과 양수인은 아래 주식의 유상 양도에 관하여 다음과 같이 계약을 체결한다.</p>

    <div class="block">
      <table>
        <colgroup><col style="width:17mm" /><col style="width:42mm" /><col /><col style="width:32mm" /></colgroup>
        <tr><th>구분</th><th>성명 또는 상호</th><th>주소</th><th>대표자<br />(법인인 경우)</th></tr>
        <tr><th>양도인</th><td>{{transferor_name}}</td><td class="multiline">{{transferor_address}}</td><td>{{transferor_representative}}</td></tr>
        <tr><th>양수인</th><td>{{transferee_name}}</td><td class="multiline">{{transferee_address}}</td><td>{{transferee_representative}}</td></tr>
      </table>
    </div>

    <div class="art">
      <div class="art-title">제1조 (양도 대상과 매매대금)</div>
      <p class="clause">① 양도 대상 주식과 매매대금은 다음과 같다.</p>
      <div class="table-gap">
        <table>
          <colgroup><col style="width:42mm" /><col /></colgroup>
          <tr><th>발행회사(등기상 상호)</th><td>{{company_name}}</td></tr>
          <tr><th>주식의 종류 및 수량</th><td>{{share_class}} {{share_quantity_display}}</td></tr>
          <tr><th>1주당 매매대금</th><td>{{price_per_share_display}}</td></tr>
          <tr><th>총 매매대금</th><td>{{total_price_display}}</td></tr>
          <tr><th>거래종결 예정일</th><td class="keep-space">{{closing_date_line}}</td></tr>
          <tr><th>지급 방법</th><td>양도인이 서면으로 지정한 양도인 명의 계좌에 원화로 이체</td></tr>
        </table>
      </div>
      <p class="clause">② 총 매매대금은 1주당 매매대금에 양도 대상 주식의 수량을 곱한 금액으로 한다.</p>
    </div>

    <div class="art">
      <div class="art-title">제2조 (거래종결의 조건)</div>
      <p class="clause">① 정관에 따라 양도 승인이 필요한 경우 양도인은 거래종결 전에 필요한 승인을 받아 그 증빙을 양수인에게 제공한다.</p>
      <p class="clause">② 양도인은 대상 주식을 적법하게 보유하고, 거래종결 시 대상 주식에 질권, 압류 등 제3자의 권리나 처분 제한이 없음을 보증한다. 당사자는 정관 및 적용되는 주주 간 계약을 확인하고 각자 이행해야 할 사전 절차를 완료한다.</p>
      <p class="clause">③ 주권이 발행되지 않은 경우 당사자는 회사 성립일 또는 해당 신주의 납입기일부터 6개월이 경과했는지 확인한다. 회사에 대하여 양도의 효력을 갖추기 위한 요건이 충족되지 않은 경우, 당사자는 그 요건을 충족한 뒤 거래를 종결한다.</p>
    </div>

    <div class="art">
      <div class="art-title">제3조 (대금 지급 및 주식 이전)</div>
      <p class="clause">① 양수인은 거래종결일에 총 매매대금을 지급하고, 양도인은 그 지급과 동시에 주권이 발행된 경우 해당 주권 원본을 양수인에게 교부한다.</p>
      <p class="clause">② 주권이 발행되지 않은 경우 양도인은 거래종결 후 지체 없이 확정일자 있는 증서(내용증명 우편 등)로 회사에 양도 사실을 통지하고, 그 사본을 양수인에게 제공한다.</p>
      <p class="clause">③ 당사자는 전 각 항의 절차를 이행한 뒤 회사에 명의개서를 요청하고, 명의개서에 필요한 서류를 제공하는 데 협조한다.</p>
    </div>

    <div class="art">
      <div class="art-title">제4조 (거래종결일 변경 및 계약 해제)</div>
      <p class="clause">① 거래종결 예정일까지 제2조의 조건이 충족되지 않으면 당사자는 서면으로 거래종결일을 변경할 수 있다. 변경에 합의하지 못한 경우, 조건 미충족에 책임이 없는 당사자는 상대방에게 서면으로 통지해 계약을 해제할 수 있다.</p>
      <p class="clause">② 일방이 계약상 의무를 위반하고 상대방이 서면으로 정한 상당한 기간 안에 이를 시정하지 않으면, 상대방은 서면으로 계약을 해제할 수 있다.</p>
      <p class="clause">③ 계약이 해제되면 당사자는 이미 받은 매매대금, 주권 등을 반환하고, 명의개서를 한 경우 원상회복에 협조한다. 손해배상 청구는 관계 법령에 따른다.</p>
    </div>

    <div class="art">
      <div class="art-title">제5조 (세금 및 비용)</div>
      <p class="clause">① 이 거래에 따른 증권거래세와 양도소득세(양도인이 법인인 경우 법인세)의 신고 및 납부는 양도인이 관계 법령에 따라 이행한다.</p>
      <p class="clause">② 주식 취득에 따라 양수인에게 부과되는 세금(과점주주 간주취득세 등)은 양수인이 관계 법령에 따라 신고·납부한다.</p>
      <p class="clause">③ 각 당사자가 직접 의뢰하거나 지출한 비용은 해당 당사자가 부담한다.</p>
    </div>

    <div class="art">
      <div class="art-title">제6조 (준거법 및 분쟁 해결)</div>
      <p class="clause">이 계약은 대한민국 법률에 따른다. 분쟁이 발생하면 당사자는 협의하여 해결하고, 협의로 해결되지 않으면 민사소송법에 따른 관할법원에 소를 제기할 수 있다.</p>
    </div>

    <div class="sign">
      <p>당사자는 이 계약서 2부를 작성하여 각각 서명 또는 날인하고 1부씩 보관한다.</p>
      <p class="sign-date">{{contract_date_line}}</p>
      <div class="sign-line"><span class="sign-role">양도인</span><span class="sign-name">{{transferor_name}}</span><span class="sign-seal">(서명 또는 인)</span></div>
      <div class="sign-line"><span class="sign-role">양수인</span><span class="sign-name">{{transferee_name}}</span><span class="sign-seal">(서명 또는 인)</span></div>
    </div>
  </section>

  <section class="request">
    <h1 class="title">주식 명의개서 요청서</h1>
    <p class="recipient"><span>수신</span><strong>{{company_name}}</strong> 귀중</p>

    <p class="block">양도인과 양수인은 아래 주식의 양도 사실을 회사에 통지합니다. 양수인의 성명 또는 상호와 주소를 주주명부에 기재하고, 해당 주식의 보유 수량을 반영해 주시기 바랍니다.</p>

    <div class="block">
      <table>
        <colgroup><col style="width:17mm" /><col style="width:42mm" /><col /><col style="width:32mm" /></colgroup>
        <tr><th>구분</th><th>성명 또는 상호</th><th>주소</th><th>대표자<br />(법인인 경우)</th></tr>
        <tr><th>양도인</th><td>{{transferor_name}}</td><td class="multiline">{{transferor_address}}</td><td>{{transferor_representative}}</td></tr>
        <tr><th>양수인</th><td>{{transferee_name}}</td><td class="multiline">{{transferee_address}}</td><td>{{transferee_representative}}</td></tr>
      </table>
    </div>

    <div class="block">
      <table>
        <colgroup><col style="width:42mm" /><col /></colgroup>
        <tr><th>대상 주식</th><td>{{share_class}} {{share_quantity_display}}</td></tr>
        <tr><th>계약 체결일</th><td class="keep-space">{{contract_date_line}}</td></tr>
        <tr><th>양도일</th><td class="keep-space">{{closing_date_line}}</td></tr>
        <tr><th>양수인 연락처</th><td>{{transferee_contact_display}}</td></tr>
      </table>
    </div>

    <div class="block">
      <div class="art-title">첨부 서류</div>
      <div class="attach">
        <div>1. 주식양수도계약서 사본</div>
        <div>2. 주권 원본 또는 회사가 요청하는 주권 관련 서류 (해당 시)</div>
        <div>3. 양도 승인 증빙 또는 대리권 증빙 (해당 시)</div>
        <div>4. 신분증 사본 (회사가 요청하는 경우)</div>
      </div>
    </div>

    <div class="block">
      <div class="guide"><strong>안내</strong> 주권이 발행되지 않은 주식은 양도인이 확정일자 있는 증서로 회사에 통지해야 회사 외의 제3자에게도 양도를 주장할 수 있습니다. 이 요청서를 내용증명 우편으로 보내거나 확정일자를 받아 제출하면 그 통지로 쓸 수 있습니다.</div>
    </div>

    <div class="sign">
      <p class="sign-date">{{request_date_line}}</p>
      <div class="sign-line"><span class="sign-role">양도인</span><span class="sign-name">{{transferor_name}}</span><span class="sign-seal">(서명 또는 인)</span></div>
      <div class="sign-line"><span class="sign-role">양수인</span><span class="sign-name">{{transferee_name}}</span><span class="sign-seal">(서명 또는 인)</span></div>
    </div>
  </section>
</article>
`.trim();

export function isShareTransferTemplateName(templateName: string | null | undefined) {
  return Boolean(templateName && /주식\s*양수도\s*계약서/.test(templateName));
}

const BLANK_DATE_LINE = '            년        월        일';

/** 숫자·쉼표만으로 된 값만 인정한다 — '1,000주 (10%)'·'1.5'·'-100' 같은 값을 숫자만 이어 붙여 틀린 수량·금액을 찍지 않도록 빈칸 처리 */
function positiveInteger(raw: string | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  if (!/^[0-9][0-9,]*$/.test(trimmed)) return null;
  const digits = trimmed.replace(/,/g, '');
  const num = Number(digits);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/**
 * 주식양수도 표시값 — 미리보기(template-preview)와 생성·다운로드(template-render-data)가 같은 함수를 쓴다.
 * 총 매매대금은 입력받지 않고 1주당 매매대금 × 수량으로만 만든다(두 금액 불일치 차단).
 * 날짜를 비우면 손으로 쓸 수 있게 '년 월 일' 빈칸을 남긴다.
 */
export function applyShareTransferDisplay(replacements: Record<string, string>) {
  if (!Object.prototype.hasOwnProperty.call(replacements, 'share_quantity')) return;
  const quantity = positiveInteger(replacements.share_quantity);
  const price = positiveInteger(replacements.price_per_share);
  replacements.share_quantity_display = quantity ? `${quantity.toLocaleString('en-US')}주` : '';
  replacements.price_per_share_display = price ? formatSalaryAmount(String(price)) : '';
  const total = quantity && price ? quantity * price : null;
  replacements.total_price_display = total && Number.isSafeInteger(total) ? formatSalaryAmount(String(total)) : '';
  // 숫자가 없으면(미입력 시 들어온 placeholder 안내문 등) 빈칸으로 둔다
  const contact = replacements.transferee_contact ?? '';
  replacements.transferee_contact_display = /[0-9]/.test(contact) ? formatPhoneNumber(contact) : '';
  replacements.contract_date_line = replacements.contract_date_ko || BLANK_DATE_LINE;
  replacements.closing_date_line = replacements.closing_date_ko || BLANK_DATE_LINE;
  replacements.request_date_line = replacements.request_date_ko || BLANK_DATE_LINE;
}

export function createShareTransferTemplateBundle(): TemplateBundle {
  return {
    version: 1,
    mode: 'html-template',
    layoutHtml: SHARE_TRANSFER_TEMPLATE_HTML,
    outline: SHARE_TRANSFER_OUTLINE,
    fields: SHARE_TRANSFER_FIELDS,
    sections: [],
  };
}
