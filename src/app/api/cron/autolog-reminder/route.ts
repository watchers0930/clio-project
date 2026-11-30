import { ok } from '@/lib/api-helper';
import { cronDenied } from '@/lib/autolog/cron-auth';
import { sendReminders } from '@/lib/autolog/reminder';
import { errorResponse } from '@/lib/http/api-error';
export const maxDuration = 300;
export async function GET(request: Request) {
  const denied = cronDenied(request); if (denied) return denied;
  try { return ok(await sendReminders()); } catch (error) { return errorResponse(error); }
}
