/**
 * 주간업무 '금주 업무'(work_rows) 구조 계약 — 화면 편집기(WeeklyWorkRowsEditor)와 서버 PATCH 검증이 같은 파서를 쓴다.
 * 순수 함수.
 */
export interface WorkRow {
  date: string;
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
    rows.push({ date: r.date, content: r.content, progress: r.progress, note: r.note,
      ...(typeof r.auto === 'string' && AUTO_MARK.test(r.auto) ? { auto: r.auto } : {}) });
  }
  return { ok: true, rows };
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
 * 진행율 칸은 진행율이 적힌 줄이 하나라도 있는 문서에서만 보인다 — 새 문서는 진행율 없이, 진행율을 쓴 기존 문서(결재 포함)는 그대로(12-01 대장 A안).
 * 표(화면·PDF·HWP)와 편집기가 같은 규칙을 쓴다.
 */
export function workRowsHaveProgress(rows: Array<{ progress?: string }>): boolean {
  return rows.some((row) => typeof row.progress === 'string' && row.progress.trim() !== '');
}
