import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGenerationInputs, validateGenerationInputs } from './validate-generation-inputs';
import { builtinTemplateBundleByExactName } from '@/lib/templates/builtin';
import { BUILTIN_TEMPLATES } from '@/lib/templates/builtin-registry';
import { ApiError } from '@/lib/http/api-error';
import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';

const quote = builtinTemplateBundleByExactName('견적서')!;
const quoteId = BUILTIN_TEMPLATES.find((t) => t.key === 'quote')!.id;
const weeklyId = BUILTIN_TEMPLATES.find((t) => t.key === 'weekly-report')!.id;
const weekly = builtinTemplateBundleByExactName('주간업무')!;
const quoteBase = { report_title: '견적서', project_name: '건', quote_date: '2026-12-07', recipient_name: '갑', supplier_name: '을', vat_mode: '별도' };

test('형태: 없으면 {}, 문자열 값 객체만 통과, 배열·숫자 값·긴 키는 400', () => {
  assert.deepEqual(parseGenerationInputs(undefined), {});
  assert.deepEqual(parseGenerationInputs(null), {});
  assert.deepEqual(parseGenerationInputs({ a: 'x', b: '' }), { a: 'x', b: '' });
  const tooMany = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`k${i}`, 'v']));
  for (const bad of [[], 'x', 3, { a: 1 }, { a: null }, { a: { b: 'c' } }, { ['k'.repeat(101)]: 'v' }, tooMany]) {
    assert.throws(() => parseGenerationInputs(bad), (e: unknown) => e instanceof ApiError && e.status === 400, JSON.stringify(bad));
  }
});

test('견적서: 정상 통과, 손상 품목·선택지 밖 부가세·필수 누락은 거부(PATCH 와 같은 응답 형식)', () => {
  const ok = { ...quoteBase, quote_items: JSON.stringify([{ name: 'a', spec: '', qty: '1', price: '1', note: '' }]) };
  assert.equal(validateGenerationInputs({ templateId: quoteId, templateName: '견적서', fields: quote.bundle.fields, values: ok }), null);
  const badItems = validateGenerationInputs({ templateId: quoteId, templateName: '견적서', fields: quote.bundle.fields, values: { ...ok, quote_items: '{x' } });
  assert.equal(badItems?.code, 'invalid_inputs');
  assert.ok(badItems?.invalidFields.some((f) => f.rule === 'quote-items'));
  // 형식 규칙(선택지·전화)은 화면 '다음' 버튼과 같은 공용 규칙으로 서버도 본다(자동입력 값은 화면이 정리해 넣음)
  const badFormat = validateGenerationInputs({ templateId: quoteId, templateName: '견적서', fields: quote.bundle.fields, values: { ...ok, vat_mode: '10%', recipient_contact: '+82 10-1234-5678' } });
  assert.deepEqual(badFormat?.invalidFields.map((f) => f.rule).sort(), ['phone', 'select']);
  const missing = validateGenerationInputs({ templateId: quoteId, templateName: '견적서', fields: quote.bundle.fields, values: { ...ok, recipient_name: ' ' } });
  assert.match(missing?.error ?? '', /필수 입력값.*수신처/);
});

test('필수값은 화면 규칙과 같다 — 자동입력·AI 보강 칸은 비어도 통과', () => {
  const fields: TemplateFieldDefinition[] = [
    { key: 'author', label: '작성자', type: 'text', required: true, autoFill: 'user' },
    { key: 'summary', label: '요약', type: 'textarea', required: true, aiAssist: true },
    { key: 'title', label: '제목', type: 'text', required: true },
  ];
  assert.equal(validateGenerationInputs({ templateId: 'custom-id', templateName: '사용자 양식', fields, values: { title: '제목' } }), null);
  assert.deepEqual(validateGenerationInputs({ templateId: 'custom-id', templateName: '사용자 양식', fields, values: {} })?.missingLabels, ['제목']);
});

test('계약서 양식은 필수값을 보지 않고, 양식 필드가 없으면 길이·키 개수만', () => {
  const fields: TemplateFieldDefinition[] = [{ key: 'party', label: '당사자', type: 'text', required: true }];
  assert.equal(validateGenerationInputs({ templateId: 'c', templateName: '용역계약서', fields, values: {} }), null);
  assert.equal(validateGenerationInputs({ templateId: undefined, templateName: '', fields: undefined, values: { any: 'x' } }), null);
  const tooLong = validateGenerationInputs({ templateId: undefined, templateName: '', fields: undefined, values: { any: 'x'.repeat(50_001) } });
  assert.ok(tooLong?.invalidFields.some((f) => f.rule === 'length'));
  const tooMany = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 'v']));
  assert.ok(validateGenerationInputs({ templateId: undefined, templateName: '', fields: undefined, values: tooMany })?.invalidFields.some((f) => f.key === '__keys'));
});

test('주간업무 표 구조는 빌트인 주간업무에서만 검사', () => {
  const values = { report_title: '주간업무', work_rows: '{broken' };
  assert.ok(validateGenerationInputs({ templateId: weeklyId, templateName: '주간업무', fields: weekly.bundle.fields, values })?.invalidFields.some((f) => f.rule === 'weekly-rows'));
  assert.equal(validateGenerationInputs({ templateId: 'custom', templateName: '주간업무 사본', fields: [], values }), null);
});

test('빌트인 양식 전부: 기본값만 채운 입력 + 필수 수동 칸 채움은 통과(정상 요청 거부 회귀 없음)', () => {
  for (const t of BUILTIN_TEMPLATES) {
    const bundle = builtinTemplateBundleByExactName(t.name);
    if (!bundle) continue;
    const values: Record<string, string> = {};
    for (const f of bundle.bundle.fields) {
      if (f.defaultValue && !f.defaultValue.includes('{{')) values[f.key] = f.defaultValue;
      if (f.required && !f.autoFill && !f.aiAssist && !values[f.key]) {
        values[f.key] = f.type === 'date' ? '2026-12-07' : f.options?.[0] ?? (f.format === 'phone' ? '01012345678' : f.format ? '1000' : '값');
      }
    }
    const v = validateGenerationInputs({ templateId: t.id, templateName: t.name, fields: bundle.bundle.fields, values });
    assert.equal(v, null, `${t.name}: ${JSON.stringify(v)}`);
  }
});

test('형식 규칙은 보이는 칸만 — 숨은 칸의 잘못된 값으로는 거부하지 않는다, 선택지 앞뒤 공백 무시', () => {
  const fields: TemplateFieldDefinition[] = [
    { key: 'kind', label: '구분', type: 'select', options: [' A', 'B '] },
    { key: 'hidden_phone', label: '숨은 연락처', type: 'text', format: 'phone', showWhen: { field: 'kind', equals: 'B' } },
    { key: 'salary', label: '임금액', type: 'text', format: 'currency' },
  ];
  assert.equal(validateGenerationInputs({ templateId: 'c', templateName: '사용자 양식', fields, values: { kind: 'A', hidden_phone: '114', salary: '3000000' } }), null);
  const v = validateGenerationInputs({ templateId: 'c', templateName: '사용자 양식', fields, values: { kind: 'B', hidden_phone: '114', salary: '3,000,000원' } });
  assert.deepEqual(v?.invalidFields.map((f) => f.key).sort(), ['hidden_phone', 'salary']);
});


test('본문 전체: 정상 요청 통과, 필드 형태·길이 위반은 400', async () => {
  const { parseGenerationBody } = await import('./validate-generation-inputs');
  const ok = parseGenerationBody({
    templateId: '__builtin_quote__', sourceFileIds: ['11111111-1111-4111-8111-111111111111'], instructions: '지시', outputFormat: 'pdf', font: '맑은 고딕',
    documentInputs: { a: 'b' }, aiAssist: true, contractFormData: { signDate: '2026/12/07' }, referenceDocId: null,
  });
  assert.equal(ok.templateId, '__builtin_quote__');
  assert.equal(ok.aiAssist, true);
  assert.deepEqual(ok.contractFormData, { signDate: '2026/12/07' });
  assert.equal(parseGenerationBody({ customStructure: '# 구조' }).outputFormat, 'docx');
  // 화면이 '## 문서 구조:' + 구조(50,000) + 지시를 합쳐 보내도 통과
  assert.ok(parseGenerationBody({ customStructure: 'x'.repeat(50_000), instructions: 'y'.repeat(55_000) }));
  assert.throws(() => parseGenerationBody({ customStructure: 'x'.repeat(50_001) }), /50,000자 이하/);
  assert.equal(parseGenerationBody({ templateId: '22222222-2222-4222-8222-222222222222' }).templateId, '22222222-2222-4222-8222-222222222222');
  const bads: unknown[] = [
    null, [], { templateId: 3 }, { templateId: 'x; drop' }, { instructions: 'x'.repeat(60_001) }, { customStructure: 'x'.repeat(50_001) }, { customStructure: {} },
    { aiAssistPrompt: 'x'.repeat(5_001) }, { font: 'f'.repeat(51) }, { aiAssist: 'yes' }, { contractFormData: { a: 1 } },
    { contractFormData: [] }, { referenceDocId: 'not-uuid' }, { sourceFileIds: ['x'] }, { documentInputs: [] },
  ];
  for (const body of bads) {
    assert.throws(() => parseGenerationBody(body), (e: unknown) => e instanceof ApiError && e.status === 400, JSON.stringify(body)?.slice(0, 60));
  }
});
