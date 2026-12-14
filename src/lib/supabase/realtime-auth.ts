import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Realtime 소켓에 로그인 세션 토큰을 넣는다.
 * @supabase/ssr createBrowserClient 는 첫 연결에 세션 JWT 를 자동으로 넣지 않아
 * postgres_changes(RLS)·private 채널이 anon 으로 판정돼 조용히 막힌다.
 * 이후 토큰 갱신은 supabase-js 가 TOKEN_REFRESHED 때 realtime.setAuth 로 반영한다.
 * @returns 토큰을 넣었으면 true(세션 없음이면 false)
 */
export async function applyRealtimeAuth(supabase: Pick<SupabaseClient, 'auth' | 'realtime'>): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return false;
  supabase.realtime.setAuth(token);
  return true;
}
