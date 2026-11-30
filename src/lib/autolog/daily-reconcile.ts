import { embedDocument } from '@/lib/ai/embed-document';
import { runAiTask } from '@/lib/http/ai-budget-context';
import { autologAdmin, dbCheck } from './db';
import { addDays, todayKst, weekStart } from './week';
import { syncWeek } from './sync-week';
const dailyTasks = { autologAdmin, syncWeek, runAiTask, embedDocument };
function failureMessage(error: unknown) {
  // Supabase may throw plain objects. Log only the message, never details or request bodies.
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message : 'Unknown error';
}
export async function reconcileDaily(deadline = Date.now() + 280000, tasks = dailyTasks) {
  const admin = tasks.autologAdmin(), today = todayKst(), current = weekStart(today);
  let cursor = '', synced = 0, embedded = 0, failed = 0;
  while (Date.now() < deadline) {
    const settings = await admin.from('autolog_settings').select('user_id,users!inner(is_active)').eq('enabled', true)
      .eq('users.is_active', true).gt('user_id', cursor).order('user_id').limit(50);
    dbCheck(settings.error); if (!settings.data?.length) break;
    const ids = settings.data.map(r => r.user_id);
    const expired = await admin.from('autolog_items').update({ sync_status: 'dismissed', pending_reason: null })
      .in('user_id', ids).lt('work_date', addDays(current, -28)).in('sync_status', ['pending', 'deleting']);
    dbCheck(expired.error);
    const pending = await admin.rpc('autolog_pending_weeks', { p_users: ids, p_since: addDays(current, -28) });
    dbCheck(pending.error);
    for (const userId of ids) {
      const weeks = new Set<string>([current, addDays(current, -7), ...(pending.data ?? []).filter((r: { user_id: string }) => r.user_id === userId).map((r: { week_start: string }) => r.week_start)]);
      for (const start of weeks) {
        if (Date.now() >= deadline) return { synced, embedded, failed, partial: true };
        try { await tasks.syncWeek(userId, start, [], admin); synced++; }
        catch (error) {
          failed++;
          console.error('[autolog-daily] sync', { userId, start, message: failureMessage(error) });
        }
      }
    }
    // Read changed documents in one batch; embed only once per day, outside interactive saves.
    const weeks = await admin.from('autolog_weeks').select('user_id,week_start,document_id,embedded_at,changed_at,documents!autolog_weeks_document_id_fkey(content,parent_id)')
      .in('user_id', ids).not('document_id', 'is', null).gte('week_start', addDays(current, -28)).limit(250);
    dbCheck(weeks.error);
    for (const w of weeks.data ?? []) {
      if (Date.now() >= deadline) return { synced, embedded, failed, partial: true };
      const doc = w.documents as unknown as { content: string; parent_id: string | null } | null;
      if (!doc || doc.parent_id || (w.embedded_at && todayKst(new Date(w.embedded_at)) === today)) continue;
      if (!w.changed_at || (w.embedded_at && w.changed_at <= w.embedded_at)) continue;
      try {
        await tasks.runAiTask({ admin, actorId: w.user_id, bucket: 'ai:embedding', internal: true }, () => tasks.embedDocument(w.document_id, doc.content ?? ''));
        dbCheck((await admin.from('autolog_weeks').update({ embedded_at: new Date().toISOString() }).eq('user_id', w.user_id).eq('week_start', w.week_start).eq('document_id', w.document_id)).error);
        embedded++;
      } catch (error) {
        failed++;
        console.error('[autolog-daily] embed', { userId: w.user_id, start: w.week_start, documentId: w.document_id,
          message: failureMessage(error) });
      }
    }
    cursor = ids[ids.length - 1];
  }
  return { synced, embedded, failed, partial: Date.now() >= deadline };
}
