import { escapeHtml } from '@/lib/utils/sanitize';
import type { TemplateBundle } from '@/lib/templates/template-schema';
import { formatSalaryAmount, formatPhoneNumber } from '@/lib/templates/standard-labor-contract';
import { applyShareTransferDisplay } from '@/lib/templates/share-transfer';
import { applyQuoteDisplay } from '@/lib/templates/quote';
import { collapseRepeatedDates, groupRowsByProject, workLayoutOf, workRowsHaveProgress, type WorkLayout } from '@/lib/documents/weekly-work-rows';

export interface TemplateRenderSection {
  key: string;
  title: string;
  bodyMarkdown: string;
}

export interface TemplateRenderData {
  isWorklog: boolean;
  replacements: Record<string, string>;
  sections: TemplateRenderSection[];
}

export function stripFencedCode(md: string) {
  if (md.startsWith('```markdown')) return md.replace(/^```markdown\s*\n?/, '').replace(/\n?```\s*$/, '');
  if (md.startsWith('```')) return md.replace(/^```\w*\s*\n?/, '').replace(/\n?```\s*$/, '');
  return md;
}

export function normalizeTitle(title: string): string {
  return title.replace(/\s*\(\d{4}-\d{2}-\d{2}\s+생성\)\s*$/, '').trim();
}

function extractReportDate(title: string): string {
  const match = title.match(/\((\d{4}-\d{2}-\d{2})\s+생성\)/);
  return match?.[1] ?? '';
}

function inferMetadata(markdown: string, title: string) {
  const lines = stripFencedCode(markdown).split('\n').map((line) => line.trim());
  const reportTitle = lines.find((line) => line.startsWith('# '))?.replace(/^# /, '').trim() || normalizeTitle(title);
  const subtitle = lines.find((line) => line && !line.startsWith('#') && !/^[-*] /.test(line)) || '';
  const authorLine = lines.find((line) => /작성자/.test(line));
  const dateLine = lines.find((line) => /작성일/.test(line));
  return {
    report_title: reportTitle,
    subtitle: subtitle === reportTitle ? '' : subtitle,
    author: authorLine?.split(/[:：]/).slice(1).join(':').trim() || '',
    report_date: dateLine?.split(/[:：]/).slice(1).join(':').trim() || extractReportDate(title),
  };
}

function extractSections(markdown: string): TemplateRenderSection[] {
  const lines = stripFencedCode(markdown).split('\n');
  const sections: TemplateRenderSection[] = [];
  let current: TemplateRenderSection | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.startsWith('## ')) {
      if (current) {
        sections.push({
          key: current.key,
          title: current.title,
          bodyMarkdown: current.bodyMarkdown.trim(),
        });
      }
      const title = line.replace(/^## /, '').trim();
      current = { key: title.replace(/\s+/g, '_').toLowerCase(), title, bodyMarkdown: '' };
      continue;
    }

    if (line.startsWith('# ')) continue;
    if (!current) continue;
    current.bodyMarkdown += `${line}\n`;
  }

  if (current) {
    sections.push({
      key: current.key,
      title: current.title,
      bodyMarkdown: current.bodyMarkdown.trim(),
    });
  }

  return sections;
}

function getSectionBodyFromInputs(sectionTitle: string, documentInputs?: Record<string, string>) {
  if (!documentInputs) return '';
  const normalized = sectionTitle.replace(/\s+/g, '');
  if (normalized.includes('금일업무')) return documentInputs.today_work || '';
  if (normalized.includes('명일업무') || normalized.includes('익일업무') || normalized.includes('차일업무')) return documentInputs.tomorrow_work || '';
  if (normalized === '비고' || normalized.includes('특이사항')) return documentInputs.note || '';
  // 회의록: 회의 내용(요약)·회의 결과 섹션을 직접 입력값에서 채운다
  if (normalized.includes('회의내용')) return documentInputs.meeting_summary || '';
  if (normalized.includes('회의결과')) return documentInputs.meeting_result || '';
  return '';
}


function multilineToListItems(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, ''))
    .filter(Boolean)
    .map((line) => `<li><p align="left" style="line-height: 115%; margin-bottom: 0cm">${escapeHtml(line)}</p></li>`)
    .join('\n');
}

function interpolateTemplateValue(value: string, replacements: Record<string, string>) {
  return value.replace(/\{\{([^}]+)\}\}/g, (_match, key: string) => replacements[key.trim()] ?? '');
}

function parseWorkRowsForRender(raw: string | undefined | null): Array<Record<string, string>> {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is Record<string, string> =>
      row !== null && typeof row === 'object' && !Array.isArray(row)
      && ['date', 'content', 'progress', 'note', 'project'].every((key) => row[key] === undefined || typeof row[key] === 'string'))
      .filter((r) => r.date || r.content || r.progress || r.note || r.project);
  } catch {
    return []; // 파싱 실패 시 빈 표로 처리
  }
}

/** 렌더용 줄 → 프로젝트 묶음(공용 groupRowsByProject) */
function projectGroupsForRender(raw: string | undefined | null) {
  return groupRowsByProject(parseWorkRowsForRender(raw).map((r) => ({
    date: r.date ?? '', content: r.content ?? '', progress: r.progress ?? '', note: r.note ?? '', project: r.project ?? '',
  })));
}

/**
 * 주간업무 표 머리(colgroup+thead) — 진행율이 있는 문서만 진행율 칸을 둔다(workRowsHaveProgress).
 * layout 'project'(12-07 프로젝트별 주간업무): 첫 칸이 프로젝트, 같은 프로젝트는 한 줄로 묶는다
 */
export function buildWorkRowsHeadHtml(raw: string | undefined | null, layout: WorkLayout = 'date'): string {
  if (layout === 'project') {
    return projectGroupsForRender(raw).some((g) => g.progress)
      ? '<colgroup><col class="c-project"/><col class="c-content-p"/><col class="c-progress"/><col class="c-note"/></colgroup>\n<thead><tr><th>프로젝트</th><th>내용</th><th>진행율</th><th>비고</th></tr></thead>'
      : '<colgroup><col class="c-project"/><col class="c-content-p-wide"/><col class="c-note"/></colgroup>\n<thead><tr><th>프로젝트</th><th>내용</th><th>비고</th></tr></thead>';
  }
  const progress = workRowsHaveProgress(parseWorkRowsForRender(raw));
  return progress
    ? '<colgroup><col class="c-date"/><col class="c-content"/><col class="c-progress"/><col class="c-note"/></colgroup>\n<thead><tr><th>날짜</th><th>내용</th><th>진행율</th><th>비고</th></tr></thead>'
    : '<colgroup><col class="c-date"/><col class="c-content-wide"/><col class="c-note"/></colgroup>\n<thead><tr><th>날짜</th><th>내용</th><th>비고</th></tr></thead>';
}

/**
 * 주간업무 금주 업무 행(JSON 배열) → 표 tbody <tr> 조각. 입력이 없으면 빈 행 1개로 표 형태 유지. 같은 날짜는 첫 줄에만.
 * layout 'project': 프로젝트당 한 줄, 내용 칸에 그 프로젝트의 작업을 줄바꿈으로(2개 이상이면 '·'), 진행율·비고는 프로젝트당 하나
 */
export function buildWorkRowsHtml(raw: string | undefined | null, layout: WorkLayout = 'date'): string {
  if (layout === 'project') {
    const groups = projectGroupsForRender(raw);
    const progressCol = groups.some((g) => g.progress);
    if (groups.length === 0) return progressCol ? '<tr><td class="project">&nbsp;</td><td></td><td></td><td></td></tr>' : '<tr><td class="project">&nbsp;</td><td></td><td></td></tr>';
    return groups.map((g) => {
      const lines = g.contents.map((c) => escapeHtml(g.contents.length > 1 ? `· ${c}` : c)).join('<br/>');
      return `<tr><td class="project">${escapeHtml(g.project)}</td><td>${lines}</td>` +
        (progressCol ? `<td class="center">${escapeHtml(g.progress)}</td>` : '') + `<td>${escapeHtml(g.note)}</td></tr>`;
    }).join('\n');
  }
  const rows = parseWorkRowsForRender(raw);
  const progress = workRowsHaveProgress(rows);
  const cells = collapseRepeatedDates(rows).map((r) =>
    `<tr><td class="center">${escapeHtml(r.date ?? '')}</td><td>${escapeHtml(r.content ?? '')}</td>` +
    (progress ? `<td class="center">${escapeHtml(r.progress ?? '')}</td>` : '') + `<td>${escapeHtml(r.note ?? '')}</td></tr>`,
  );
  if (cells.length === 0) {
    return '<tr><td class="center">&nbsp;</td><td></td><td></td></tr>';
  }
  return cells.join('\n');
}

function formatKoreanDate(value: string) {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return trimmed;
  const [, year, month, day] = match;
  return `${year}년 ${Number(month)}월 ${Number(day)}일`;
}

export function buildTemplateRenderData(params: {
  markdown: string;
  title: string;
  templateBundle: TemplateBundle;
  documentInputs?: Record<string, string>;
}): TemplateRenderData {
  const { markdown, title, templateBundle, documentInputs } = params;
  const inferred = inferMetadata(markdown, title);
  const extractedSections = extractSections(markdown);
  const replacements: Record<string, string> = {
    report_title: documentInputs?.report_title || inferred.report_title || normalizeTitle(title),
    subtitle: documentInputs?.subtitle || inferred.subtitle || '',
    author: documentInputs?.author || inferred.author || '',
    report_date: documentInputs?.report_date || inferred.report_date || '',
    author_department: documentInputs?.author_department || '',
    author_position: documentInputs?.author_position || '',
    report_time: documentInputs?.report_time || '',
    report_no: documentInputs?.report_no || '',
    source_file_names: documentInputs?.source_file_names || '',
    source_file_count: documentInputs?.source_file_count || '',
    source_file_summary: documentInputs?.source_file_summary || '',
  };

  if (replacements.report_date) {
    replacements.report_date_ko = formatKoreanDate(replacements.report_date);
  }

  Object.entries(documentInputs ?? {}).forEach(([key, value]) => {
    replacements[key] = value;
    if (key.endsWith('_items')) {
      replacements[`${key}_html`] = multilineToListItems(value || '');
    }
  });

  for (const field of templateBundle.fields) {
    const hasInputValue = Object.prototype.hasOwnProperty.call(documentInputs ?? {}, field.key);
    // 입력 안내문(placeholder)은 값이 아니다 — 미입력 칸은 기본값만 쓰고 비워 둔다.
    // (안내문이 값으로 들어가면 연락처 하이픈 등 파생값이 예시 번호로 인쇄되고, DOCX 는 '예: ...'가 그대로 찍혔다)
    const fallbackValue = field.defaultValue || '';
    // {{키}} 치환은 양식 기본값에만 — 사용자가 쓴 '{{…}}' 글자는 그대로 둔다(예전엔 건명 '{{report_title}} 건'이
    // '견적서 건'으로, 품목명 '{{abc}}'가 빈칸으로 바뀌었다. 12-07 운영 입력값 36건 중 '{{키}}' 포함 0건 확인 후 변경)
    const usesDefault = !hasInputValue && !replacements[field.key];
    replacements[field.key] = usesDefault
      ? interpolateTemplateValue(fallbackValue, replacements)
      : hasInputValue ? (documentInputs?.[field.key] ?? '') : replacements[field.key];
    if (field.type === 'date') {
      replacements[`${field.key}_ko`] = formatKoreanDate(replacements[field.key]);
    }
    if (field.type === 'checkbox' || field.type === 'select') {
      const selected = replacements[field.key].split(',').map((v) => v.trim()).filter(Boolean);
      (field.options ?? []).forEach((option, index) => {
        replacements[`${field.key}_opt${index}`] = selected.includes(option) ? '☑' : '☐';
      });
      replacements[`${field.key}_display`] = selected.join(', ');
    }
    if (field.key.endsWith('_items')) {
      const itemsValue = hasInputValue ? (documentInputs?.[field.key] ?? '') : interpolateTemplateValue(fallbackValue, replacements);
      replacements[`${field.key}_html`] = multilineToListItems(itemsValue);
    }
  }

  // 주간업무: 금주 업무 행(work_rows JSON 배열) → 표 tbody <tr> 조각(work_rows_html)
  if (Object.prototype.hasOwnProperty.call(replacements, 'work_rows')) {
    const layout = workLayoutOf(replacements);
    replacements.work_rows_html = buildWorkRowsHtml(replacements.work_rows, layout);
    replacements.work_rows_head_html = buildWorkRowsHeadHtml(replacements.work_rows, layout);
  }

  // 표준근로계약서: 정규직이 아닐 때만 계약기간 표시 문자열 구성
  if (replacements.employment_type && replacements.employment_type !== '정규직') {
    const startDate = replacements.employment_period_start_ko || replacements.employment_period_start || '';
    const endDate = replacements.employment_period_end_ko || replacements.employment_period_end || '';
    replacements.employment_period_display = (startDate || endDate) ? `(계약기간 : ${startDate} ~ ${endDate})` : '';
  } else {
    replacements.employment_period_display = '';
  }

  // 표준근로계약서: 임금액 천단위 콤마+한글 병기, 근로자 연락처 하이픈 자동
  if (replacements.salary_amount !== undefined) {
    replacements.salary_amount_display = formatSalaryAmount(replacements.salary_amount);
  }
  if (replacements.employee_contact !== undefined) {
    replacements.employee_contact_display = formatPhoneNumber(replacements.employee_contact);
  }
  applyShareTransferDisplay(replacements);
  applyQuoteDisplay(replacements);

  // SQL leave_balance가 정책의 유일 출처다. 서버 집계 스냅샷을 보존하고,
  // 동기 미리보기에는 공휴일·신청 내역 없는 임의 계산값을 표시하지 않는다.
  if (replacements.hire_date && !replacements.remaining_leave_days?.trim()) {
    replacements.remaining_leave_days = '서버 확인 필요';
  }

  const sections = templateBundle.sections.map((section, index) => {
    const matched = extractedSections.find((item) => item.title.replace(/\s+/g, '') === section.title.replace(/\s+/g, '')) || extractedSections[index];
    const inputBody = getSectionBodyFromInputs(section.title, documentInputs);
    replacements[`${section.key}_title`] = matched?.title || section.title;
    replacements[`${section.key}_body`] = matched?.bodyMarkdown || inputBody || '';
    return {
      key: section.key,
      title: matched?.title || section.title,
      bodyMarkdown: matched?.bodyMarkdown || inputBody || '',
    };
  });

  const isWorklog = sections.some((section) => {
    const normalized = section.title.replace(/\s+/g, '');
    return normalized.includes('금일업무') || normalized.includes('명일업무') || normalized.includes('익일업무');
  });

  return {
    isWorklog,
    replacements,
    sections,
  };
}
