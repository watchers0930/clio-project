import type { TemplateBundle } from '@/lib/templates/template-schema';
import { formatSalaryAmount, formatPhoneNumber } from '@/lib/templates/standard-labor-contract';
import { applyShareTransferDisplay } from '@/lib/templates/share-transfer';
import { applyQuoteDisplay } from '@/lib/templates/quote';
import { isWeeklyReportTemplateName } from '@/lib/templates/weekly-report';
import { buildWorkRowsHeadHtml, buildWorkRowsHtml } from '@/lib/renderers/template-render-data';

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function formatKoreanDate(value: string) {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return trimmed;
  const [, year, month, day] = match;
  return `${year}년 ${Number(month)}월 ${Number(day)}일`;
}

function markdownFragmentToHtml(md: string) {
  let html = md.trim();
  if (!html) return '<p class="preview-empty">내용이 비어 있습니다.</p>';

  html = escapeHtml(html);
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/^[-*] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

  return html
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => (/^<(h1|h2|h3|ul)/.test(block) ? block : `<p>${block.replace(/\n/g, '<br/>')}</p>`))
    .join('\n');
}

export function buildTemplatePreviewData(bundle: TemplateBundle, name: string) {
  const replacements: Record<string, string> = {
    report_title: `${name || '문서'} 샘플 제목`,
    subtitle: '템플릿 미리보기용 부제목',
    author: '홍길동',
    author_department: '전략기획팀',
    author_position: '매니저',
    report_date: '2026-04-27',
    report_time: '10:30',
    source_file_count: '2',
    source_file_names: '사업계획서.pdf, 회의록.docx',
    source_file_summary: '선택한 소스 파일의 핵심 요약이 이 영역에 자동으로 반영됩니다.',
    today_work: '주요 실적 정리 및 리스크 검토',
    tomorrow_work: '후속 보고서 정리 및 의사결정안 작성',
    note: '사용자가 직접 입력한 메모나 AI 첨언이 반영됩니다.',
    demand_org: '한국OO공단',
    proposer_name: '클리오 주식회사',
    project_name: '문서 운영 플랫폼 고도화 사업',
    proposal_objective: '기관의 문서 운영 효율성과 협업 품질을 개선하기 위한 제안 목적이 이 영역에 반영됩니다.',
    scope_summary: '분석, 설계, 구축, 테스트, 교육, 안정화 등 핵심 수행 범위가 반영됩니다.',
    special_notes: '기관 요청사항, 제외 범위, 작성 메모가 이 영역에 반영됩니다.',
  };

  replacements.report_date_ko = formatKoreanDate(replacements.report_date);

  for (const field of bundle.fields) {
    const fallbackValue = field.defaultValue || field.placeholder || `${field.label} 샘플`;
    if (!replacements[field.key]) {
      replacements[field.key] = interpolateTemplateValue(fallbackValue, replacements);
    }
    if (field.type === 'date') {
      replacements[`${field.key}_ko`] = formatKoreanDate(replacements[field.key]);
    }
    if (field.type === 'checkbox' || field.type === 'select') {
      // 미리보기: 기본값이 있으면 그대로, 없으면 첫 옵션을 선택 샘플로 표시
      const source = (field.defaultValue || field.options?.[0] || '')
        .split(',').map((v) => v.trim()).filter(Boolean);
      replacements[field.key] = source.join(', ');
      (field.options ?? []).forEach((option, index) => {
        replacements[`${field.key}_opt${index}`] = source.includes(option) ? '☑' : '☐';
      });
      replacements[`${field.key}_display`] = source.join(', ');
    }
    if (field.key.endsWith('_items')) {
      replacements[`${field.key}_html`] = multilineToListItems(interpolateTemplateValue(fallbackValue, replacements));
    }
  }

  // 표준근로계약서: 정규직이 아닐 때만 계약기간 표시 (미리보기 기본값은 정규직→빈 문자열)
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

  bundle.sections.forEach((section, index) => {
    replacements[`${section.key}_title`] = section.title;
    replacements[`${section.key}_body`] = markdownFragmentToHtml(
      `${index + 1}. ${section.prompt}\n\n- 자동 입력 데이터와 AI 생성 결과가 이 영역에 반영됩니다.`
    );
  });

  // 주간업무: 미리보기는 빈 양식으로 보여준다(더미 인적·날짜 데이터 제거).
  // 제목만 양식명으로 두고 작성자/부서/직급/기간/차주 계획은 비운다.
  if (isWeeklyReportTemplateName(name)) {
    replacements.report_title = name;
    for (const key of ['author', 'author_department', 'author_position', 'report_date', 'report_date_ko', 'report_period', 'next_week_plan']) {
      replacements[key] = '';
    }
    // 금주 업무 표: 미리보기는 입력이 없으므로 빈 행 1개로 표 형태만 보여준다.
    replacements.work_rows_html = buildWorkRowsHtml('');
    replacements.work_rows_head_html = buildWorkRowsHeadHtml('');
  }

  return replacements;
}

export function renderTemplatePreviewHtml(bundle: TemplateBundle, name: string) {
  const replacements = buildTemplatePreviewData(bundle, name);
  const bodyHtml = bundle.layoutHtml.replace(/\{\{([^}]+)\}\}/g, (_match, key: string) => replacements[key.trim()] ?? '');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<style>
  body {
    margin: 0;
    padding: 24px;
    background: #f6f7fb;
    color: #1b1f2b;
    font-family: "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
  }
  .report-shell, .worklog-shell {
    max-width: 860px;
    margin: 0 auto;
    background: white;
    border: 1px solid #dde3ea;
    border-radius: 18px;
    padding: 28px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
  }
  .report-header {
    border-bottom: 2px solid #2e6ff2;
    padding-bottom: 18px;
    margin-bottom: 20px;
  }
  .report-header h1 {
    margin: 0;
    color: #2e6ff2;
    font-size: 28px;
  }
  .report-subtitle {
    margin: 8px 0 0;
    color: #667085;
  }
  .report-meta {
    display: flex;
    gap: 10px 16px;
    flex-wrap: wrap;
    margin-top: 12px;
    color: #475467;
    font-size: 13px;
  }
  .report-toc {
    margin: 0 0 24px;
    padding: 16px 18px;
    border-radius: 14px;
    background: #f8fafc;
    border: 1px solid #dde3ea;
  }
  .report-section {
    margin-bottom: 20px;
  }
  .report-section h2 {
    margin: 0 0 10px;
    padding-left: 10px;
    border-left: 4px solid #2e6ff2;
    font-size: 18px;
  }
  .section-body p {
    margin: 0 0 10px;
    line-height: 1.7;
  }
  .section-body ul {
    margin: 0;
    padding-left: 20px;
  }
  .preview-empty {
    color: #98a2b3;
  }
  .worklog-form-shell table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 16px;
  }
  .worklog-form-shell td,
  .worklog-form-shell th {
    border: 1px solid #cdd5df;
    padding: 8px 10px;
    vertical-align: top;
    font-size: 13px;
  }
  .worklog-form-shell p {
    margin: 0;
  }
  .worklog-form-shell .multiline-field {
    min-height: 72px;
    white-space: pre-wrap;
    line-height: 1.7;
  }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}
