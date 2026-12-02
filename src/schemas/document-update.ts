import { isUserSettableStatus } from '@/lib/documents/document-status';
import { BASE_AUTO_MARK } from '@/lib/documents/weekly-work-rows';

/** Validate the existing PATCH contract without transforming or rewriting content. */
export type DocumentUpdate = { content?: string; title?: string; status?: string };
export function validateDocumentUpdate(body: unknown):
  | { ok: true; updates: DocumentUpdate; baseAutoMarks?: string[] }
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
  return { ok: true, updates, ...(baseAutoMarks ? { baseAutoMarks } : {}) };
}
