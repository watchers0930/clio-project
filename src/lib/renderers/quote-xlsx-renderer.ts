/**
 * 견적서 XLSX 렌더러 — PDF 와 같은 배치(공급자 표·직인·합계금액·품목·조건)를 시트 하나로 그린다.
 * 금액 칸은 수식(엑셀에서 수량·단가를 고치면 공급가액·세액·합계·한글 금액이 다시 계산)이고,
 * 저장해 두는 계산 결과는 PDF 와 같은 공용 계산(computeQuote·applyQuoteDisplay)으로 채운다 —
 * LibreOffice 는 열 때 다시 계산하지 않고 저장된 결과를 보여 준다(12-07 실측).
 * 한글 금액: Excel 은 NUMBERSTRING, LibreOffice 는 TEXT(DBNum4) 만 된다(실측) → IFERROR 로 둘을 잇는다.
 */

import type { Worksheet, Cell, Borders } from 'exceljs';
import type { TemplateBundle } from '@/lib/templates/template-schema';
import type { RenderOutput } from './types';
import { buildTemplateRenderData } from './template-render-data';
import { computeQuote, normalizeVatMode, parseQuoteItems, quoteNumber, quoteQuantityCents, type VatMode } from '@/lib/documents/quote-items';
import { QUOTE_BLANK_TOTAL } from '@/lib/templates/quote';
import { detectImageMime } from '@/lib/utils/signature-data-url';

const FONT = '맑은 고딕';
const HEAD_FILL = 'FFF1F3F5';
const MIN_ITEM_ROWS = 5;
/** PDF 계산(computeQuote)의 품목 한 줄 상한과 같은 값 — 넘으면 금액을 비운다 */
const MAX_LINE_AMOUNT = 900_000_000_000_000;
const THIN: Partial<Borders> = {
  top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' },
};

type CellValue = string | number | null | { formula: string; result: string | number };

function put(ws: Worksheet, range: string, value: CellValue, style: { bold?: boolean; size?: number; align?: 'left' | 'center' | 'right'; fill?: boolean; numFmt?: string; border?: boolean; singleLine?: boolean } = {}): Cell {
  const [start] = range.split(':');
  if (range.includes(':')) ws.mergeCells(range);
  const cell = ws.getCell(start);
  cell.value = typeof value === 'string' ? clip(value) : value;
  cell.font = { name: FONT, size: style.size ?? 10, bold: style.bold };
  const horizontal = style.align ?? 'left';
  // 엑셀엔 칸 안쪽 여백이 없다 — 왼쪽·오른쪽 정렬 칸은 들여쓰기 1로 테두리에서 띄운다(가운데 정렬은 들여쓰기 무시).
  // singleLine: 줄바꿈 없이 한 줄, 넘치면 글자를 줄여 맞춘다
  cell.alignment = {
    horizontal, vertical: 'middle', indent: horizontal === 'center' ? 0 : 1,
    ...(style.singleLine ? { wrapText: false, shrinkToFit: true } : { wrapText: true }),
  };
  if (style.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
  if (style.numFmt) cell.numFmt = style.numFmt;
  if (style.border) {
    // 병합 범위의 모든 칸에 테두리(첫 칸만 그리면 오른쪽·아래 선이 빠진다)
    const [s, e = s] = range.split(':');
    const a = ws.getCell(s);
    const b = ws.getCell(e);
    for (let r = Number(a.row); r <= Number(b.row); r++) {
      for (let c = Number(a.col); c <= Number(b.col); c++) ws.getCell(r, c).border = THIN;
    }
  }
  return cell;
}

/** 엑셀 행 높이 상한 409pt·칸 글자 수 상한 32,767자 — 여유를 둔다 */
const MAX_ROW_LINES = 25;
const MAX_CELL_CHARS = 32_000;
const LINE_PT = 15;

/** 표시 폭(열 너비 단위) — 한글·전각은 2, 그 밖은 1 */
function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 2 : 1;
  return w;
}

/** 글을 열 너비(width 단위)로 접은 표시 줄 — 엑셀이 병합 칸 높이를 자동으로 맞추지 않아 직접 어림한다 */
function wrapLines(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    let w = 0;
    for (const ch of paragraph) {
      const cw = displayWidth(ch);
      if (w + cw > width && line) { out.push(line); line = ''; w = 0; }
      line += ch;
      w += cw;
    }
    out.push(line);
  }
  return out;
}

/** 칸 하나에 담는 글 — 높이를 줄 수로 맞추되 상한(409pt) 안, 글자 수는 칸 상한 안 */
function fitHeight(ws: Worksheet, row: number, text: string, width: number, min = 20) {
  const lines = Math.min(MAX_ROW_LINES, wrapLines(text, width).length);
  ws.getRow(row).height = Math.max(min, lines * LINE_PT + 6);
}
const clip = (text: string) => (text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…` : text);

/**
 * 긴 조건 글은 여러 행으로 나눈다(한 행 25줄) — 한 행은 상한 409pt 를 못 넘고 쪽 사이에서 잘리지 않아,
 * 행을 나눠야 PDF 처럼 다음 쪽으로 넘어간다. 나뉜 행 안에서는 엑셀이 다시 접도록 줄바꿈 없이 잇는다.
 */
function chunkRows(text: string, width: number): string[] {
  const chunks: string[] = [];
  let cur: string[] = [];
  let curLines = 0;
  for (const paragraph of text.split('\n')) {
    const pieces = wrapLines(paragraph, width);
    for (let i = 0; i < pieces.length; i++) {
      if (curLines === MAX_ROW_LINES) { chunks.push(cur.join('')); cur = []; curLines = 0; }
      // 문단 첫 조각 앞에만 줄바꿈(행의 첫 조각이면 생략)
      cur.push(i === 0 && cur.length ? `\n${pieces[i]}` : pieces[i]);
      curLines += 1;
    }
  }
  chunks.push(cur.join(''));
  return chunks;
}

/** 품목 한 줄 수식 — 수량·단가가 숫자일 때만(PDF: '1식'·빈칸은 금액 빈칸). 소수 수량 곱의 부동소수 오차는 ROUND(,2) 로 먼저 걷어낸다 */
function lineFormulas(r: number, vatMode: VatMode): { supply: string; tax: string } {
  const amount = `ROUND(ROUND(D${r}*E${r},2),0)`;
  // 숫자 확인을 바깥 IF 로 — Excel 의 AND 는 모든 인자를 계산해 '1식'*단가가 #VALUE! 를 내고 합계까지 번진다(12-07 Excel 실측)
  const when = (expr: string) =>
    `IF(AND(ISNUMBER(D${r}),ISNUMBER(E${r})),IF(AND(D${r}>=0,E${r}>=0,D${r}*E${r}<=${MAX_LINE_AMOUNT}),${expr},""),"")`;
  if (vatMode === '면세') return { supply: when(amount), tax: when('0') };
  // 포함: 공급가액 = 반올림(금액×10/11), 세액 = 금액 − 공급가액 / 별도: 세액 = 공급가액의 10% 원 미만 버림
  if (vatMode === '포함') return { supply: when(`ROUND(${amount}*10/11,0)`), tax: when(`${amount}-F${r}`) };
  return { supply: when(amount), tax: when(`ROUNDDOWN(F${r}/10,0)`) };
}

/** 입력 문자열 → 숫자 칸(숫자로 읽히면) 또는 원문 그대로 — 수식이 아닌 일반 문자열로만 쓴다('=' 로 시작해도 수식 아님) */
function quantityCell(raw: string): { value: string | number | null; numFmt?: string } {
  const cents = quoteQuantityCents(raw);
  if (cents !== null) return { value: cents / 100, numFmt: cents % 100 === 0 ? '#,##0' : cents % 10 === 0 ? '#,##0.0' : '#,##0.00' };
  return { value: raw.trim() || null };
}

function priceCell(raw: string): { value: string | number | null; numFmt?: string } {
  const price = quoteNumber(raw);
  if (price !== null) return { value: price, numFmt: '#,##0' };
  return { value: raw.trim() || null };
}

export async function renderQuoteXlsx(params: {
  content: string;
  title: string;
  templateBundle: TemplateBundle;
  documentInputs: Record<string, string>;
  /** 회사 직인(PNG·JPEG 만 넣는다 — 엑셀이 WEBP 를 못 그린다. 없으면 '(인)' 만) */
  sealBuffer: Buffer | null;
}): Promise<RenderOutput> {
  // PDF 와 같은 표시값(날짜·연락처 하이픈·한글 금액·기본값) — 단일 출처
  const v = buildTemplateRenderData({
    markdown: params.content, title: params.title, templateBundle: params.templateBundle, documentInputs: params.documentInputs,
  }).replacements;
  const vatMode = normalizeVatMode(v.vat_mode);
  const parsed = parseQuoteItems(v.quote_items);
  const quote = computeQuote(parsed.ok ? parsed.rows : [], vatMode);

  // CJS 패키지 — 번들러는 이름 내보내기, Node(tsx 테스트)는 default 로 준다
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CLIO AI';
  workbook.created = new Date();
  // Excel 은 열 때 수식을 다시 계산(저장 결과와 같아야 정상)
  workbook.calcProperties.fullCalcOnLoad = true;
  // 눈금선은 끈다 — 보이는 선은 양식이 그린 테두리·구분선뿐(PDF 와 같은 모양)
  const ws = workbook.addWorksheet('견적서', { views: [{ showGridLines: false }] });
  // F(상호)·H(대표자·종목)는 넓혀 두 줄 안에 들어가게 — 상단 6행을 같은 높이로 맞출 때 높이가 덜 커진다
  const WIDTHS = [5, 24, 14, 8, 13, 16, 12, 20];
  ws.columns = WIDTHS.map((width) => ({ width }));
  /** 글이 쓰는 폭(들여쓰기 1 ≈ 2 단위 제외) */
  const usable = (...cols: number[]) => cols.reduce((sum, c) => sum + WIDTHS[c], 0) - 2;

  // 제목
  put(ws, 'A1:H1', '견 적 서', { bold: true, size: 20, align: 'center' });
  ws.getRow(1).height = 40;

  // 왼쪽: 견적 정보·수신처 (A:C) / 오른쪽: 공급자 표 (D:H)
  const contact = [v.recipient_contact_person, v.recipient_contact_display].filter((s) => s?.trim()).join('  ');
  const left: [string, { bold?: boolean; size?: number }][] = [
    [`견적번호   ${v.quote_no ?? ''}`, {}],
    [`견적일자   ${v.quote_date_ko || ''}`, {}],
    [`건    명   ${v.project_name ?? ''}`, {}],
    [`${v.recipient_name ?? ''}  귀하`, { bold: true, size: 13 }],
    [`담 당 자   ${contact}`, {}],
    ['아래와 같이 견적합니다.', {}],
  ];
  left.forEach(([text, style], i) => put(ws, `A${3 + i}:C${3 + i}`, text, style));

  put(ws, 'D3:D8', '공\n급\n자', { bold: true, align: 'center', fill: true, border: true });
  const label = (addr: string, text: string) => put(ws, addr, text, { bold: true, align: 'center', fill: true, border: true });
  const value = (range: string, text: string) => put(ws, range, text, { border: true });
  label('E3', '등록번호'); value('F3:H3', v.business_registration_no ?? '');
  label('E4', '상호'); value('F4', v.supplier_name ?? ''); label('G4', '대표자');
  // 가운데 정렬·한 줄 — 직인은 아래에서 '(인)' 위에 놓는다
  const repText = `${v.representative_name ?? ''}    (인)`;
  put(ws, 'H4', repText, { align: 'center', border: true, singleLine: true });
  label('E5', '주소'); value('F5:H5', v.company_address ?? '');
  label('E6', '업태'); value('F6', v.business_type ?? ''); label('G6', '종목'); value('H6', v.business_item ?? '');
  label('E7', '담당자'); value('F7', v.author ?? ''); label('G7', '연락처'); value('H7', v.company_phone_display ?? '');
  label('E8', '이메일'); value('F8:H8', v.company_email ?? '');

  // 상단 3~8행은 같은 높이 — 왼쪽 견적 정보가 오른쪽 공급자 표의 제각각 높이를 따라가지 않게(12-07 대장 지시).
  // 높이 = 이 6행 칸 중 가장 많은 줄(최소 2줄 높이 — 직인 자리), 왼쪽은 행마다 구분선
  const topLines = Math.min(MAX_ROW_LINES, Math.max(
    2,
    ...left.map(([text, style]) => wrapLines(text, Math.floor(usable(0, 1, 2) * 10 / (style.size ?? 10))).length),
    ...[[v.business_registration_no, usable(5, 6, 7)], [v.supplier_name, usable(5)], [v.company_address, usable(5, 6, 7)],
      [v.business_type, usable(5)], [v.business_item, usable(7)], [v.author, usable(5)], [v.company_phone_display, usable(7)],
      [v.company_email, usable(5, 6, 7)]].map(([text, width]) => wrapLines(String(text ?? ''), Number(width)).length),
  ));
  const topHeight = topLines * LINE_PT + 8;
  const SEP: Partial<Borders>['bottom'] = { style: 'thin', color: { argb: 'FFBFBFBF' } };
  for (let r = 3; r <= 8; r++) {
    ws.getRow(r).height = topHeight;
    for (let c = 1; c <= 3; c++) ws.getCell(r, c).border = { ...(r === 3 ? { top: SEP } : {}), bottom: SEP };
  }

  const sealMime = params.sealBuffer ? detectImageMime(params.sealBuffer) : null;
  if (params.sealBuffer && (sealMime === 'image/png' || sealMime === 'image/jpeg')) {
    const imageId = workbook.addImage({ buffer: params.sealBuffer as unknown as ArrayBuffer, extension: sealMime === 'image/png' ? 'png' : 'jpeg' });
    // H4(0부터 셈: 열 7·행 3) 가운데 정렬 글의 '(인)' 위. 소수 열 위치(col: 7.5)는 exceljs 가 기본 열 너비로 환산해
    // 넓힌 열에서 왼쪽으로 쏠린다(12-07 실측) → EMU(1px=9525) 오프셋으로 직접 놓는다.
    // 열 너비 1 ≈ 7px(+5), 행 1pt = 4/3px, 10pt 글자 폭 ≈ 표시 폭 1당 6.5px, '(인)' 폭 ≈ 21px
    const EMU = 9525;
    const CELL_PX = WIDTHS[7] * 7 + 5;
    const rowPx = Math.round(topHeight * 4 / 3);
    const seal = Math.min(40, rowPx - 6);
    const textPx = displayWidth(repText) * 6.5;
    const inCenter = (CELL_PX + textPx) / 2 - 10.5;
    const sealLeft = Math.min(CELL_PX - seal, Math.max(0, Math.round(inCenter - seal / 2)));
    ws.addImage(imageId, {
      tl: { nativeCol: 7, nativeColOff: sealLeft * EMU, nativeRow: 3, nativeRowOff: Math.round((rowPx - seal) / 2) * EMU },
      ext: { width: seal, height: seal },
    } as unknown as Parameters<Worksheet['addImage']>[1]);
  }

  // 품목 표
  const headRow = 12;
  const first = headRow + 1;
  const rowCount = Math.max(quote.lines.length, MIN_ITEM_ROWS);
  const last = first + rowCount - 1;
  const sumRow = last + 1;
  const totalRow = last + 2;
  const F = `F${first}:F${last}`;
  const G = `G${first}:G${last}`;

  // 합계금액(한글) — 총액 칸을 따라간다. 계산된 품목이 없으면 PDF 처럼 손으로 쓸 빈 칸
  put(ws, 'A10:C10', `합계금액\n${v.quote_total_note ?? ''}`, { bold: true, align: 'center', fill: true, border: true });
  const korean = `IFERROR(NUMBERSTRING(F${totalRow},1),TEXT(F${totalRow},"[DBNum4][$-412]General"))`;
  put(ws, 'D10:H10', {
    formula: `IF(COUNT(${F})=0,"${QUOTE_BLANK_TOTAL}","일금 "&${korean}&"원정 ("&TEXT(F${totalRow},"#,##0")&"원)")`,
    result: v.quote_total_korean ?? QUOTE_BLANK_TOTAL,
  }, { bold: true, size: 12, border: true });
  ws.getRow(10).height = 34;

  ['No', '품명', '규격', '수량', v.quote_price_head || '단가', '공급가액', '세액', '비고'].forEach((text, i) => {
    label(`${String.fromCharCode(65 + i)}${headRow}`, text);
  });
  ws.getRow(headRow).height = 24;

  for (let i = 0; i < rowCount; i++) {
    const r = first + i;
    const line = quote.lines[i];
    const qty = line ? quantityCell(line.qty) : { value: null };
    const price = line ? priceCell(line.price) : { value: null };
    const f = lineFormulas(r, vatMode);
    put(ws, `A${r}`, i + 1, { align: 'center', border: true });
    put(ws, `B${r}`, line?.name || null, { border: true });
    put(ws, `C${r}`, line?.spec || null, { border: true });
    put(ws, `D${r}`, qty.value, { align: 'center', numFmt: qty.numFmt, border: true });
    put(ws, `E${r}`, price.value, { align: 'right', numFmt: price.numFmt ?? '#,##0', border: true });
    put(ws, `F${r}`, { formula: f.supply, result: line?.supply ?? '' }, { align: 'right', numFmt: '#,##0', border: true });
    put(ws, `G${r}`, { formula: f.tax, result: line?.tax ?? '' }, { align: 'right', numFmt: '#,##0', border: true });
    put(ws, `H${r}`, line?.note || null, { border: true });
    ws.getRow(r).height = 22;
    if (line) fitHeight(ws, r, line.name, 22, 22);
  }

  put(ws, `A${sumRow}:E${sumRow}`, '합 계', { bold: true, align: 'center', fill: true, border: true });
  put(ws, `F${sumRow}`, { formula: `IF(COUNT(${F})=0,"",SUM(${F}))`, result: quote.hasAmount ? quote.supply : '' }, { bold: true, align: 'right', numFmt: '#,##0', border: true });
  put(ws, `G${sumRow}`, { formula: `IF(COUNT(${F})=0,"",SUM(${G}))`, result: quote.hasAmount ? quote.tax : '' }, { bold: true, align: 'right', numFmt: '#,##0', border: true });
  put(ws, `H${sumRow}`, null, { border: true });
  put(ws, `A${totalRow}:E${totalRow}`, '총 액 (공급가액 + 세액)', { bold: true, align: 'center', fill: true, border: true });
  put(ws, `F${totalRow}:H${totalRow}`, {
    formula: `IF(COUNT(${F})=0,"",F${sumRow}+G${sumRow})`, result: quote.hasAmount ? quote.total : '',
  }, { bold: true, align: 'right', numFmt: '#,##0', border: true });
  ws.getRow(sumRow).height = 24;
  ws.getRow(totalRow).height = 24;

  // 조건
  let r = totalRow + 2;
  for (const [name, text] of [['유효기간', v.valid_period], ['납기', v.delivery_terms], ['결제조건', v.payment_terms], ['특기사항', v.special_notes]] as const) {
    // 값 칸 C:H 폭 = 14+8+13+14+12+14 = 75 → 한글 약 37자/줄
    const chunks = chunkRows(text ?? '', 72);
    label(chunks.length > 1 ? `A${r}:B${r + chunks.length - 1}` : `A${r}:B${r}`, name);
    chunks.forEach((chunk, i) => {
      value(`C${r + i}:H${r + i}`, chunk);
      fitHeight(ws, r + i, chunk, 72, 22);
    });
    r += chunks.length;
  }
  put(ws, `A${r + 1}:H${r + 1}`, '본 견적서는 위 유효기간 내에서만 유효합니다.', { align: 'center', size: 9 });

  ws.pageSetup = {
    paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    printArea: `A1:H${r + 1}`,
  };

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return {
    buffer,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
    fileName: `${params.title}.xlsx`,
  };
}
