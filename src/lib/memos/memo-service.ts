import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';

// 메모 만들기 공용 경로 — 화면(/api/memos POST)과 AI 연결(MCP memo_create)이 같은 검증·저장을 쓴다(12-01 대장 A안).
// 길이 상한: 운영 최대 제목 26자·내용 5,061자(12-01 실측)보다 넉넉하게.
export const MEMO_LIMITS = { title: 200, content: 20000 } as const;
const MEMO_COLORS = ['default', 'blue', 'green', 'yellow', 'red', 'purple'] as const;
// 제어 문자(줄바꿈·탭 제외)·폭 없는 공백만 있는 제목 거부 — DB 저장 실패(NUL)·빈 제목처럼 보이는 메모 방지(반증 검토 LOW)
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const visible = (v: string) => v.replace(/[\s\u200b-\u200d\ufeff]/g, '').length > 0;
const title = z.string({ error: '제목 필수' }).trim()
  .max(MEMO_LIMITS.title, { error: `제목은 ${MEMO_LIMITS.title}자 이내로 입력해 주세요.` })
  .refine(visible, { error: '제목 필수' }).refine((v) => !CONTROL.test(v), { error: '제목에 쓸 수 없는 문자가 있습니다.' });
const content = z.string({ error: '내용은 글자로 입력해 주세요.' })
  .max(MEMO_LIMITS.content, { error: `내용은 ${MEMO_LIMITS.content.toLocaleString()}자 이내로 입력해 주세요.` })
  .refine((v) => !CONTROL.test(v), { error: '내용에 쓸 수 없는 문자가 있습니다.' }).nullish();
const color = z.enum(MEMO_COLORS, { error: '지원하지 않는 색상입니다.' });
export const memoInputSchema = z.object({ title, content, color: color.optional() });
// 수정(PATCH)도 같은 규칙 — 만들 때만 검사하면 수정 한 번으로 우회된다(반증 검토 MED 대칭 경로)
export const memoUpdateSchema = z.object({ title: title.optional(), content, color: color.optional(), is_pinned: z.boolean({ error: '고정 여부가 올바르지 않습니다.' }).optional() });
export type MemoInput = z.input<typeof memoInputSchema>;

export function parseMemoInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input ?? undefined);
  if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message ?? '입력값을 확인해 주세요.');
  return parsed.data;
}
export async function createMemo(admin: SupabaseClient, userId: string, input: unknown) {
  if (!input || typeof input !== 'object') throw new ApiError('제목 필수');
  const { title, content, color } = parseMemoInput(memoInputSchema, input);
  const { data, error } = await admin.from('memos')
    .insert({ title, content: content?.trim() ? content : null, color: color ?? 'default', created_by: userId })
    .select().single();
  if (error) {
    console.error('[memos/create]', error.code, error.message?.split('\n')[0].slice(0, 200));
    throw new ApiError('메모를 저장하지 못했습니다.', 500);
  }
  return data as { id: string; title: string; content: string | null; color: string; created_at: string };
}
