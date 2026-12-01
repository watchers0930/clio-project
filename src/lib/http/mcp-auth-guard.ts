import { NextResponse } from 'next/server';
import { withPersonalToken } from './token-guard';
import { withOAuthToken } from './oauth-token-guard';
import { bearerChallenge } from '@/lib/oauth/resource-metadata';
export type McpAuthResult =
  | { error: NextResponse; userId: null; method: null }
  | { error: null; userId: string; method: 'pat' | 'oauth' };
type IdentityResult = { error: NextResponse; userId: null } | { error: null; userId: string };
interface McpAuthDependencies {
  pat: (request: Request, scope: string) => Promise<IdentityResult>;
  oauth: (token: string) => Promise<IdentityResult>;
}

export async function withMcpAuth(request: Request, deps: McpAuthDependencies = { pat: withPersonalToken, oauth: withOAuthToken }): Promise<McpAuthResult> {
  const raw = request.headers.get('authorization');
  const match = raw?.match(/^Bearer ([^\s,]+)$/i);
  if (!match || match[1].length > 4096) return {
    error: NextResponse.json({ jsonrpc: '2.0', id: null, error: {
      code: -32001, message: '연결이 만료되었거나 유효하지 않습니다 — 앱에서 다시 연결',
    } }, { status: 401, headers: { 'WWW-Authenticate': bearerChallenge(raw ? 'invalid_token' : undefined), 'Cache-Control': 'no-store' } }),
    userId: null, method: null,
  };
  const method = match[1].startsWith('clio_pat_') ? 'pat' : 'oauth';
  const result = method === 'pat' ? await deps.pat(request, 'autolog:write') : await deps.oauth(match[1]);
  if (result.error) {
    if (result.error.status === 401) result.error.headers.set('WWW-Authenticate', bearerChallenge('invalid_token'));
    return { error: result.error, userId: null, method: null };
  }
  return { error: null, userId: result.userId, method };
}
