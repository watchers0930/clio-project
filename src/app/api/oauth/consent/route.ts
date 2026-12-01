import type { NextRequest } from 'next/server';
import { withMutation } from '@/lib/http/mutation-guard';
import { boundedText } from '@/lib/http/bounded-body';
import { ApiError, errorResponse, readBody } from '@/lib/http/api-error';
import { ok } from '@/lib/api-helper';
import { decideConsent } from '@/lib/oauth/consent-service';

export async function POST(request: NextRequest) {
  const guard = await withMutation(request);
  if (guard.error) return guard.error;
  try {
    // 크기 제한 본문을 한 번만 읽고, 형식 검증은 decideConsent(consentInput) 한 곳에서(G4)
    const input = await readBody(new Request(request.url, { method: 'POST', body: await boundedText(request, 4096) }));
    const response = ok(await decideConsent(guard.supabase, guard.userId, input));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    if (error instanceof ApiError && error.status === 400 && !error.extra.code) error.extra.code = 'invalid_request';
    const response = errorResponse(error);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
}
