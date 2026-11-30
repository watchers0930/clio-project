import { autologAdmin, dbCheck } from './db';
import { parse, settingsSchema, targetSchema, weekSchema } from './item-request';
import { syncWeek } from './sync-week';
export async function getSettings(userId: string) {
  const { data, error } = await autologAdmin().from('autolog_settings').select('enabled,reminder').eq('user_id', userId).maybeSingle();
  dbCheck(error); return data ? { ...data, configured: true } : { enabled: false, reminder: true, configured: false };
}
export async function updateSettings(userId: string, raw: unknown) {
  const body = parse(settingsSchema, raw);
  const admin = autologAdmin();
  const previous = await getSettings(userId);
  const { data, error } = await admin.from('autolog_settings').upsert({ user_id: userId, enabled: previous.enabled, reminder: previous.reminder, ...body, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }).select('enabled,reminder').single();
  dbCheck(error); return data;
}
export async function setTarget(userId: string, raw: unknown) {
  const body = parse(targetSchema, raw);
  const { error } = await autologAdmin().rpc('autolog_set_target', { p_user: userId, p_week_start: body.week_start, p_document: body.document_id });
  dbCheck(error); return syncWeek(userId, body.week_start);
}
export async function syncRequestedWeek(userId: string, raw: unknown) {
  const body = parse(weekSchema, raw); return syncWeek(userId, body.week_start);
}
