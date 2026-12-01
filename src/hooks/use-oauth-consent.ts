'use client';

// 웹 AI 연결 동의 결정 (설계서 web-ai-oauth.design §3.4·§7.1: POST /api/oauth/consent)

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiMutate } from './csrf-client';
import type {
  OAuthConsentAction,
  OAuthConsentDecisionData,
  OAuthConsentDecisionRequest,
} from '@/types/oauth';

const RETRY_GUIDE = '앱에서 다시 연결해 주세요.';

/** 서버가 검사한 주소만 오지만, 스크립트 주소로 이동하는 일은 화면에서도 한 번 더 막는다 */
function isNavigable(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** 화면 상태는 어느 동의 요청의 것인지 함께 기억한다 — 요청이 바뀌면 이전 잠금·오류를 보이지 않는다 */
interface ConsentState {
  forId: string;
  pending: OAuthConsentAction | null;
  redirecting: boolean;
  error: string | null;
}

const idle = (forId: string): ConsentState => ({ forId, pending: null, redirecting: false, error: null });

export function useOAuthConsent(authorizationId: string) {
  const [state, setState] = useState(() => idle(authorizationId));
  // 상태 반영 전 연타로 두 번 전송되지 않게 동기 잠금
  const busy = useRef(false);
  const inflight = useRef<AbortController | null>(null);

  // 화면을 떠나거나 다른 동의 요청으로 바뀌면 진행 중 요청을 취소하고 잠금을 푼다.
  // 이미 서버에서 처리된 결정을 되돌리지는 않는다 — 늦은 응답으로 이전 앱 주소로 이동하는 것만 막는다.
  useEffect(() => () => {
    inflight.current?.abort();
    inflight.current = null;
    busy.current = false;
  }, [authorizationId]);

  const decide = useCallback(async (action: OAuthConsentAction) => {
    if (busy.current) return;
    busy.current = true;
    const controller = new AbortController();
    inflight.current = controller;
    setState({ ...idle(authorizationId), pending: action });

    const body: OAuthConsentDecisionRequest = { authorization_id: authorizationId, action };
    const res = await apiMutate<OAuthConsentDecisionData>('/api/oauth/consent', 'POST', body, controller.signal);
    // 응답 대기 중 화면 이탈·요청 전환으로 취소됐으면 상태 갱신·이동 모두 하지 않는다
    // (응답 수신 직후 취소된 경우 apiMutate 는 정상 결과를 돌려주므로 여기서 다시 확인한다)
    if (controller.signal.aborted) return;
    inflight.current = null;

    const url = res.ok ? res.data?.redirect_url : undefined;
    if (url && isNavigable(url)) {
      // 이동이 끝날 때까지 버튼 잠금 유지(처리된 요청 재전송 방지)
      setState((s) => ({ ...s, redirecting: true }));
      // 안내가 한 번 그려진 뒤 이동(같은 흐름에서 바로 이동하면 '돌아가는 중' 안내가 안 보일 수 있음, G5)
      window.setTimeout(() => window.location.assign(url), 300);
      return;
    }

    const reason = res.ok ? '앱으로 돌아갈 주소를 받지 못했습니다.' : res.error ?? '요청을 처리하지 못했습니다.';
    setState({ ...idle(authorizationId), error: `${reason} ${RETRY_GUIDE}` });
    busy.current = false;
  }, [authorizationId]);

  const current = state.forId === authorizationId ? state : idle(authorizationId);
  return { pending: current.pending, redirecting: current.redirecting, error: current.error, decide };
}
