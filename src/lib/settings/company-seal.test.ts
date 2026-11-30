import { test } from "node:test";
import assert from "node:assert/strict";
import { isCompanyIssuedTemplateName, pickSignatureSlotImage } from "./company-seal";
import { composeTemplateInputs } from "@/lib/documents/template-render-inputs";
import { renderPdf } from "@/lib/renderers/pdf-renderer";
import { resolveBuiltinTemplateBundle } from "@/lib/templates/builtin";
import { resolveDocumentTemplate } from "@/lib/templates/resolve-document-template";
import { DEFAULT_THEME } from "@/lib/renderers/types";

const SEAL = "data:image/png;base64,U0VBTA==";
const AUTHOR = "data:image/png;base64,QVVUSE9S";

test("회사 발급 문서는 직인만 — 직인이 없어도 작성자 서명으로 대신하지 않는다", () => {
  assert.equal(isCompanyIssuedTemplateName("표준근로계약서"), true);
  assert.equal(isCompanyIssuedTemplateName("재직증명서"), true);
  assert.equal(isCompanyIssuedTemplateName("휴가원"), false);
  assert.equal(pickSignatureSlotImage(true, SEAL, AUTHOR), SEAL);
  assert.equal(pickSignatureSlotImage(true, null, AUTHOR), null);
  assert.equal(pickSignatureSlotImage(false, SEAL, AUTHOR), AUTHOR);
});

test("재직증명서 최신 입력값 미리보기 — 직인 자리에 회사 직인(예전엔 빈칸)", async () => {
  const doc = { title: "재직증명서 (2026-11-18 생성)", content: "# 재직증명서", template_id: null,
    input_values: { __template_name: "재직증명서", employee_name: "박세영" } };
  const resolved = resolveDocumentTemplate(doc);
  assert.equal(resolved.kind, "builtin");
  if (resolved.kind !== "builtin") return;
  const bundle = resolveBuiltinTemplateBundle(resolved.id)!;
  const out = await renderPdf("# 재직증명서", doc.title, DEFAULT_THEME, {
    templateBundle: bundle.bundle, templateName: bundle.name,
    documentInputs: composeTemplateInputs({
      inputs: doc.input_values, isBuiltin: true, signerName: "박세영",
      companyIssued: isCompanyIssuedTemplateName(resolved.name), companySealSrc: SEAL, personalSignatureSrc: AUTHOR,
      companyLogoSrc: "", companyLogoPatternSize: "",
    }),
  });
  const html = out.buffer.toString("utf-8");
  assert.ok(html.includes(SEAL), "직인 표시");
  assert.ok(!html.includes(AUTHOR), "작성자 서명은 직인 자리에 넣지 않는다");
});

test("빌트인 렌더 입력값 — 입력값 편집으로 고친 작성자를 지키고, 그 밖 문서는 문서 작성자 이름", () => {
  const base = { signerName: "작성자", companyIssued: false, companySealSrc: "", personalSignatureSrc: AUTHOR, companyLogoSrc: "", companyLogoPatternSize: "" };
  assert.equal(composeTemplateInputs({ ...base, inputs: { author: "고친 이름" }, isBuiltin: true }).author, "고친 이름");
  assert.equal(composeTemplateInputs({ ...base, inputs: { author: " " }, isBuiltin: true }).author, "작성자");
  assert.equal(composeTemplateInputs({ ...base, inputs: { author: "고친 이름" }, isBuiltin: false }).author, "작성자");
  assert.equal(composeTemplateInputs({ ...base, inputs: {}, isBuiltin: false }).signature_image_src, AUTHOR);
});
