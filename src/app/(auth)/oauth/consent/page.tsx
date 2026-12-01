import type { Metadata } from 'next';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/types';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { loadConsentState } from '@/lib/oauth/consent-service';
import { ConsentPanel } from '@/components/oauth/consent-panel';
import { ConsentAlreadyApprovedCard, ConsentErrorCard } from '@/components/oauth/consent-status';

// 웹 AI 연결 동의 화면 (설계서 web-ai-oauth.design §3.3) — 서버 조회 후 상태별 카드 선택만 한다.
// 쿠키 세션·searchParams 를 읽으므로 요청마다 렌더된다(사용자별 화면, 공유 캐시 없음).

/**
 * 프록시가 같은 요청에서 이미 인증 서버(getUser)로 세션을 확인했으므로, 여기서는 access JWT 서명만
 * 로컬(JWKS 캐시)로 검증해 /user 왕복을 반복하지 않는다(원칙 4). 세션 폐기 여부는 이어지는
 * 동의 상세 조회가 사용자 토큰으로 인증 서버에 다시 확인된다. 대칭키 서명이면 SDK 가 getUser 로 대체 검증한다.
 */
async function verifiedUserId(supabase: SupabaseClient<Database>): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    const sub = data?.claims?.sub;
    return !error && typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

export const metadata: Metadata = {
  title: 'AI 앱 연결 | CLIO',
  robots: { index: false, follow: false },
};

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { authorization_id: rawId } = await searchParams;

  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return <ConsentErrorCard message="인증 서버 설정이 없어 연결 요청을 확인할 수 없습니다." />;
  }

  // 미로그인은 프록시가 로그인으로 보낸다. 여기서 비면 세션이 막 만료된 경우다.
  const userId = await verifiedUserId(supabase);
  if (!userId) {
    return <ConsentErrorCard message="로그인 세션을 확인할 수 없습니다. 다시 로그인한 뒤 진행해 주세요." />;
  }

  const state = await loadConsentState(supabase, userId, rawId);
  switch (state.kind) {
    case 'consent':
      return <ConsentPanel view={state.view} />;
    case 'already_approved':
      return <ConsentAlreadyApprovedCard redirectUrl={state.redirectUrl} />;
    case 'error':
      return <ConsentErrorCard message={state.message} />;
  }
}
