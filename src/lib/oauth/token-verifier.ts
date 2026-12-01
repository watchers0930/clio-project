import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { JWK } from '@supabase/auth-js';
import { ApiError } from '@/lib/http/api-error';
import { supabaseIssuer } from './app-origin';
import { assertOAuthHeader, invalidOAuthToken, validateOAuthClaims } from './token-claims';
import { createJwksFetch } from './jwks-fetch';
let verifier: SupabaseClient | undefined;
function verificationClient(issuer: string): SupabaseClient {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key) throw new ApiError('인증 서버 설정이 없습니다.', 503);
  return verifier ??= createClient(issuer.slice(0, -'/auth/v1'.length), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createJwksFetch(issuer, (input, init) => fetch(input, init)) },
  });
}
export async function verifyOAuthAccessToken(token: string, deps?: { jwks?: { keys: JWK[] }; now?: () => number }) {
  assertOAuthHeader(token);
  const issuer = supabaseIssuer();
  if (!issuer) throw new ApiError('인증 서버 설정이 없습니다.', 503);
  try {
    const { data, error } = await verificationClient(issuer).auth.getClaims(token, deps?.jwks ? { jwks: deps.jwks } : undefined);
    if (error) {
      if (error.name === 'AuthRetryableFetchError' || (error.status ?? 0) >= 500) throw new ApiError('인증 서버에 연결할 수 없습니다.', 503);
      throw invalidOAuthToken();
    }
    if (!data) throw invalidOAuthToken();
    return validateOAuthClaims(data.header, data.claims, issuer, deps?.now?.());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException || error instanceof SyntaxError || (error instanceof Error &&
      (error.name === 'AuthInvalidJwtError' || ['Missing exp claim', 'JWT has expired'].includes(error.message)))) throw invalidOAuthToken();
    throw new ApiError('인증 서버에 연결할 수 없습니다.', 503);
  }
}
