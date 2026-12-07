import test from 'node:test';
import assert from 'node:assert/strict';
import { applyQuoteDisplay, isQuoteTemplateName, QUOTE_FIELDS, QUOTE_TEMPLATE_NAME } from './quote';
import { computeQuote, parseQuoteItems, quoteNumber, quoteQuantityCents, QUOTE_ITEM_LIMITS, type QuoteItem } from '@/lib/documents/quote-items';
import { resolveDocumentTemplate } from './resolve-document-template';
import { isPdfOnlyTemplateName } from './output-format-rules';
import { isCompanyIssuedTemplateName } from '@/lib/settings/company-seal';
import { resolveDocumentInputForm } from '@/lib/documents/resolve-input-form';
import { validateDocumentInputs } from '@/lib/documents/input-validation';
import { builtinTemplateBundleByExactName } from './builtin';
import { buildTemplatePreviewData } from './template-preview';
import { renderPdf } from '@/lib/renderers/pdf-renderer';

const item = (over: Partial<QuoteItem>): QuoteItem => ({ name: '', spec: '', qty: '', price: '', note: '', ...over });

test('부가세 별도: 공급가액=수량×단가, 세액=10% 원 미만 버림, 세액 합계=품목 세액의 합', () => {
  const q = computeQuote([item({ name: 'PC', qty: '10', price: '1,200,000' }), item({ name: '케이블', qty: '3', price: '3,333' })], '별도');
  assert.deepEqual(q.lines.map((l) => [l.supply, l.tax]), [[12_000_000, 1_200_000], [9_999, 999]]);
  assert.equal(q.supply, 12_009_999);
  assert.equal(q.tax, 1_200_999);
  assert.equal(q.total, 13_210_998);
});

test('부가세 포함: 금액을 공급가액(반올림)+세액으로 나누고 둘의 합이 원래 금액과 같다 / 면세: 세액 0', () => {
  const inc = computeQuote([item({ qty: '1', price: '11,000' }), item({ qty: '1', price: '9,999' })], '포함');
  assert.deepEqual(inc.lines.map((l) => [l.supply, l.tax]), [[10_000, 1_000], [9_090, 909]]);
  assert.equal(inc.total, 20_999);
  const free = computeQuote([item({ qty: '2', price: '5,000' })], '면세');
  assert.deepEqual([free.supply, free.tax, free.total], [10_000, 0, 10_000]);
});

test('숫자가 아닌 수량·단가(소수·음수·문자)는 금액을 만들지 않는다 — 틀린 금액 대신 빈칸', () => {
  for (const bad of ['1.5', '-3', '약 10', '10개', '', '1234567890123']) assert.equal(quoteNumber(bad), null, bad);
  const q = computeQuote([item({ name: '설치', qty: '1식', price: '100,000' })], '별도');
  assert.equal(q.lines[0].supply, null);
  assert.equal(q.hasAmount, false);
});

test('소수 수량(1.5 M/M)은 그대로 계산 — 10배로 부풀지 않고 원 미만 반올림, 셋째 자리·문자는 빈칸', () => {
  assert.equal(quoteQuantityCents('1.5'), 150);
  assert.equal(quoteQuantityCents('1,000.25'), 100_025);
  for (const bad of ['1.234', '.5', '1식', '-1', '1.']) assert.equal(quoteQuantityCents(bad), null, bad);
  const q = computeQuote([item({ qty: '1.5', price: '8,000,000' }), item({ qty: '0.33', price: '1,001' })], '별도');
  assert.deepEqual(q.lines.map((l) => l.supply), [12_000_000, 330]);
});

test('부가세 포함 정수 계산은 공급가액+세액=금액, 반올림(금액×10/11)과 일치 / 상한 넘는 금액·합계는 빈칸', () => {
  for (const [qty, price] of [['1', '1'], ['1', '11'], ['1', '99'], ['1', '1000001'], ['1', '8598050435'], ['900', '999999999999'], ['100000', '1000000000']]) {
    const amount = Number(qty) * Number(price);
    const line = computeQuote([item({ qty, price })], '포함').lines[0];
    assert.equal((line.supply ?? 0) + (line.tax ?? 0), amount, `${qty}x${price}`);
    assert.equal(line.supply, Number((BigInt(amount) * BigInt(10) + BigInt(5)) / BigInt(11)), `${qty}x${price}`);
  }
  assert.equal(computeQuote([item({ qty: '1,000,000', price: '10,000,000,000' })], '별도').lines[0].supply, null, '900조 상한 초과');
  const many = computeQuote(Array.from({ length: 30 }, () => item({ qty: '999', price: '899,999,999,999' })), '별도');
  assert.equal(many.hasAmount, false, '합계가 정수 정밀도를 넘으면 틀린 합계를 찍지 않는다');
});

test('품목 파서: 빈 값은 품목 없음, 형식·행 수·칸 길이 초과는 손상(ok:false)', () => {
  assert.deepEqual(parseQuoteItems(''), { ok: true, rows: [] });
  assert.equal(parseQuoteItems('{broken').ok, false);
  assert.equal(parseQuoteItems('{"name":"x"}').ok, false);
  assert.equal(parseQuoteItems(JSON.stringify([{ name: 1, spec: '', qty: '', price: '', note: '' }])).ok, false);
  const row = { name: 'a', spec: '', qty: '1', price: '1', note: '' };
  assert.equal(parseQuoteItems(JSON.stringify(Array(QUOTE_ITEM_LIMITS.rows).fill(row))).ok, true);
  assert.equal(parseQuoteItems(JSON.stringify(Array(QUOTE_ITEM_LIMITS.rows + 1).fill(row))).ok, false);
  assert.equal(parseQuoteItems(JSON.stringify([{ ...row, name: 'x'.repeat(QUOTE_ITEM_LIMITS.name + 1) }])).ok, false);
});

test('표시값: 한글 금액·합계·품목 행, 사용자 값의 HTML 은 이스케이프', () => {
  const r: Record<string, string> = {
    vat_mode: '별도', quote_date_ko: '2026년 12월 3일', recipient_contact: '01012345678', company_phone: '010-8490-9271',
    quote_items: JSON.stringify([item({ name: '<script>x</script>', spec: '"a"', qty: '10', price: '1,200,000' }), item({ name: '모니터', qty: '5', price: '260,000' }), item({ name: '설치', qty: '10', price: '100,000' })]),
  };
  applyQuoteDisplay(r);
  assert.equal(r.quote_total_korean, '일금 일천오백칠십삼만원정 (15,730,000원)');
  assert.equal(r.quote_sum_supply, '14,300,000');
  assert.equal(r.quote_sum_tax, '1,430,000');
  assert.ok(!r.quote_items_html.includes('<script>'));
  assert.ok(r.quote_items_html.includes('&lt;script&gt;') && r.quote_items_html.includes('&quot;a&quot;'));
  assert.equal((r.quote_items_html.match(/<tr>/g) ?? []).length, 5, '품목 3개 + 빈 행으로 최소 5행');
  assert.equal(r.recipient_contact_display, '010-1234-5678');
  assert.equal(r.quote_total_note, '(부가세 포함)');
});

test('표시값: 품목·날짜·연락처가 없으면 빈칸(안내문 누출 없음), 면세·포함 표기', () => {
  const r: Record<string, string> = { quote_items: '', vat_mode: '면세', recipient_contact: '숫자만 입력' };
  applyQuoteDisplay(r);
  assert.equal(r.quote_sum_total, '');
  assert.match(r.quote_total_korean, /^일금\s+원정 \(\s+원\)$/);
  assert.equal(r.recipient_contact_display, '');
  assert.match(r.quote_date_line, /년\s+월\s+일/);
  assert.equal(r.quote_total_note, '(면세)');
  const broken: Record<string, string> = { quote_items: '{broken', vat_mode: '포함' };
  applyQuoteDisplay(broken);
  assert.equal(broken.quote_price_head, '단가(VAT포함)');
  assert.equal(broken.quote_sum_total, '');
  const other: Record<string, string> = { share_quantity: '1' };
  applyQuoteDisplay(other);
  assert.equal(other.quote_items_html, undefined, '견적서가 아닌 양식은 건드리지 않는다');
});

test('양식 판정: 저장된 양식명은 견적서, 비슷한 제목의 직접 작성 문서는 견적서가 아니다', () => {
  const stored = resolveDocumentTemplate({ title: '견적서 (2026-12-03 생성)', template_id: null, content: '# x', input_values: { __template_name: '견적서', quote_items: '' } });
  assert.equal(stored.kind === 'builtin' && stored.key, 'quote');
  for (const title of ['견적서 검토 보고서', '용역 견적서', '견적서 비교']) {
    const r = resolveDocumentTemplate({ title, template_id: null, content: '# x', input_values: { report_title: title } });
    assert.ok(!(r.kind === 'builtin' && r.key === 'quote'), title);
  }
  assert.equal(isQuoteTemplateName('견적서'), true);
  assert.equal(isQuoteTemplateName('견적서 검토'), false);
});

test('정책: PDF 전용·회사 직인·생성 후 수정 대상', () => {
  assert.equal(isPdfOnlyTemplateName(QUOTE_TEMPLATE_NAME), true);
  assert.equal(isCompanyIssuedTemplateName(QUOTE_TEMPLATE_NAME), true);
  const form = resolveDocumentInputForm({ title: '견적서', templateId: null, content: '# x', input_values: { __template_name: '견적서', quote_items: '' } });
  assert.ok(form.ok && form.form.kind === 'quote');
});

test('서버 검증: 손상된 품목은 quote-items 로 거부, 정상 품목은 통과', () => {
  const form = resolveDocumentInputForm({ title: '견적서', templateId: null, content: '# x', input_values: { __template_name: '견적서' } });
  assert.ok(form.ok);
  if (!form.ok) return;
  const base = { report_title: '견적서', project_name: '건', quote_date: '2026-12-03', recipient_name: '갑', supplier_name: '을', vat_mode: '별도' };
  const bad = validateDocumentInputs(form.form, { ...base, quote_items: '{x' });
  assert.ok(bad.invalidFields.some((f) => f.rule === 'quote-items'));
  const good = validateDocumentInputs(form.form, { ...base, quote_items: JSON.stringify([item({ name: 'a', qty: '1', price: '1' })]) });
  assert.ok(!good.invalidFields.some((f) => f.key === 'quote_items'), JSON.stringify(good.invalidFields));
});

test('미리보기·PDF 렌더: 남은 {{키}} 없음, 품목 행은 HTML 로 들어가고 placeholder 는 빈칸', async () => {
  const builtin = builtinTemplateBundleByExactName(QUOTE_TEMPLATE_NAME);
  assert.ok(builtin);
  if (!builtin) return;
  const preview = buildTemplatePreviewData(builtin.bundle, QUOTE_TEMPLATE_NAME);
  const keys = [...builtin.bundle.layoutHtml.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim());
  const missing = keys.filter((k) => preview[k] === undefined && k !== 'signature_image_src' && k !== 'author');
  assert.deepEqual(missing, [], '미리보기에서 값이 안 만들어지는 키');

  const inputs: Record<string, string> = Object.fromEntries(QUOTE_FIELDS.map((f) => [f.key, f.placeholder ?? f.defaultValue ?? '']));
  inputs.quote_items = JSON.stringify([item({ name: '데스크탑', qty: '2', price: '1,000,000' })]);
  inputs.quote_date = '2026-12-03';
  const out = await renderPdf('# 견적서', '견적서', undefined, { templateBundle: builtin.bundle, documentInputs: inputs, templateName: QUOTE_TEMPLATE_NAME });
  const html = out.buffer.toString('utf-8');
  assert.ok(html.includes('<td>데스크탑</td>'), '품목 행이 이스케이프되지 않은 표 행으로');
  assert.ok(html.includes('2,200,000'));
  assert.ok(!html.includes('예: 주식회사 OOO') && !html.includes('숫자만 입력'), 'placeholder 누출');
  assert.ok(!/\{\{[^}]+\}\}/.test(html), '치환 안 된 키');
});

test('담당자: 견적서는 입력칸(대리 작성), 주간업무는 자동입력 유지', () => {
  const quoteAuthor = QUOTE_FIELDS.find((f) => f.key === 'author');
  assert.ok(quoteAuthor && !quoteAuthor.autoFill && quoteAuthor.group);
  const weekly = builtinTemplateBundleByExactName('주간업무');
  assert.equal(weekly?.bundle.fields.find((f) => f.key === 'author')?.autoFill, 'user');
});
