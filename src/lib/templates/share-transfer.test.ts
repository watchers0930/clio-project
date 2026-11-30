import { test } from "node:test";
import assert from "node:assert/strict";
import { applyShareTransferDisplay, isShareTransferTemplateName } from "./share-transfer";
import { builtinTemplateBundleByExactName } from "./builtin";
import { isCompanyIssuedTemplateName, isPartySignedTemplateName } from "@/lib/settings/company-seal";
import { renderPdf } from "@/lib/renderers/pdf-renderer";
import { isContractTemplate } from "@/lib/contract-fields";
import { resolveDocumentTemplate } from "@/lib/templates/resolve-document-template";
import { composeInputsContent } from "@/lib/documents/embedded-inputs";

const AUTHOR = "data:image/png;base64,QVVUSE9S";

test("총 매매대금은 1주당 매매대금 × 수량으로만 만든다(쉼표 입력 허용)", () => {
  const r: Record<string, string> = { share_quantity: "12,500", price_per_share: "4800", transferee_contact: "01084909271" };
  applyShareTransferDisplay(r);
  assert.equal(r.share_quantity_display, "12,500주");
  assert.equal(r.total_price_display, "60,000,000원 (금 육천만원정)");
  assert.equal(r.transferee_contact_display, "010-8490-9271");
});

test("미입력·안내문은 빈칸 — 날짜는 손으로 쓸 '년 월 일' 칸을 남긴다", () => {
  const r: Record<string, string> = { share_quantity: "숫자만 입력", price_per_share: "", transferee_contact: "숫자만 입력" };
  applyShareTransferDisplay(r);
  assert.equal(r.share_quantity_display, "");
  assert.equal(r.total_price_display, "");
  assert.equal(r.transferee_contact_display, "");
  assert.match(r.closing_date_line, /년\s+월\s+일/);
});

test("주식양수도 키가 없는 다른 양식에는 아무것도 추가하지 않는다", () => {
  const r: Record<string, string> = { salary_amount: "3000000" };
  applyShareTransferDisplay(r);
  assert.deepEqual(Object.keys(r), ["salary_amount"]);
});

test("당사자 서명 문서 — 회사 직인 문서가 아니고, 제목으로 빌트인 양식이 복원된다", () => {
  assert.equal(isShareTransferTemplateName("주식양수도계약서 (2026-11-30 생성)"), true);
  assert.equal(isPartySignedTemplateName("주식양수도계약서"), true);
  assert.equal(isCompanyIssuedTemplateName("주식양수도계약서"), false);
  assert.equal(isPartySignedTemplateName("표준근로계약서"), false);
  // 생성 문서는 저장된 양식명으로 판정(제목은 양식명 없는 옛 문서에만)
  const resolved = resolveDocumentTemplate({ title: "주식양수도계약서 (2026-11-30 생성)", template_id: null, content: composeInputsContent("본문", { __template_name: "주식양수도계약서" }) });
  assert.equal(resolved.kind === "builtin" ? resolved.name : null, "주식양수도계약서");
  assert.equal(builtinTemplateBundleByExactName("주식양수도계약서 (2026-11-30 생성)"), null, "정확 일치만 — 제목으로 번들을 찾지 않는다");
});

test("PDF 양식 — 계약서와 별지 요청서가 함께 나오고 작성자 서명 이미지는 들어가지 않는다", async () => {
  const builtin = builtinTemplateBundleByExactName("주식양수도계약서")!;
  const out = await renderPdf("", "주식양수도계약서", undefined, {
    templateBundle: builtin.bundle,
    templateName: builtin.name,
    documentInputs: {
      transferor_name: "홍길동", transferee_name: "김철수", company_name: "주식회사 테스트",
      share_class: "보통주", share_quantity: "100", price_per_share: "10000",
      signature_image_src: AUTHOR, employee_signature_src: AUTHOR,
    },
  });
  const html = out.buffer.toString("utf-8");
  assert.ok(html.includes("주식 명의개서 요청서"));
  assert.ok(html.includes("1,000,000원 (금 일백만원정)") || html.includes("1,000,000원"));
  assert.ok(!html.includes(AUTHOR), "작성자 서명이 문서에 들어가면 안 된다");
  assert.ok(!html.includes("숫자만 입력"), "입력칸 안내문이 문서에 새면 안 된다");
});

test("숫자·쉼표가 아닌 수량·금액은 이어 붙이지 않고 빈칸 — 틀린 금액을 찍지 않는다", () => {
  for (const bad of ["1,000주 (10%)", "1.5", "-100", "0"]) {
    const r: Record<string, string> = { share_quantity: bad, price_per_share: "5000" };
    applyShareTransferDisplay(r);
    assert.equal(r.share_quantity_display, "", bad);
    assert.equal(r.total_price_display, "", bad);
  }
});

test("빌트인 A4 계약서는 구조화 계약서(HWPX 강제) 경로가 아니다 — 다른 계약서 판정은 그대로", () => {
  assert.equal(isContractTemplate("주식양수도계약서"), false);
  assert.equal(isContractTemplate("표준근로계약서"), false);
  assert.equal(isContractTemplate("시스템구축계약서"), true);
  assert.equal(isContractTemplate("용역 계약"), true);
  assert.equal(isShareTransferTemplateName("주식양수도 검토 보고서"), false);
});

test("PDF 전용 양식 — 재직증명서·주식양수도계약서는 화면 출력 포맷이 PDF 하나뿐, 다른 양식은 그대로", async () => {
  const { isPdfOnlyTemplateName } = await import("./output-format-rules");
  const { getAllowedOutputFormats } = await import("@/components/documents/document-output-formats");
  assert.equal(isPdfOnlyTemplateName("주식양수도계약서"), true);
  assert.equal(isPdfOnlyTemplateName("재직증명서"), true);
  assert.equal(isPdfOnlyTemplateName("표준근로계약서"), false);
  assert.deepEqual(getAllowedOutputFormats(null, false, "html-template", "주식양수도계약서"), ["pdf"]);
  assert.deepEqual(getAllowedOutputFormats(null, false, "html-template", "표준근로계약서"), ["docx", "pdf"]);
});

test("입력 화면 섹션 — 문서 정보·양도인·양수인·주식과 대금·요청서 순서로 묶이고, group 없는 양식은 한 덩어리", async () => {
  const { groupTemplateFields } = await import("@/components/documents/template-field-sections");
  const { SHARE_TRANSFER_FIELDS } = await import("./share-transfer");
  const groups = groupTemplateFields(SHARE_TRANSFER_FIELDS);
  assert.deepEqual(groups.map((g) => g.name), ["문서 정보", "양도인 (주식을 넘기는 분)", "양수인 (주식을 받는 분)", "양도 주식과 대금", "명의개서 요청서"]);
  assert.ok(groups[1].fields.every((f) => f.key.startsWith("transferor_")));
  assert.ok(groups[2].fields.every((f) => f.key.startsWith("transferee_")));
  const labor = builtinTemplateBundleByExactName("표준근로계약서")!;
  assert.deepEqual(groupTemplateFields(labor.bundle.fields).map((g) => g.name), [""]);
});
