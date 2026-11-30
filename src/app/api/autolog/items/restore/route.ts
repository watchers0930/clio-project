import type { NextRequest } from 'next/server';
import { ok } from '@/lib/api-helper';
import { withMutation } from '@/lib/http/mutation-guard';
import { errorResponse } from '@/lib/http/api-error';
import { boundedJson } from '@/lib/http/bounded-body';
import { restoreItem } from '@/lib/autolog/items-service';

export async function POST(request: NextRequest) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    const response = ok(await restoreItem(auth.userId, await boundedJson(request)));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}
