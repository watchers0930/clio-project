import type { SupabaseClient } from '@supabase/supabase-js';
import { todayKst } from './week';
import { dbCheck } from './db';
import { createNotifications } from '@/lib/notifications/create-notification';
export async function notifyPending(admin: SupabaseClient, userId: string, start: string, message: string) {
  const { data, error } = await admin.from('autolog_items').select('id,notified_at').eq('user_id', userId)
    .gte('work_date', start).lte('work_date', new Date(Date.parse(`${start}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10))
    .in('sync_status', ['pending', 'deleting', 'missing_in_doc', 'dismissed']).limit(60);
  dbCheck(error);
  if (!data?.length || data.some(i => i.notified_at && todayKst(new Date(i.notified_at)) === todayKst())) return;
  const count = await createNotifications(admin, { recipientIds: [userId], actorId: null, type: 'autolog_pending',
    title: message, link: '/settings?tab=autolog' });
  if (count) dbCheck((await admin.from('autolog_items').update({ notified_at: new Date().toISOString() }).eq('user_id', userId).in('id', data.map(i => i.id))).error);
}
