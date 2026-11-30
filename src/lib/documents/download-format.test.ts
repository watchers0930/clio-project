import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDownloadFormat, storageExtOf } from "./download-format";

test("형식 미지정은 거부하지 않는다 — 버전 목록·검색 결과 링크 호환", () => {
  assert.deepEqual(parseDownloadFormat(null), { ok: true, format: null });
  assert.deepEqual(parseDownloadFormat(""), { ok: true, format: null });
});

test("허용 형식은 그대로", () => {
  for (const f of ["pdf", "docx", "hwpx", "xlsx", "pptx"] as const) {
    assert.deepEqual(parseDownloadFormat(f), { ok: true, format: f });
  }
});

test("목록 밖 값은 다른 형식으로 바꾸지 않고 거부한다", () => {
  assert.deepEqual(parseDownloadFormat("exe"), { ok: false });
  assert.deepEqual(parseDownloadFormat("../etc"), { ok: false });
  assert.deepEqual(parseDownloadFormat("PDF"), { ok: false });
  assert.deepEqual(parseDownloadFormat("html"), { ok: false });
});

test("저장 경로 확장자 — 소문자, 경로는 노출하지 않음", () => {
  assert.equal(storageExtOf("generated/u/abc.HTML"), "html");
  assert.equal(storageExtOf("generated/u/abc.docx"), "docx");
  assert.equal(storageExtOf(null), null);
  assert.equal(storageExtOf("generated/u/noext"), null);
  assert.equal(storageExtOf("generated/u.dir/noext"), null);
  assert.equal(storageExtOf("generated/u/.hidden"), null);
});
