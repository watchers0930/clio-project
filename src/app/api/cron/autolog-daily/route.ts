import { NextResponse } from 'next/server';
import { cronDenied } from '@/lib/autolog/cron-auth';
import { reconcileDaily } from '@/lib/autolog/daily-reconcile';
import { errorResponse } from '@/lib/http/api-error';
export const maxDuration = 300;
export async function GET(request: Request) {
  const denied = cronDenied(request); if (denied) return denied;
  try {
    const data = await reconcileDaily();
    return NextResponse.json({ success: data.failed === 0, data }, { status: data.failed > 0 ? 500 : 200 });
  } catch (error) {
    console.error('[autolog-daily] reconcile', { message: error instanceof Error ? error.message : 'Unknown error' });
    return errorResponse(error);
  }
}
