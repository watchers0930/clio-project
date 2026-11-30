import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { generateBatchEmbeddings } from '@/lib/ai/embeddings';
import { stripEmbeddedInputs } from '@/lib/documents/embedded-inputs';
import { withMutationOrInternal } from '@/lib/http/mutation-guard';
import { getUserRoleInfo, isAdmin } from '@/lib/permissions';
import { runAiBudget } from '@/lib/http/ai-budget-context';
import { AI_REEMBED_PAGE, INTERNAL_ACTOR_ID } from '@/lib/http/rate-limit-config';
import { ApiError, readBody, errorResponse } from '@/lib/http/api-error';
import { uuid } from '@/lib/attendance/date';

export async function POST(request: NextRequest) {
  const guard = await withMutationOrInternal(request);
  if (guard.error) return guard.error;
  if (!guard.internal) {
    const role = await getUserRoleInfo(guard.supabase, guard.userId);
    if (!role || !isAdmin(role.role)) return errorResponse(new ApiError('관리자만 실행할 수 있습니다.', 403));
  }
  try {
    const body = request.body ? await readBody(request) : {};
    if (body.mode !== undefined && body.mode !== 'all' && body.mode !== 'missing') throw new ApiError('모드가 올바르지 않습니다.', 400);
    if (body.cursor !== undefined && (typeof body.cursor !== 'string' || !uuid(body.cursor))) throw new ApiError('커서가 올바르지 않습니다.', 400);
    if (body.before !== undefined && (typeof body.before !== 'string' || !Number.isFinite(Date.parse(body.before)))) throw new ApiError('기준 시각이 올바르지 않습니다.', 400);
    const mode = body.mode === 'all' ? 'all' : 'missing';
    const before = new Date(Math.min(typeof body.before === 'string' ? Date.parse(body.before) : Date.now(), Date.now())).toISOString();
    const admin = createAdminSupabaseClient();
    return runAiBudget({ admin, actorId: guard.internal ? INTERNAL_ACTOR_ID : guard.userId, bucket: 'ai:reembed', internal: guard.internal, providerOnly: typeof body.cursor === 'string' }, async () => {
      let query = admin.from('documents').select('id, content, document_embeddings(created_at)', { count: 'exact' })
        .is('parent_id', null).not('content', 'is', null).order('id').limit(AI_REEMBED_PAGE + 1);
      if (typeof body.cursor === 'string') query = query.gt('id', body.cursor);
      const { data, error, count } = await query;
      if (error) throw error;
      const rows = (data ?? []).slice(0, AI_REEMBED_PAGE);
      const candidates = rows.filter(row => {
        const relation = row.document_embeddings as unknown as { created_at: string } | { created_at: string }[] | null;
        const vector = Array.isArray(relation) ? relation[0] : relation;
        return !vector || (mode === 'all' && Date.parse(vector.created_at) < Date.parse(before));
      }).map(row => ({ id: row.id, text: stripEmbeddedInputs(row.content ?? '').slice(0, 8000) }));
      const emptyIds = candidates.filter(row => !row.text.trim()).map(row => row.id);
      const nonempty = candidates.filter(row => row.text.trim());
      const vectors: number[][] = [];
      for (let i = 0; i < nonempty.length; i += 20)
        vectors.push(...await generateBatchEmbeddings(nonempty.slice(i, i + 20).map(row => row.text)));
      // Finish all paid calls before changing persisted vectors.
      if (nonempty.length) {
        const result = await admin.from('document_embeddings').upsert(nonempty.map((row, index) => ({
          document_id: row.id, embedding: vectors[index], created_at: new Date().toISOString(),
        })), { onConflict: 'document_id' });
        if (result.error) throw result.error;
      }
      if (emptyIds.length) {
        const result = await admin.from('document_embeddings').delete().in('document_id', emptyIds);
        if (result.error) throw result.error;
      }
      const success = nonempty.length, empty = emptyIds.length, failed = 0;
      return NextResponse.json({
        mode, before, total: data?.length ? count ?? rows.length : 0, processed: success + empty + failed, success, empty, failed,
        remaining: data?.length ? Math.max(0, (count ?? rows.length) - rows.length) : 0,
        nextCursor: (data?.length ?? 0) > AI_REEMBED_PAGE ? rows.at(-1)?.id ?? null : null,
      });
    });
  } catch (error) { return errorResponse(error); }
}
