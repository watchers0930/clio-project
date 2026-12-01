import type { SupabaseClient } from '@supabase/supabase-js';
import { generateEmbedding } from '@/lib/ai/embeddings';

// 메모 임베딩 생성·갱신 공용 — 화면(/api/memos/[id]/embed)과 AI 저장(memo_create)이 같이 쓴다.
// 그래프·관련 메모·클러스터가 memo_embeddings 를 쓰므로 AI 로 만든 메모도 빠지지 않게(반증 검토 MED)
// memo_embeddings, memo_groups 는 생성 타입에 없어 unknown 경유
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rawFrom = (admin: SupabaseClient, table: string): any => (admin as unknown as Record<string, (t: string) => unknown>).from(table);

export type EmbedResult = 'ok' | 'not_found' | 'forbidden' | 'failed';
export async function embedMemo(admin: SupabaseClient, userId: string, memoId: string): Promise<EmbedResult> {
  const { data, error } = await admin.from('memos').select('id, title, content, created_by').eq('id', memoId).single();
  const memo = data as { title: string; content: string | null; created_by: string } | null;
  if (error || !memo) return 'not_found';
  if (memo.created_by !== userId) return 'forbidden';
  const embedding = await generateEmbedding(`${memo.title}\n${memo.content ?? ''}`.trim());
  const { error: upsertError } = await rawFrom(admin, 'memo_embeddings').upsert({ memo_id: memoId, embedding: JSON.stringify(embedding) }, { onConflict: 'memo_id' });
  if (upsertError) { console.error('[memos/embed] upsert error:', upsertError.message); return 'failed'; }
  // 만료된 캐시만 삭제 (유효 캐시는 TTL 동안 유지) — 실패는 치명적이지 않아 경고만
  const { error: deleteError } = await rawFrom(admin, 'memo_groups').delete().eq('user_id', userId).lt('expires_at', new Date().toISOString());
  if (deleteError) console.warn('[memos/embed] cache delete warn:', deleteError.message);
  return 'ok';
}
