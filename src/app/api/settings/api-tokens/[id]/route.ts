import type { NextRequest } from 'next/server';
import { withMutation } from '@/lib/http/mutation-guard';
import { ok } from '@/lib/api-helper';
import { errorResponse } from '@/lib/http/api-error';
import { parse } from '@/lib/autolog/item-request';
import { z } from 'zod';
import { revokeToken } from '@/lib/tokens/personal-tokens';
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await context.params;
    return ok(await revokeToken(auth.userId, parse(z.uuid(), id)));
  } catch (error) { return errorResponse(error); }
}
