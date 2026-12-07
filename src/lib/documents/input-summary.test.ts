import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeInputValue } from './input-summary';
import { buildTemplateRenderData } from '@/lib/renderers/template-render-data';
import { builtinTemplateBundleByExactName } from '@/lib/templates/builtin';

test('확인 단계 요약: 품목은 건수·합계, 금주 업무는 건수, 그 밖은 원문', () => {
  const items = JSON.stringify([
    { name: 'PC', spec: '', qty: '2', price: '1,000', note: '' },
    { name: '설치', spec: '', qty: '1식', price: '500', note: '' },
  ]);
  // '1식'은 금액이 없어 부분 합계임을 밝힌다
  assert.equal(summarizeInputValue('quote_items', items, { vat_mode: '별도' }), '2개 품목 · 계산된 합계 2,200원');
  const priced = JSON.stringify([{ name: 'PC', spec: '', qty: '2', price: '1,000', note: '' }]);
  assert.equal(summarizeInputValue('quote_items', priced, { vat_mode: '별도' }), '1개 품목 · 합계 2,200원');
  assert.equal(summarizeInputValue('quote_items', '[]', {}), '품목 없음');
  assert.equal(summarizeInputValue('quote_items', '{x', {}), '품목 형식 오류');
  const rows = JSON.stringify([{ date: '12-07', content: '회의', progress: '', note: '' }, { date: '', content: ' ', progress: '', note: '' }]);
  assert.equal(summarizeInputValue('work_rows', rows, {}), '1건');
  assert.equal(summarizeInputValue('project_name', '사무용 PC', {}), '사무용 PC');
});

test('사용자가 쓴 {{…}} 글자는 치환하지 않고, 양식 기본값의 {{키}} 만 치환한다', () => {
  const bundle = builtinTemplateBundleByExactName('견적서')!.bundle;
  const items = JSON.stringify([{ name: '{{abc}} 모듈', spec: '', qty: '1', price: '1,000', note: '' }]);
  const r = buildTemplateRenderData({
    markdown: '# 견적서', title: '견적서', templateBundle: bundle,
    documentInputs: { report_date: '2026-12-07', project_name: '{{report_title}} 건', quote_items: items, vat_mode: '별도' },
  }).replacements;
  assert.equal(r.project_name, '{{report_title}} 건');
  assert.ok(r.quote_items_html.includes('{{abc}} 모듈'));
  // quote_date 미입력 → 기본값 '{{report_date}}' 치환
  assert.equal(r.quote_date, '2026-12-07');
});
