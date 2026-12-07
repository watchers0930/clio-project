import { csrfFetch } from '@/hooks/csrf-client';
import { splitInputsContent } from '@/lib/documents/embedded-inputs';
import { autoRowIds, parseWorkRows, WEEK_AUTO_FIELDS, weekFieldMax, type WeekAutoFields } from '@/lib/documents/weekly-work-rows';

export interface DocumentPatch {
  content?: string;
  title?: string;
  status?: 'draft' | 'completed';
}

/**
 * PATCH /api/documents/[id] 공용 호출. 실패 시 서버 사유(409 결재 잠금 등)를 담은 Error를 던진다.
 * 반환: 서버가 저장한 문서 row(data).
 */
/** 화면이 불러온 내용(baseContent)에 있던 자동 행 표식 — 서버가 '화면이 못 본 자동 행'을 보존하는 기준 */
export function autoMarksOfContent(baseContent: string | null | undefined): string[] {
  const parsed = parseWorkRows(splitInputsContent(baseContent ?? '').inputValues?.work_rows ?? '');
  // 서버 한도(200개)를 넘기지 않게 중복 제거 후 자른다 — 잘린 표식의 행은 '못 본 행'으로 보존되는 안전한 쪽
  return parsed.ok ? [...new Set(parsed.rows.flatMap(autoRowIds))].slice(0, 200) : [];
}

/** 화면이 불러온 내용의 보고기간·작성일 — 서버가 '화면이 바꾸지 않은 칸'을 가려내는 기준 */
export function weekFieldsOfContent(baseContent: string | null | undefined): WeekAutoFields {
  const inputs = splitInputsContent(baseContent ?? '').inputValues ?? {};
  const fields: WeekAutoFields = {};
  for (const key of WEEK_AUTO_FIELDS) if (typeof inputs[key] === 'string' && inputs[key].length <= weekFieldMax(key)) fields[key] = inputs[key];
  return fields;
}

/**
 * baseContent: 내용을 저장할 때 화면이 마지막으로 서버에서 받은 문서 내용(주간업무 자동 행 유실 방지)
 * baseEditVersion: 그 내용의 수정 번호(082) — 다른 곳에서 먼저 저장했으면 서버가 409 로 거부한다
 */
export async function patchDocument(
  id: string, patch: DocumentPatch, fallbackError: string, baseContent?: string | null, baseEditVersion?: number | null,
): Promise<Record<string, unknown>> {
  const withBase = patch.content !== undefined && baseContent !== undefined
    ? { ...patch, baseAutoMarks: autoMarksOfContent(baseContent), baseWeekFields: weekFieldsOfContent(baseContent) } : patch;
  const body = (patch.content !== undefined || patch.title !== undefined) && typeof baseEditVersion === 'number'
    ? { ...withBase, baseEditVersion } : withBase;
  const res = await csrfFetch(`/api/documents/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(typeof json?.error === 'string' && json.error ? json.error : fallbackError);
  }
  return (json.data ?? {}) as Record<string, unknown>;
}
