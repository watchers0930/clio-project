import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDocumentTemplate, type ResolvedDocumentTemplate } from './resolve-document-template';
import { allowedDownloadFormats, defaultDownloadFormat, downloadFormatRejection, type DownloadFormatFacts } from './output-format-rules';
import { planDownload } from '@/app/api/documents/[id]/download/download-plan';
import { preserveServerOwnedInputs, serverTemplateNameFor, withServerTemplateName } from '@/lib/documents/embedded-inputs';
import { buildDocumentInsertPayload } from '@/lib/generation/context';
import { approvalDepthFor, requiresLeaveLinkage } from '@/lib/approval/approval-template-rules';
import { resolveDocumentInputForm } from '@/lib/documents/resolve-input-form';
import { validateDocumentInputs } from '@/lib/documents/input-validation';

const builtin = (title: string, name: string) => resolveDocumentTemplate({ title, template_id: null, input_values: { __template_name: name } });
const CUSTOM: ResolvedDocumentTemplate = { kind: 'custom', templateId: '11111111-1111-4111-8111-111111111111' };
const NONE: ResolvedDocumentTemplate = { kind: 'none', reason: 'no-inputs' };
const facts = (resolved: ResolvedDocumentTemplate, over: Partial<DownloadFormatFacts> = {}): DownloadFormatFacts =>
  ({ resolved, templateName: null, storageExt: null, isLabelContent: false, ...over });

// ── F1-R5: 양식명 서버 소유 ──
test('양식명 보존 — 바꾼 값은 원래 값으로, 없던 키 추가는 제거, 칸 비우기는 이름 유지', () => {
  assert.deepEqual(preserveServerOwnedInputs({ __template_name: '주간업무', a: '1' }, { __template_name: '휴가원', a: '2' }), { __template_name: '주간업무', a: '2' });
  assert.deepEqual(preserveServerOwnedInputs(null, { __template_name: '휴가원', a: '2' }), { a: '2' });
  assert.deepEqual(preserveServerOwnedInputs({ a: '1' }, { __template_name: '휴가원' }), {});
  assert.deepEqual(preserveServerOwnedInputs({ __template_name: '품의서' }, {}), { __template_name: '품의서' });
});

test('INSERT 경계 — 클라이언트 본문 주석의 양식명은 서버 값으로 덮이거나 지워진다(POST 위조)', () => {
  const forged = `<!--DOCUMENT_INPUTS:${JSON.stringify({ __template_name: '휴가원', memo: 'x' })}-->\n본문`;
  const base = { title: 't', content: forged, status: 'draft', createdBy: 'u' };
  assert.deepEqual(buildDocumentInsertPayload({ ...base, serverTemplateName: '주간업무' }).input_values, { __template_name: '주간업무', memo: 'x' });
  assert.deepEqual(buildDocumentInsertPayload({ ...base, serverTemplateName: null }).input_values, { memo: 'x' });
  assert.deepEqual(buildDocumentInsertPayload({ ...base }).input_values, { __template_name: '휴가원', memo: 'x' }, 'undefined = 그대로(버전 복사)');
  assert.equal(withServerTemplateName(undefined, null), undefined);
  assert.equal(serverTemplateNameFor('11111111-1111-4111-8111-111111111111', '휴가원'), null);
  assert.equal(serverTemplateNameFor('__builtin_leave_application__', '휴가원'), '휴가원');
});

// ── 결재 규칙 ──
test('휴가 연결 요구 — 정식 휴가원만, 제목만 휴가원인 직접 작성 문서는 요구 안 함', () => {
  assert.equal(requiresLeaveLinkage(builtin('x', '휴가원'), null), true);
  assert.equal(requiresLeaveLinkage(resolveDocumentTemplate({ title: '휴가원 계획', template_id: null, content: '본문' }), null), false);
  assert.equal(requiresLeaveLinkage(builtin('휴가원', '직접 작성 문서'), null), false);
  assert.equal(requiresLeaveLinkage(CUSTOM, '휴가원(사내)'), true);
  assert.equal(requiresLeaveLinkage(CUSTOM, '회의록'), false);
});

test('결재 깊이 — 미리보기·상신·휴가 상신이 같은 표로 같은 값', () => {
  const depth = (resolved: ResolvedDocumentTemplate, dbTemplateName: string | null, dbTemplateDepth: number | null, leaveLinked = false) =>
    approvalDepthFor({ resolved, dbTemplateName, dbTemplateDepth, leaveLinked });
  assert.equal(depth(builtin('x', '품의서'), null, null), 3);
  assert.equal(depth(builtin('x', '주간업무'), null, null), 3);
  assert.equal(depth(builtin('x', '재직증명서'), null, null), 2);
  assert.equal(depth(CUSTOM, '회의록', null), 3, '회의록 DB 템플릿(approval_depth null) → 3');
  assert.equal(depth(CUSTOM, '회의록', 2), 2, '설정값 우선');
  assert.equal(depth(CUSTOM, '보고서', 4), 4);
  assert.equal(depth(CUSTOM, '보고서', 0), 2);
  assert.equal(depth(NONE, null, null), 2, "제목 '품의서'인 직접 작성 문서는 3단계가 아니다");
  assert.equal(depth(builtin('x', '휴가원'), null, null, true), 3);
  assert.equal(depth(CUSTOM, '휴가원', 2, true), 2);
});

// ── F3: 입력값 편집 대상·서버 검증 ──
const stamped = (inputs: Record<string, string>) => `<!--DOCUMENT_INPUTS:${JSON.stringify(inputs)}-->\n본문`;

test('근로계약서·주식양수도도 입력값 편집 대상, 품의서·커스텀은 아님', () => {
  for (const [name, kind] of [['표준근로계약서', 'standard-labor-contract'], ['주식양수도계약서', 'share-transfer'], ['휴가원', 'leave']] as const) {
    const r = resolveDocumentInputForm({ title: '아무 제목', templateId: null, content: stamped({ __template_name: name }) });
    assert.equal(r.ok && r.form.kind, kind, name);
  }
  assert.deepEqual(resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '품의서' }) }), { ok: false, reason: 'not-target' });
  assert.deepEqual(resolveDocumentInputForm({ title: '휴가원', templateId: CUSTOM.kind === 'custom' ? CUSTOM.templateId : null, content: stamped({ a: 'b' }) }), { ok: false, reason: 'not-target' });
  assert.deepEqual(resolveDocumentInputForm({ title: '휴가원', templateId: null, content: '본문' }), { ok: false, reason: 'no-inputs' });
  assert.deepEqual(resolveDocumentInputForm({ title: '휴가원', templateId: null, content: '<!--DOCUMENT_INPUTS:{bad-->\n본문' }), { ok: false, reason: 'parse-error' });
  // 서버 행: 칸에만 값이 있어도 대상
  const server = resolveDocumentInputForm({ title: 'x', templateId: null, content: '본문', input_values: { __template_name: '업무일지' } });
  assert.equal(server.ok && server.form.kind, 'worklog');
});

test('입력값 검증 — 필수 누락·금액·정수·연락처·선택지·체크박스·주간업무 손상', () => {
  const contract = resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '표준근로계약서' }) });
  assert.ok(contract.ok);
  if (!contract.ok) return;
  const required = Object.fromEntries(contract.form.fields.filter((f) => f.required).map((f) => [f.key, f.options?.[0] ?? (f.format ? '3000000' : '값')]));
  assert.equal(validateDocumentInputs(contract.form, required).valid, true, '정상 값 통과');
  assert.equal(validateDocumentInputs(contract.form, { ...required, salary_amount: '3,000,000' }).valid, true, '콤마 금액 허용');
  const rules = (values: Record<string, string>) => validateDocumentInputs(contract.form, { ...required, ...values }).invalidFields.map((f) => f.rule);
  assert.deepEqual(rules({ salary_amount: '삼백만원' }), ['currency']);
  assert.deepEqual(rules({ employment_type: '알바' }), ['select']);
  assert.deepEqual(rules({ social_insurance: '고용보험,해외보험' }), ['checkbox']);
  assert.deepEqual(rules({ employee_contact: '010-1234-5678' }), []);
  assert.deepEqual(rules({ employee_contact: '<script>' }), ['phone']);
  assert.ok(validateDocumentInputs(contract.form, { __template_name: '표준근로계약서' }).missingLabels.length > 0, '필수 누락');
  const share = resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '주식양수도계약서' }) });
  assert.ok(share.ok);
  if (share.ok) assert.ok(validateDocumentInputs(share.form, { share_quantity: '1.5' }).invalidFields.some((f) => f.rule === 'integer'));
  const weekly = resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '주간업무' }) });
  assert.ok(weekly.ok);
  if (weekly.ok) {
    assert.ok(validateDocumentInputs(weekly.form, { report_title: 't', work_rows: '{broken' }).invalidFields.some((f) => f.rule === 'weekly-rows'));
    assert.ok(validateDocumentInputs(weekly.form, { report_title: 't', work_rows: 'x'.repeat(60_000) }).invalidFields.some((f) => f.rule === 'length'));
    const tooMany = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`k${i}`, 'v']));
    assert.ok(validateDocumentInputs(weekly.form, { report_title: 't', ...tooMany }).invalidFields.some((f) => f.key === '__keys'));
  }
});

test('입력값 검증(서버 PATCH) — 옛 형식 값은 그 칸을 고칠 때만 형식 검사, 필수 누락은 항상', () => {
  const contract = resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '표준근로계약서' }) });
  assert.ok(contract.ok);
  if (!contract.ok) return;
  const required = Object.fromEntries(contract.form.fields.filter((f) => f.required).map((f) => [f.key, f.options?.[0] ?? (f.format ? '3000000' : '값')]));
  const legacy = { ...required, salary_amount: '월 300만원' };
  const otherKey = contract.form.fields.find((f) => f.required && !f.format && !f.options?.length && f.key !== 'salary_amount')!.key;
  // 다른 칸만 고침 → 통과(옛 값 유지)
  assert.equal(validateDocumentInputs(contract.form, { ...legacy, [otherKey]: '수정' }, legacy).valid, true);
  // 이전 값 없이(새 입력) 같은 값 → 거부(현행)
  assert.deepEqual(validateDocumentInputs(contract.form, { ...legacy, [otherKey]: '수정' }).invalidFields.map((f) => f.key), ['salary_amount']);
  // 그 칸을 다른 잘못된 값으로 고침 → 거부
  assert.deepEqual(validateDocumentInputs(contract.form, { ...legacy, salary_amount: '삼백' }, legacy).invalidFields.map((f) => f.key), ['salary_amount']);
  // 필수 칸을 비우면 이전 값이 있어도 누락
  assert.ok(validateDocumentInputs(contract.form, { ...legacy, [otherKey]: '' }, legacy).missingLabels.length > 0);
  // 이전에 없던 키에 잘못된 값 → 거부
  const { salary_amount: _dropped, ...withoutSalary } = legacy;
  void _dropped;
  assert.ok(validateDocumentInputs(contract.form, legacy, withoutSalary).invalidFields.some((f) => f.key === 'salary_amount'));

  const weekly = resolveDocumentInputForm({ title: 'x', templateId: null, content: stamped({ __template_name: '주간업무' }) });
  assert.ok(weekly.ok);
  if (weekly.ok) {
    const broken = { report_title: 't', work_rows: '{broken' };
    // 손상된 work_rows 는 그대로 두고 제목만 고치면 통과, work_rows 를 다른 손상 값으로 바꾸면 거부
    assert.equal(validateDocumentInputs(weekly.form, { ...broken, report_title: 't2' }, broken).valid, true);
    assert.ok(validateDocumentInputs(weekly.form, { ...broken, work_rows: '{x' }, broken).invalidFields.some((f) => f.rule === 'weekly-rows'));
    // 키 개수 — 이미 넘던 문서는 늘릴 때만 거부
    const tooMany = { report_title: 't', ...Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`k${i}`, 'v'])) };
    assert.equal(validateDocumentInputs(weekly.form, { ...tooMany, report_title: 't2' }, tooMany).invalidFields.some((f) => f.key === '__keys'), false);
    assert.ok(validateDocumentInputs(weekly.form, { ...tooMany, extra: 'v' }, tooMany).invalidFields.some((f) => f.key === '__keys'));
  }
});

// ── F4: 포맷 규칙·분기 결정 ──
test('허용 포맷 — PDF 전용 빌트인·빌트인 HWPX 제외·라벨 원본·xlsx 원본·일반 문서', () => {
  assert.deepEqual(allowedDownloadFormats(facts(builtin('x', '재직증명서'))), ['pdf']);
  assert.deepEqual(allowedDownloadFormats(facts(builtin('x', '휴가원'))), ['pdf', 'docx']);
  assert.deepEqual(allowedDownloadFormats(facts(NONE, { isLabelContent: true, storageExt: 'hwpx' })), ['hwpx']);
  assert.deepEqual(allowedDownloadFormats(facts(CUSTOM, { storageExt: 'xlsx' })), ['xlsx']);
  assert.deepEqual(allowedDownloadFormats(facts(CUSTOM, { templateName: '제안서' })), ['pdf']);
  assert.deepEqual(allowedDownloadFormats(facts(NONE)), ['docx', 'hwpx', 'pdf']);
  assert.equal(defaultDownloadFormat(facts(builtin('x', '휴가원')), 'hwpx'), 'pdf');
  assert.equal(defaultDownloadFormat(facts(NONE), 'pdf'), 'pdf');
  assert.equal(downloadFormatRejection(facts(builtin('x', '주식양수도계약서'))), '주식양수도계약서은(는) PDF로만 받을 수 있습니다.');
});

test('다운로드 분기 결정 P1~P7', () => {
  const plan = (requested: string | null | false, f: DownloadFormatFacts, opts: { inline?: boolean; outputFormat?: string | null; rerenderable?: boolean } = {}) =>
    planDownload({
      requested: requested === false ? { ok: false } : { ok: true, format: requested as never },
      inline: opts.inline ?? false, facts: f, outputFormat: opts.outputFormat ?? null, rerenderable: opts.rerenderable ?? true,
    });
  const pdfOnly = facts(builtin('x', '재직증명서'), { storageExt: 'html' });
  assert.equal(plan(false, pdfOnly).kind, 'reject');
  assert.deepEqual(plan('docx', pdfOnly), { kind: 'reject', status: 400, code: 'format_not_allowed', error: '재직증명서은(는) PDF로만 받을 수 있습니다.', allowedFormats: ['pdf'] });
  assert.deepEqual(plan('pdf', pdfOnly), { kind: 'render', format: 'pdf' }, '빌트인 저장 .html + pdf → 최신 입력값 재렌더(N-17)');
  assert.deepEqual(plan('docx', facts(CUSTOM, { storageExt: 'pdf' })), { kind: 'render', format: 'docx' }, '저장 PDF를 DOCX로 내주지 않는다');
  // 빌트인은 저장 파일 확장자가 요청과 같아도 생성 시점 스냅샷을 주지 않는다(입력값 편집 후 낡음)
  assert.deepEqual(plan('docx', facts(builtin('x', '휴가원'), { storageExt: 'docx' })), { kind: 'render', format: 'docx' });
  assert.deepEqual(plan('pdf', facts(builtin('x', '품의서'), { storageExt: 'pdf' }), { rerenderable: false }), { kind: 'render', format: 'pdf' });
  assert.deepEqual(plan('docx', facts(NONE, { storageExt: 'docx' })), { kind: 'stored', format: 'docx' });
  assert.deepEqual(plan('pdf', facts(NONE, { storageExt: 'html' })), { kind: 'stored', format: 'pdf' }, '옛 저장 양식 HTML은 텍스트 재렌더 대신 그대로(현행)');
  assert.deepEqual(plan('docx', facts(NONE, { storageExt: 'html' })), { kind: 'render', format: 'docx' });
  assert.deepEqual(plan('pdf', facts(NONE, { storageExt: 'pdf' })), { kind: 'render', format: 'pdf' }, '저장 PDF도 본문이 있으면 최신 폰트로 재렌더(기존 규칙)');
  assert.deepEqual(plan('pdf', facts(NONE, { storageExt: 'pdf' }), { rerenderable: false }), { kind: 'stored', format: 'pdf' });
  assert.equal(plan('docx', facts(CUSTOM, { storageExt: 'xlsx' })).kind, 'reject', 'N-18: 저장 xlsx를 DOCX로 바꿔 내주지 않는다');
  assert.deepEqual(plan(null, facts(builtin('x', '휴가원')), { outputFormat: 'docx' }), { kind: 'render', format: 'docx' }, '형식 미지정은 거부하지 않는다');
  assert.deepEqual(plan('pdf', facts(builtin('x', '휴가원')), { inline: true }), { kind: 'render', format: 'inline' });
  assert.deepEqual(plan('docx', pdfOnly, { inline: true }), { kind: 'render', format: 'inline' }, 'inline 은 허용 검사를 하지 않는다');
  assert.deepEqual(plan('pdf', facts(NONE, { storageExt: 'hwpx', isLabelContent: true }), { inline: true }), { kind: 'stored', format: 'inline' });
  // 라벨 본문(첫 줄 '[…]')이지만 입력값을 가진 휴가원 → 라벨 문서가 아니라 빌트인 렌더
  const hwpxLeave = resolveDocumentTemplate({ title: '휴가원', template_id: null, content: '[HWPX 양식 채우기] 휴가원', input_values: { __template_name: '휴가원' } });
  assert.deepEqual(plan('pdf', facts(hwpxLeave, { storageExt: 'hwpx' }), { inline: true }), { kind: 'render', format: 'inline' });
});
