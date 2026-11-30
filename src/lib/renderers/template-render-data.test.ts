import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTemplateRenderData } from "./template-render-data";
import { resolveBuiltinTemplateBundleByName } from "@/lib/templates/builtin";

test("미입력 칸에 입력 안내문(placeholder)을 값으로 넣지 않는다 — 기본값만 쓴다", () => {
  const b = resolveBuiltinTemplateBundleByName("표준근로계약서")!;
  const { replacements } = buildTemplateRenderData({
    markdown: "", title: "표준근로계약서", templateBundle: b.bundle,
    documentInputs: { employee_name: "홍길동" },
  });
  // 연락처·임금 안내문의 예시 숫자가 파생값(하이픈·한글 금액)으로 인쇄되던 결함
  assert.equal(replacements.employee_contact_display, "");
  assert.equal(replacements.salary_amount_display, "");
  assert.equal(replacements.work_place, "");
  // 기본값(defaultValue)은 그대로
  assert.equal(replacements.pay_date, "매월 25일");
  assert.equal(replacements.employee_name, "홍길동");
});
