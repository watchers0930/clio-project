import { isUserSettableStatus } from '@/lib/documents/document-status';
import { BASE_AUTO_MARK, WEEK_AUTO_FIELDS, weekFieldMax, type WeekAutoFields } from '@/lib/documents/weekly-work-rows';
import { isEditVersion } from '@/lib/documents/edit-version';

/** Validate the existing PATCH contract without transforming or rewriting content. */
export type DocumentUpdate = { content?: string; title?: string; status?: string };
export function validateDocumentUpdate(body: unknown):
  | { ok: true; updates: DocumentUpdate; baseAutoMarks?: string[]; baseWeekFields?: WeekAutoFields; baseEditVersion?: number }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '요청 본문은 객체여야 합니다.' };
  }
  const record = body as Record<string, unknown>;
  const updates: DocumentUpdate = {};
  for (const key of ['content', 'title', 'status'] as const) {
    if (!Object.hasOwn(record, key)) continue;
    if (typeof record[key] !== 'string') return { ok: false, error: `${key}는 문자열이어야 합니다.` };
    updates[key] = record[key];
  }
  if (updates.title !== undefined && !updates.title.trim()) {
    return { ok: false, error: '문서 제목을 입력해 주세요.' };
  }
  // 결재 상태(in_approval/approved/rejected)는 결재 API만 설정한다 — PATCH는 초안·완료만.
  if (updates.status !== undefined && !isUserSettableStatus(updates.status)) {
    return { ok: false, error: '유효하지 않은 문서 상태입니다.' };
  }
  if (!Object.keys(updates).length) return { ok: false, error: '수정할 내용이 없습니다.' };
  // 화면이 문서를 불러올 때 본 자동 행 표식 — 저장 대상이 아니라 병합 기준(없으면 옛 화면: 병합하지 않음)
  let baseAutoMarks: string[] | undefined;
  if (Object.hasOwn(record, 'baseAutoMarks')) {
    const marks = record.baseAutoMarks;
    if (!Array.isArray(marks) || marks.length > 200 || !marks.every((m) => typeof m === 'string' && BASE_AUTO_MARK.test(m))) {
      return { ok: false, error: 'baseAutoMarks 형식이 올바르지 않습니다.' };
    }
    baseAutoMarks = marks as string[];
  }
  // 화면이 불러올 때의 보고기간·작성일·차주 할 일 — 화면이 바꾸지 않은 칸을 가려내는 기준
  let baseWeekFields: WeekAutoFields | undefined;
  if (Object.hasOwn(record, 'baseWeekFields')) {
    const raw = record.baseWeekFields;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'baseWeekFields 형식이 올바르지 않습니다.' };
    baseWeekFields = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!(WEEK_AUTO_FIELDS as readonly string[]).includes(key) || typeof value !== 'string' || value.length > weekFieldMax(key)) {
        return { ok: false, error: 'baseWeekFields 형식이 올바르지 않습니다.' };
      }
      baseWeekFields[key as (typeof WEEK_AUTO_FIELDS)[number]] = value;
    }
  }
  // 화면이 불러올 때 본 수정 번호(082) — 저장 충돌 확인 기준(없으면 옛 화면: 확인 없이 저장)
  let baseEditVersion: number | undefined;
  if (Object.hasOwn(record, 'baseEditVersion')) {
    if (!isEditVersion(record.baseEditVersion)) return { ok: false, error: 'baseEditVersion 형식이 올바르지 않습니다.' };
    baseEditVersion = record.baseEditVersion;
  }
  return {
    ok: true, updates,
    ...(baseAutoMarks ? { baseAutoMarks } : {}),
    ...(baseWeekFields ? { baseWeekFields } : {}),
    ...(baseEditVersion !== undefined ? { baseEditVersion } : {}),
  };
}
