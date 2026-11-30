import type { NextRequest } from 'next/server';
import { withAuth, ok } from '@/lib/api-helper';
import { withMutation } from '@/lib/http/mutation-guard';
import { errorResponse } from '@/lib/http/api-error';
import { boundedJson } from '@/lib/http/bounded-body';
import { itemsPayload } from '@/lib/autolog/items-query';
import { upsertItem } from '@/lib/autolog/items-service';
import { deleteItem } from '@/lib/autolog/items-service';

export async function GET(request: NextRequest) {
  const auth = await withAuth();
  if (auth.error) return auth.error;
  try {
    const response = ok(await itemsPayload(auth.userId, { from: request.nextUrl.searchParams.get('from') ?? undefined, to: request.nextUrl.searchParams.get('to') ?? undefined }));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    const response = ok(await upsertItem(auth.userId, await boundedJson(request), 'dashboard'));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: NextRequest) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    const response = ok(await deleteItem(auth.userId, await boundedJson(request)));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}
