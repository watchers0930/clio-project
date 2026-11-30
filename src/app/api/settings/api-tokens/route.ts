import type { NextRequest } from 'next/server';
import { withAuth, ok } from '@/lib/api-helper';
import { withMutation } from '@/lib/http/mutation-guard';
import { errorResponse } from '@/lib/http/api-error';
import { boundedJson } from '@/lib/http/bounded-body';
import { createToken, listTokens, verifyIssuer } from '@/lib/tokens/personal-tokens';
import { parseTokenIssue } from '@/lib/tokens/token-request';

export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;
  try {
    const response = ok(await listTokens(auth.userId));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  const auth = await withMutation(request);
  if (auth.error) return auth.error;
  try {
    // 로그인 비밀번호 재확인 후 발급(설계 D8 — 열린 세션만으로 장기 토큰을 만들지 못하게)
    const body = parseTokenIssue(await boundedJson(request));
    await verifyIssuer(auth.userId, body.password, auth.admin);
    const response = ok(await createToken(auth.userId, { name: body.name, expires_in_days: body.expires_in_days }), 201);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) { return errorResponse(error); }
}
