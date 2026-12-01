import { ApiError } from '@/lib/http/api-error';
export interface VerifiedOAuthClaims { sub: string; clientId: string; exp: number; iat: number; }
export function invalidOAuthToken(): ApiError {
  return new ApiError('연결이 만료되었거나 유효하지 않습니다 — 앱에서 다시 연결', 401);
}
export function assertOAuthHeader(token: string): void {
  try {
    if (!token || token.length > 4096) throw new Error();
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (header.alg !== 'ES256' || typeof header.kid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(header.kid)) throw new Error();
    const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
  } catch { throw invalidOAuthToken(); }
}
export function validateOAuthClaims(header: { alg?: string }, claims: Record<string, unknown>, issuer: string, now = Date.now() / 1000): VerifiedOAuthClaims {
  const aud = claims.aud;
  if (header.alg !== 'ES256' || claims.iss !== issuer || !(aud === 'authenticated' || (Array.isArray(aud) && aud.includes('authenticated')))
    || claims.role !== 'authenticated' || typeof claims.sub !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.sub)
    || typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= now
    || typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > now + 60
    || typeof claims.client_id !== 'string' || !claims.client_id.trim() || claims.client_id.length > 200) throw invalidOAuthToken();
  return { sub: claims.sub, clientId: claims.client_id, exp: claims.exp, iat: claims.iat };
}
