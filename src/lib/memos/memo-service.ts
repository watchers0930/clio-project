import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';

// 메모 만들기 공용 경로 — 화면(/api/memos POST)과 AI 연결(MCP memo_create)이 같은 검증·저장을 쓴다(12-01 대장 A안).
// 길이 상한: 운영 최대 제목 26자·내용 5,061자(12-01 실측)보다 넉넉하게.
export const MEMO_LIMITS = { title: 200, content: 20000 } as const;
const MEMO_COLORS = ['default', 'blue', 'green', 'yellow', 'red', 'purple'] as const;
export const memoInputSchema = z.object({
  title: z.string().trim().min(1, '제목 필수').max(MEMO_LIMITS.title, `제목은 ${MEMO_LIMITS.title}자 이내로 입력해 주세요.`),
  content: z.string().max(MEMO_LIMITS.content, `내용은 ${MEMO_LIMITS.content.toLocaleString()}자 이내로 입력해 주세요.`).nullish(),
  color: z.enum(MEMO_COLORS).optional(),
});
export type MemoInput = z.input<typeof memoInputSchema>;

export async function createMemo(admin: SupabaseClient, userId: string, input: unknown) {
  const parsed = memoInputSchema.safeParse(input);
  if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message ?? '입력값을 확인해 주세요.');
  const { title, content, color } = parsed.data;
  const { data, error } = await admin.from('memos')
    .insert({ title, content: content?.trim() ? content : null, color: color ?? 'default', created_by: userId })
    .select().single();
  if (error) {
    console.error('[memos/create]', error.code, error.message?.split('\n')[0].slice(0, 200));
    throw new ApiError('메모를 저장하지 못했습니다.', 500);
  }
  return data as { id: string; title: string; content: string | null; color: string; created_at: string };
}
