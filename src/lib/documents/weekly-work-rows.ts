/**
 * 주간업무 '금주 업무'(work_rows) 구조 계약 — 화면 편집기(WeeklyWorkRowsEditor)와 서버 PATCH 검증이 같은 파서를 쓴다.
 * 순수 함수.
 */
export interface WorkRow {
  date: string;
  /** 프로젝트명(12-07 프로젝트별 주간업무) — 프로젝트 표 문서에서 첫 칸. 날짜는 정렬·자동기록용으로 데이터에만 남는다 */
  project?: string;
  /** 자동기록이 마지막으로 넣은 프로젝트(숨은 칸) — project 가 이 값과 같으면 사람이 안 고친 것이라 AI 값으로 갱신 */
  autoProject?: string;
  content: string;
  progress: string;
  note: string;
  /** 자동기록 행 표식(항목 id 앞 8자.내용 해시 4자) — 화면·PDF·HWP 에 그리지 않는 숨은 칸. 비고는 사람 몫으로 둔다 */
  auto?: string;
}
export const AUTO_MARK = /^[0-9a-f]{8}\.[0-9a-f]{4}$/;

/** 손상 데이터는 ok:false — 표로 편집·저장하지 않는다(정상 새 행으로 덮어쓰기 방지) */
export function parseWorkRows(value: string): { ok: true; rows: WorkRow[] } | { ok: false } {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return { ok: true, rows: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(parsed)) return { ok: false };
  const rows: WorkRow[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false };
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || typeof r.content !== 'string'
      || typeof r.progress !== 'string' || typeof r.note !== 'string') {
      return { ok: false };
    }
    // 표식은 형식이 맞을 때만 유지 — 편집·저장을 거쳐도 자동 행 식별이 끊기지 않게
    if (r.project !== undefined && typeof r.project !== 'string') return { ok: false };
    rows.push({ date: r.date, content: r.content, progress: r.progress, note: r.note,
      ...(typeof r.project === 'string' ? { project: r.project } : {}),
      ...(typeof r.autoProject === 'string' ? { autoProject: r.autoProject } : {}),
      ...(typeof r.auto === 'string' && AUTO_MARK.test(r.auto) ? { auto: r.auto } : {}) });
  }
  return { ok: true, rows };
}

/** 옛 방식 표식 — 비고 칸의 [자동#id8.hash4](v7.110.3 전). 자동기록 반영 때 숨은 칸으로 옮겨진다 */
export const NOTE_AUTO_MARK = /\[자동#([0-9a-f]{8})\.([0-9a-f]{4})\]/g;

/** 이 행에 붙은 항목 표식(id 앞 8자) 전부 — 숨은 칸 + 옛 비고 표식(자동기록 rows.ts 의 marks 와 같은 기준) */
export const autoRowIds = (row: WorkRow): string[] => [
  ...(row.auto && AUTO_MARK.test(row.auto) ? [row.auto.slice(0, 8)] : []),
  ...[...row.note.matchAll(NOTE_AUTO_MARK)].map((m) => m[1]),
];

export const BASE_AUTO_MARK = /^[0-9a-f]{8}$/;

/**
 * 화면 저장이 '그 사이 추가된 자동 행'을 덮어쓰지 않게 한다(편집창을 열어 둔 동안 AI 연결이 넣은 행 유실 방지).
 * - current: 지금 DB 행 / submitted: 화면이 보낸 행 / seen: 화면이 문서를 불러올 때 본 자동 행 표식
 * - 화면이 본 적 없고(seen 에 없음) 보낸 행에도 없는 자동 행만 되살린다. 본 뒤에 지운 행은 사용자의 삭제이므로 그대로 둔다.
 * - 자리는 DB 에서 바로 앞에 있던 자동 행 뒤(없으면 맨 앞) — 날짜순 자동 행 묶음이 흩어지지 않게.
 */
export function keepUnseenAutoRows(current: WorkRow[], submitted: WorkRow[], seen: readonly string[]): WorkRow[] {
  const seenSet = new Set(seen);
  const result = submitted.map((r) => ({ ...r }));
  const indexOf = (id: string) => result.findIndex((r) => autoRowIds(r).includes(id));
  let anchor = -1;
  for (const row of current) {
    // 자동 행 = 표식이 정확히 하나인 행(자동기록과 같은 기준) — 표식이 섞인 행은 사람 행
    const ids = autoRowIds(row);
    if (ids.length !== 1) continue;
    const id = ids[0];
    const at = indexOf(id);
    if (at >= 0) { anchor = at; continue; }
    if (seenSet.has(id)) continue;
    result.splice(anchor + 1, 0, { ...row });
    anchor += 1;
  }
  return result;
}

/** 자동기록이 함께 관리하는 칸 — 편집창을 열어 둔 사이 자동기록이 바꿀 수 있다 */
// next_week_plan: 클리오 커넥터가 쓰는 차주 할 일(085) — 화면이 안 바꿨으면 DB 값 유지(편집 번호를 올리지 않고도 옛 화면이 덮어쓰지 않게)
export const WEEK_AUTO_FIELDS = ['report_period', 'report_date', 'next_week_plan'] as const;
/** 화면 기준값 상한 — 보고기간·작성일은 짧은 칸, 차주 할 일은 긴 글(입력값 긴 글 상한과 같음) */
export const weekFieldMax = (key: string) => (key === 'next_week_plan' ? 50_000 : 200);
export type WeekAutoFields = Partial<Record<(typeof WEEK_AUTO_FIELDS)[number], string>>;

/**
 * 화면이 바꾸지 않은 보고기간·작성일·차주 할 일은 DB 값을 유지한다(next 를 고쳐 돌려줌).
 * 옛 화면 값이 그대로 저장되면 자동기록이 '사람이 고친 값'으로 보고 그 칸의 자동 갱신을 멈춘다.
 * base: 화면이 문서를 불러올 때의 값. 화면 값이 base 와 다르면 사용자가 고친 것이므로 그대로 둔다.
 */
export function keepUnchangedWeekFields(prev: Record<string, string>, next: Record<string, string>, base: WeekAutoFields): Record<string, string> {
  const result = { ...next };
  for (const key of WEEK_AUTO_FIELDS) {
    if (base[key] !== undefined && next[key] === base[key] && typeof prev[key] === 'string' && prev[key] !== base[key]) result[key] = prev[key];
  }
  return result;
}

/**
 * 표에 그릴 때만 쓰는 날짜 정리 — 바로 위 줄과 날짜가 같으면 비워 같은 날짜를 첫 줄에만 보인다(12-01 대장).
 * 저장 데이터는 그대로 둔다(편집 화면은 줄마다 날짜를 보이고, 줄을 지워도 날짜가 사라지지 않게).
 */
export function collapseRepeatedDates<T extends { date?: string }>(rows: T[]): T[] {
  // 요일 유무·공백 차이는 같은 날로 본다 — 사람이 쓴 '12/01 (화)' 아래 자동 줄 '12/01'이 와도 날짜를 두 번 보이지 않게(12-01 대장)
  const key = (d?: string) => (d ?? '').replace(/\s*\([일월화수목금토]\)\s*$/, '').replace(/\s+/g, '');
  return rows.map((row, i) => (i > 0 && row.date && key(row.date) === key(rows[i - 1].date) ? { ...row, date: '' } : row));
}

/**
 * 출력 표(화면·PDF·HWP)의 진행율 칸은 진행율이 적힌 줄이 하나라도 있는 문서에서만 보인다(12-01 대장 A안).
 * 편집기는 진행율 칸을 늘 보인다 — 새 문서에서도 적을 수 있게(12-07 피드백).
 */
export function workRowsHaveProgress(rows: Array<{ progress?: string }>): boolean {
  return rows.some((row) => typeof row.progress === 'string' && row.progress.trim() !== '');
}

/**
 * 금주 업무 표 모양(12-07 대장 '프로젝트별 주간업무') — 문서 입력값 work_layout.
 * 'project' = 프로젝트별(새 문서), 그 밖(없음) = 날짜별(이전 문서·결재 문서 모양 보존). 화면·PDF·DOCX·미리보기·편집기 공통.
 */
export const WORK_LAYOUT_KEY = 'work_layout';
export type WorkLayout = 'project' | 'date';
export const workLayoutOf = (inputs: Record<string, unknown> | null | undefined): WorkLayout =>
  inputs?.[WORK_LAYOUT_KEY] === 'project' ? 'project' : 'date';

/** 프로젝트명이 없는 작업을 모으는 이름(12-07 대장 결정) */
export const OTHER_PROJECT = '기타';
export const PROJECT_MAX = 40;

export interface ProjectGroup {
  project: string;
  /** 그 프로젝트의 작업 내역(문서 줄 순서, 날짜는 붙이지 않음 — 12-07 대장 결정) */
  contents: string[];
  /** 프로젝트당 하나 — 그 프로젝트 줄 중 처음 적힌 값(12-07 대장 결정) */
  progress: string;
  note: string;
  /** 처음 값과 다른 진행율·비고가 있어 출력에서 빠짐 */
  omitted?: boolean;
}

/** 같은 프로젝트로 볼 기준 — 유니코드 정규화·공백 정리·영문 대소문자 무시('MINTEQ'/'minteq', '베스트 라'/'베스트라' 아님 주의: 내부 공백은 하나로) */
const projectKey = (name: string) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** 줄들을 프로젝트별로 묶는다 — 프로젝트는 처음 나온 순서(표시는 처음 쓴 이름), 빈 줄은 뺀다. 프로젝트명이 비면 '기타' */
export function groupRowsByProject(rows: WorkRow[]): ProjectGroup[] {
  const groups: ProjectGroup[] = [];
  const byName = new Map<string, ProjectGroup>();
  for (const row of rows) {
    const content = row.content.trim();
    const progress = row.progress.trim();
    const note = row.note.replace(NOTE_AUTO_MARK, '').trim();
    const project = (row.project ?? '').trim();
    if (!content && !progress && !note && !project) continue;
    const name = project ? project.normalize('NFC').replace(/\s+/g, ' ') : OTHER_PROJECT;
    const key = projectKey(name);
    let group = byName.get(key);
    if (!group) {
      group = { project: name, contents: [], progress: '', note: '' };
      byName.set(key, group);
      groups.push(group);
    }
    if (content) group.contents.push(content);
    // 프로젝트당 진행율·비고는 하나(대장 결정) — 처음 값과 다른 값은 출력에서 빠지므로 표시해 둔다(편집기 안내용)
    if (progress && group.progress && group.progress !== progress) group.omitted = true;
    if (note && group.note && group.note !== note) group.omitted = true;
    if (!group.progress && progress) group.progress = progress;
    if (!group.note && note) group.note = note;
  }
  return groups;
}

/** 진행율·비고가 출력에서 빠지는 프로젝트 이름 — 편집기가 '첫 값만 출력' 안내를 띄울 때 */
export const projectsWithOmittedExtras = (rows: WorkRow[]) => groupRowsByProject(rows).filter((g) => g.omitted).map((g) => g.project);

