/**
 * 실시간 연결 상태(불변식 ④ — 화면이 최신이 아닐 수 있으면 그렇다고 보인다).
 *
 * 이 상태는 '연결이 끊겼는가'만 맡는다. '이 방이 최신인가'는 방별 타임라인(channel-timeline 의 stale·failedSeq)과
 * 전역 기준선 한 곳에서만 판단한다 — 두 곳에서 판단하면 방을 바꿀 때 서로 어긋난다(7차 검토).
 *
 *  pending : 화면을 처음 열고 아직 가입 확인 전(PENDING_LIMIT_MS 넘게 가입이 안 되면 lost)
 *  live    : 가입됨
 *  lost    : 끊김·오류·시간 초과 — 그동안 온 메시지가 바로 오지 않는다(안내)
 *
 * 가입될 때(처음이든 끊김 뒤든) 할 일은 하나: 기준선을 올려 그 전에 출발한 조회를 '최신 확인 불가'로 만들고
 * 보고 있는 방을 다시 받는다(가입 전 사이에 온 메시지를 채움). 처음 가입 때의 짧은 표시는 화면이 1초 지연으로 숨긴다.
 */
export type LinkPhase = 'pending' | 'live' | 'lost';
export type LinkEvent = { type: 'subscribed' } | { type: 'lost' } | { type: 'pending-timeout' };
export type LinkAction = 'invalidate-and-refresh' | null;

export const PENDING_LIMIT_MS = 10_000;

export function nextLink(phase: LinkPhase, event: LinkEvent): { phase: LinkPhase; action: LinkAction } {
  switch (event.type) {
    case 'subscribed':
      return phase === 'live' ? { phase, action: null } : { phase: 'live', action: 'invalidate-and-refresh' };
    case 'lost':
      return { phase: 'lost', action: null };
    case 'pending-timeout':
      return { phase: phase === 'pending' ? 'lost' : phase, action: null };
  }
}
