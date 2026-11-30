import { createNotifications } from '@/lib/notifications/create-notification';
import { autologAdmin, dbCheck } from './db';
import { todayKst } from './week';
export async function sendReminders(deadline = Date.now() + 280000) {
  const admin = autologAdmin(), today = todayKst();
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { notified: 0 };
  const holiday = await admin.from('leave_calendar').select('day').eq('day', today).limit(1);
  dbCheck(holiday.error); if (holiday.data?.length) return { notified: 0 };
  let cursor = '', notified = 0;
  while (Date.now() < deadline) {
    const settings = await admin.from('autolog_settings').select('user_id,users!inner(is_active)').eq('enabled', true)
      .eq('reminder', true).eq('users.is_active', true).gt('user_id', cursor).order('user_id').limit(100);
    dbCheck(settings.error);
    if (!settings.data?.length) break;
    const ids = settings.data.map(s => s.user_id);
    const candidates = await admin.rpc('autolog_reminder_candidates', { p_users: ids, p_today: today });
    dbCheck(candidates.error);
    notified += await createNotifications(admin, { recipientIds: (candidates.data ?? []).map((r: { user_id: string }) => r.user_id), actorId: null, type: 'autolog_reminder',
      title: "오늘 올린 작업이 없습니다 — AI에게 '주간업무에 올려'라고 하거나 대시보드에 한 줄", link: '/dashboard' });
    cursor = ids[ids.length - 1];
  }
  return { notified };
}
