import type { NextRequest } from 'next/server';
import { withAuth, ok } from '@/lib/api-helper';
import { withMutation } from '@/lib/http/mutation-guard';
import { errorResponse } from '@/lib/http/api-error';
import { boundedJson } from '@/lib/http/bounded-body';
import { getSettings } from '@/lib/autolog/settings-service';
import { updateSettings } from '@/lib/autolog/settings-service';

export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;
  try {
    const response = ok(await getSettings(auth.userId));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: NextRequest) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    const response = ok(await updateSettings(auth.userId, await boundedJson(request)));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}
