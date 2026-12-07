import test from 'node:test';
import assert from 'node:assert/strict';
import { renderQuoteXlsx } from './quote-xlsx-renderer';
import { builtinTemplateBundleByExactName } from '@/lib/templates/builtin';
import { QUOTE_BLANK_TOTAL, QUOTE_TEMPLATE_NAME } from '@/lib/templates/quote';
import { allowedDownloadFormats, defaultDownloadFormat } from '@/lib/templates/output-format-rules';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';
import type { QuoteItem } from '@/lib/documents/quote-items';

const item = (over: Partial<QuoteItem>): QuoteItem => ({ name: '', spec: '', qty: '', price: '', note: '', ...over });
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function load(inputs: Record<string, string>, sealBuffer: Buffer | null = null) {
  const builtin = builtinTemplateBundleByExactName(QUOTE_TEMPLATE_NAME);
  assert.ok(builtin);
  const out = await renderQuoteXlsx({ content: '# 견적서', title: '견적서', templateBundle: builtin!.bundle, documentInputs: inputs, sealBuffer });
  // CJS 패키지 — 번들러는 이름 내보내기, Node(tsx 테스트)는 default 로 준다
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(out.buffer as unknown as ArrayBuffer);
  return { out, wb, ws: wb.getWorksheet('견적서')! };
}
const formula = (v: unknown) => (v as { formula: string }).formula;
// exceljs 는 빈 문자열·0 결과를 저장하지 않는다(<v> 없음 → 여는 프로그램이 계산) — 비교는 '' 로 맞춘다
const result = (v: unknown) => (v as { result: unknown }).result ?? '';

test('다운로드 형식: 빌트인 견적서는 PDF(기본)·XLSX, DB 사용자 양식 견적서·다른 빌트인은 그대로', () => {
  const resolved = resolveDocumentTemplate({ title: '견적서', template_id: null, content: '# x', input_values: { __template_name: '견적서', quote_items: '' } });
  const facts = { resolved, templateName: null, storageExt: 'html', isLabelContent: false };
  assert.deepEqual(allowedDownloadFormats(facts), ['pdf', 'xlsx']);
  assert.equal(defaultDownloadFormat(facts, 'pdf'), 'pdf');
  assert.equal(defaultDownloadFormat(facts, null), 'pdf');
  const custom = { resolved: { kind: 'custom', templateId: 't' } as never, templateName: '견적서', storageExt: null, isLabelContent: false };
  assert.deepEqual(allowedDownloadFormats(custom), ['pdf']);
});

test('엑셀: 값·수식·저장 결과가 PDF 계산과 같다(부가세 별도, 문자 수량은 금액 빈칸)', async () => {
  const { out, ws } = await load({
    vat_mode: '별도', quote_date: '2026-12-03', quote_no: 'Q-2026-001', project_name: '사무용 PC', recipient_name: '주식회사 갑',
    recipient_contact: '01012345678',
    quote_items: JSON.stringify([
      item({ name: '데스크탑', spec: 'i7', qty: '10', price: '1,200,000' }),
      item({ name: '케이블', qty: '1.5', price: '3,333' }),
      item({ name: '설치', qty: '1식', price: '100,000', note: '별도 협의' }),
    ]),
  });
  assert.equal(out.extension, 'xlsx');
  assert.equal(ws.getCell('A1').value, '견 적 서');
  assert.equal(ws.getCell('A3').value, '견적번호   Q-2026-001');
  assert.equal(ws.getCell('A4').value, '견적일자   2026년 12월 3일');
  assert.match(String(ws.getCell('A7').value), /010-1234-5678/);
  // 13행부터 품목 — 수량·단가는 숫자 칸, '1식'은 원문
  assert.equal(ws.getCell('D13').value, 10);
  assert.equal(ws.getCell('E13').value, 1_200_000);
  assert.equal(ws.getCell('D14').value, 1.5);
  assert.equal(ws.getCell('D15').value, '1식');
  assert.match(formula(ws.getCell('F13').value), /ROUND\(ROUND\(D13\*E13,2\),0\)/);
  assert.match(formula(ws.getCell('G13').value), /ROUNDDOWN\(F13\/10,0\)/);
  assert.equal(result(ws.getCell('F13').value), 12_000_000);
  assert.equal(result(ws.getCell('F14').value), 5_000); // 1.5×3,333=4,999.5 → 반올림
  assert.equal(result(ws.getCell('G14').value), 500);
  assert.equal(result(ws.getCell('F15').value), '');
  // 최소 5행(빈 행에도 수식) → 합계 18행·총액 19행
  assert.ok(formula(ws.getCell('F17').value));
  assert.equal(result(ws.getCell('F18').value), 12_005_000);
  assert.equal(result(ws.getCell('G18').value), 1_200_500);
  assert.equal(result(ws.getCell('F19').value), 13_205_500);
  assert.equal(result(ws.getCell('D10').value), '일금 일천삼백이십만오천오백원정 (13,205,500원)');
  assert.match(formula(ws.getCell('D10').value), /NUMBERSTRING\(F19,1\)/);
});

test('엑셀: 부가세 포함·면세 수식, 품목 없으면 합계 빈칸', async () => {
  const inc = await load({ vat_mode: '포함', quote_items: JSON.stringify([item({ qty: '1', price: '9,999' })]) });
  assert.match(formula(inc.ws.getCell('F13').value), /ROUND\(ROUND\(ROUND\(D13\*E13,2\),0\)\*10\/11,0\)/);
  assert.equal(result(inc.ws.getCell('F13').value), 9_090);
  assert.equal(result(inc.ws.getCell('G13').value), 909);
  assert.equal(inc.ws.getCell('E12').value, '단가(VAT포함)');
  const free = await load({ vat_mode: '면세', quote_items: JSON.stringify([item({ qty: '2', price: '5,000' })]) });
  assert.match(formula(free.ws.getCell('G13').value), /,0,""\),""\)$/);
  assert.match(String(free.ws.getCell('A10').value), /면세/);
  const empty = await load({ vat_mode: '별도', quote_items: '' });
  assert.equal(result(empty.ws.getCell('D10').value), QUOTE_BLANK_TOTAL);
  assert.equal(result(empty.ws.getCell('F19').value), '');
});

test('엑셀: "=" 로 시작하는 입력은 수식이 아닌 문자열, 직인은 PNG 일 때만 이미지', async () => {
  const { ws, wb } = await load({ vat_mode: '별도', project_name: '=HYPERLINK("http://x")', quote_items: JSON.stringify([item({ name: '=1+1', qty: '1', price: '1' })]) }, PNG_1PX);
  assert.equal(ws.getCell('B13').value, '=1+1');
  assert.equal(ws.getCell('B13').type, 3 /* ValueType.String(Formula=6) */);
  assert.equal(ws.getImages().length, 1);
  assert.equal(wb.model.media.length, 1);
  const noSeal = await load({ vat_mode: '별도', quote_items: '' }, Buffer.from('not an image'));
  assert.equal(noSeal.ws.getImages().length, 0);
});

test('엑셀: 긴 특기사항은 행을 나누고(행 높이 상한 409pt 안) 칸 글자 수 상한을 넘지 않는다, 소수 수량 표시', async () => {
  const notes = Array.from({ length: 80 }, (_, i) => `${i + 1}. 설치 일정과 운송 조건은 별도 협의합니다`).join('\n');
  const { ws } = await load({ vat_mode: '별도', special_notes: notes, company_address: '주'.repeat(40_000), quote_items: JSON.stringify([item({ qty: '1.5', price: '1' })]) });
  assert.equal(ws.getCell('D13').numFmt, '#,##0.0');
  let joined = '';
  let rows = 0;
  ws.eachRow((row) => {
    assert.ok((row.height ?? 0) <= 409, `행 ${row.number} 높이 ${row.height}`);
    row.eachCell((cell) => {
      if (typeof cell.value === 'string') assert.ok(cell.value.length <= 32_767, `칸 ${cell.address} 글자 수`);
    });
    const c = ws.getCell(`C${row.number}`);
    if (typeof c.value === 'string' && c.value.includes('운송 조건')) { joined += (joined ? '\n' : '') + c.value; rows += 1; }
  });
  assert.ok(rows >= 4, `특기사항 행 수 ${rows}`);
  assert.equal(joined, notes, '나눈 행을 이으면 원문 그대로');
});

