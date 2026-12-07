/**
 * DOCX 렌더러 — 주간업무 전용
 */

import {
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  VerticalAlign,
  HeightRule,
} from 'docx';
import {
  ALL_BORDERS,
  NO_TABLE_BORDERS,
  leaveLabelCell,
  leaveValueCell,
  approvalSignParagraph,
  approvalBoxLabelCell,
} from '../shared';
import { collapseRepeatedDates, groupRowsByProject, workLayoutOf, workRowsHaveProgress } from '@/lib/documents/weekly-work-rows';

export function buildWeeklyReportDocxChildren(
  r: Record<string, string>,
  fontFamily: string,
  fontSize: number,
  documentInputs?: Record<string, string>,
): (Paragraph | Table)[] {
  const elements: (Paragraph | Table)[] = [];
  const LABEL_W = 21;
  const VALUE_W = 29;

  // 결재란 (담당/팀장/대표, 서명=담당)
  const emptyApprovalCell = (widthPct: number) => new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    borders: ALL_BORDERS,
    verticalAlign: VerticalAlign.CENTER,
    children: [new Paragraph({ children: [new TextRun({ text: '' })] })],
  });
  const approvalBox = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [
        approvalBoxLabelCell('담당', fontFamily, fontSize, 33),
        approvalBoxLabelCell('팀장', fontFamily, fontSize, 33),
        approvalBoxLabelCell('대표', fontFamily, fontSize, 34),
      ] }),
      new TableRow({
        height: { value: 1100, rule: HeightRule.ATLEAST },
        children: [
          new TableCell({ width: { size: 33, type: WidthType.PERCENTAGE }, borders: ALL_BORDERS, verticalAlign: VerticalAlign.CENTER, children: [approvalSignParagraph(documentInputs?.signature_image_src)] }),
          emptyApprovalCell(33),
          emptyApprovalCell(34),
        ],
      }),
    ],
  });

  // 상단: 제목(좌) + 결재란(우)
  elements.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: NO_TABLE_BORDERS,
    rows: [
      new TableRow({ children: [
        new TableCell({
          width: { size: 58, type: WidthType.PERCENTAGE },
          borders: NO_TABLE_BORDERS,
          verticalAlign: VerticalAlign.CENTER,
          children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: r.report_title || '주간업무', bold: true, size: fontSize + 14, font: fontFamily })] })],
        }),
        new TableCell({
          width: { size: 42, type: WidthType.PERCENTAGE },
          borders: NO_TABLE_BORDERS,
          verticalAlign: VerticalAlign.TOP,
          children: [approvalBox],
        }),
      ] }),
    ],
  }));

  elements.push(new Paragraph({ spacing: { after: 300 } }));

  // 메타 표 (부서/작성자 · 보고기간/작성일)
  const writer = `${r.author ?? ''}${r.author_position ? ` ${r.author_position}` : ''}`.trim();
  elements.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [
        leaveLabelCell('부서', fontFamily, fontSize, 1, LABEL_W),
        leaveValueCell(r.author_department ?? '', fontFamily, fontSize, 1, VALUE_W),
        leaveLabelCell('작성자', fontFamily, fontSize, 1, LABEL_W),
        leaveValueCell(writer, fontFamily, fontSize, 1, VALUE_W),
      ] }),
      new TableRow({ children: [
        leaveLabelCell('보고기간', fontFamily, fontSize, 1, LABEL_W),
        leaveValueCell(r.report_period ?? '', fontFamily, fontSize, 1, VALUE_W),
        leaveLabelCell('작성일', fontFamily, fontSize, 1, LABEL_W),
        leaveValueCell(r.report_date_ko ?? r.report_date ?? '', fontFamily, fontSize, 1, VALUE_W),
      ] }),
    ],
  }));

  elements.push(new Paragraph({ spacing: { after: 160 } }));

  // 금주 업무 표 (헤더 + 동적 행)
  let workRows: Array<Record<string, string>> = [];
  try {
    const parsed = JSON.parse(documentInputs?.work_rows || r.work_rows || '[]');
    if (Array.isArray(parsed)) workRows = parsed as Array<Record<string, string>>;
  } catch {
    // 파싱 실패 시 빈 표
  }
  workRows = workRows.filter((x) => x && (x.date || x.content || x.progress || x.note || x.project));
  // 프로젝트별 문서(12-07): 프로젝트당 한 줄, 내용 칸에 작업을 줄바꿈으로(2개 이상이면 '·'), 진행율·비고는 프로젝트당 하나 — HTML 과 같은 규칙
  const projectLayout = workLayoutOf({ ...r, ...documentInputs }) === 'project';
  if (projectLayout) {
    workRows = groupRowsByProject(workRows.map((x) => ({
      date: x.date ?? '', content: x.content ?? '', progress: x.progress ?? '', note: x.note ?? '', project: x.project ?? '',
    }))).map((g) => ({
      date: g.project, content: g.contents.map((c) => (g.contents.length > 1 ? `· ${c}` : c)).join('\n'), progress: g.progress, note: g.note,
    }));
  }
  // 진행율 칸은 진행율이 있는 문서에만(HTML 양식과 같은 규칙). 날짜 칸은 '12/01 (화)'(9자) 폭 —
  // Word·한글은 글꼴(11pt)·셀 여백이 커서 HTML(14%)보다 2%p 넓게 둬 줄바꿈 여유 확보(반증 검토 MED)
  const progress = workRowsHaveProgress(workRows);
  if (!projectLayout) workRows = collapseRepeatedDates(workRows);
  // 첫 칸 = 날짜(이전 문서) 또는 프로젝트(묶은 뒤 date 자리에 프로젝트명)
  const DATE_W = projectLayout ? 20 : 16, CONTENT_W = (progress ? 54 : 66) - (projectLayout ? 4 : 0), PROG_W = 12, NOTE_W = 18;
  const workTableRows: TableRow[] = [
    new TableRow({ children: [
      leaveLabelCell(projectLayout ? '프로젝트' : '날짜', fontFamily, fontSize, 1, DATE_W),
      leaveLabelCell('내용', fontFamily, fontSize, 1, CONTENT_W),
      ...(progress ? [leaveLabelCell('진행율', fontFamily, fontSize, 1, PROG_W)] : []),
      leaveLabelCell('비고', fontFamily, fontSize, 1, NOTE_W),
    ] }),
  ];
  const bodyRows = workRows.length ? workRows : [{ date: '', content: '', progress: '', note: '' }];
  for (const row of bodyRows) {
    workTableRows.push(new TableRow({
      // 최소 높이는 한 줄 기준(HTML 9mm와 맞춤) — 긴 내용은 ATLEAST 라 글 길이만큼 늘어난다
      height: { value: 510, rule: HeightRule.ATLEAST },
      children: [
        leaveValueCell(row.date ?? '', fontFamily, fontSize, 1, DATE_W),
        leaveValueCell(row.content ?? '', fontFamily, fontSize, 1, CONTENT_W, VerticalAlign.TOP),
        ...(progress ? [leaveValueCell(row.progress ?? '', fontFamily, fontSize, 1, PROG_W)] : []),
        leaveValueCell(row.note ?? '', fontFamily, fontSize, 1, NOTE_W, VerticalAlign.TOP),
      ],
    }));
  }
  elements.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: workTableRows }));

  elements.push(new Paragraph({ spacing: { after: 160 } }));

  // 차주 할 일 박스
  elements.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [leaveLabelCell('차주 할 일', fontFamily, fontSize, 1, 100)] }),
      new TableRow({
        height: { value: 2400, rule: HeightRule.ATLEAST },
        children: [leaveValueCell(r.next_week_plan ?? '', fontFamily, fontSize, 1, 100, VerticalAlign.TOP)],
      }),
    ],
  }));

  return elements;
}
