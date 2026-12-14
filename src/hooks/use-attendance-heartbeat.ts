'use client';

// Electron 생존 heartbeat 전송 훅 (설계서 §1.1 · §4.1)
// AppLayout에 "1회만" 마운트한다. Electron에서만 tick을 구독하고, 웹에서는 비활성이다.
//
// 책임: main이 보내는 tick 구독 → 인증 상태 확인 → 쿠키+CSRF로 POST heartbeat
//       → 네트워크 실패 시 지수 backoff → 언마운트·계정전환·로그아웃 시 정리.
// 세션/서비스키를 다루지 않는다(쿠키 세션 + CSRF만).

import { useEffect } from 'react';
import { useAuthStore } from '@/store/auth-store';
import { apiMutate, resetCsrfToken } from './csrf-client';

export interface ElectronAttendanceAPI {
  onHeartbeatTick: (cb: () => void) => void;
  offHeartbeatTick: (cb: () => void) => void;
  onAppQuitting?: (cb: () => void) => void;
  offAppQuitting?: (cb: () => void) => void;
  /** 트레이 숨김·잠금·절전으로 근태를 멈춘 상태(새 데스크탑 앱에만 있음 — 옛 앱은 늘 전송) */
  getPaused?: () => Promise<boolean>;
  onPausedChange?: (cb: (paused: boolean) => void) => void;
  offPausedChange?: (cb: (paused: boolean) => void) => void;
  getAutoLaunch?: () => Promise<
    { openAtLogin: boolean; supported?: boolean; requiresApproval?: boolean } | boolean
  >;
  setAutoLaunch?: (
    enabled: boolean,
  ) => Promise<{ openAtLogin: boolean; supported?: boolean; requiresApproval?: boolean } | boolean>;
}

type ElectronBridge = { attendance?: ElectronAttendanceAPI } | undefined;

/** Electron attendance 브릿지 반환(없으면 null = 웹 환경) */
export function getElectronAttendance(): ElectronAttendanceAPI | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as Window & { electronAPI?: ElectronBridge }).electronAPI;
  return bridge?.attendance ?? null;
}

const BACKOFF_START_MS = 30_000;
const BACKOFF_MAX_MS = 10 * 60_000;

export function useAttendanceHeartbeat(): void {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  // 세션 토큰도 구독한다: 동일 userId 재인증·토큰 갱신 시에도 effect가 재실행되어
  // 정지 상태가 풀리고(F06) 이전 세션 요청·CSRF가 폐기된다(F07).
  const token = useAuthStore((s) => s.token ?? null);

  useEffect(() => {
    const api = getElectronAttendance();
    // 웹이거나 미인증이면 비활성. userId/token 변경(계정전환·재인증) 시 이전 effect는 정리되고 재시작된다.
    if (!api || !userId) return;

    const controller = new AbortController(); // 계정전환·언마운트 시 진행 중 요청 취소(F07)
    let sending = false;
    let stopped = false; // 인증 실패 정지 상태 — 재인증(effect 재실행) 전까지 전송 금지(F06)
    let backoff = 0;
    let nextAllowedAt = 0; // 이 시각 전에는 전송하지 않는다 — tick이 backoff를 우회 못하게(F06)
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // main 이 멈춤이라고 알리면 tick·재시도·즉시 전송 모두 보내지 않는다(퇴근 시각이 창을 닫은 시각 뒤로 밀리지 않게)
    let paused = false;
    let pausedEventSeen = false; // 첫 상태 조회보다 이벤트가 먼저 오면 이벤트가 최신 — 늦게 온 조회 응답으로 덮지 않는다

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const send = async () => {
      if (paused || stopped || sending || controller.signal.aborted) return;
      if (Date.now() < nextAllowedAt) return; // backoff 창 중 — tick 포함 모든 전송 보류
      sending = true;
      const res = await apiMutate('/api/attendance/heartbeat', 'POST', {}, controller.signal);
      sending = false;
      if (controller.signal.aborted) return;

      if (res.ok) {
        backoff = 0;
        nextAllowedAt = 0;
        clearRetry();
        return;
      }
      // 401/403: 미인증·세션만료 → 전송 정지. 재인증/토큰 갱신 시 effect 재실행으로 재개.
      if (res.status === 401 || res.status === 403) {
        stopped = true;
        clearRetry();
        return;
      }
      // 네트워크/429/5xx → 지수 backoff. tick·retry가 동일한 nextAllowedAt 스케줄을 따른다.
      // 멈춘 동안 실패했으면 재시도를 예약하지 않는다 — 재개되면 main 이 tick 을 보낸다
      if (paused) return;
      backoff = backoff ? Math.min(backoff * 2, BACKOFF_MAX_MS) : BACKOFF_START_MS;
      nextAllowedAt = Date.now() + backoff;
      clearRetry();
      retryTimer = setTimeout(() => void send(), backoff);
    };

    const onTick = () => void send();
    const onPausedChange = (next: boolean) => {
      pausedEventSeen = true;
      paused = next;
      if (paused) clearRetry();
      // 재개 직후 main 이 보내는 tick 이 멈춰 있던 동안 쌓인 backoff 에 막히지 않게
      else nextAllowedAt = 0;
    };

    api.onHeartbeatTick(onTick);
    api.onPausedChange?.(onPausedChange);
    // 정상 종료 직전: 마지막 heartbeat(퇴근시각 확정)를 즉시 전송(best-effort, main이 ~800ms 대기).
    // 강제종료·방전 등으로 신호가 없어도 서버는 마지막 수신 heartbeat를 퇴근으로 쓰므로 안전망이 있다.
    const onQuitting = () => void send();
    api.onAppQuitting?.(onQuitting);
    // 인증 직후 즉시 1회 전송(§4.1) — 새 앱이면 멈춤 상태부터 확인(숨긴 채 재로드·재인증돼도 보내지 않게)
    if (api.getPaused) {
      void api.getPaused().then(
        (p) => {
          if (!pausedEventSeen) paused = Boolean(p);
          void send();
        },
        () => void send(),
      );
    } else {
      void send();
    }

    return () => {
      controller.abort(); // 진행 중 heartbeat 요청 취소(F07)
      clearRetry();
      api.offHeartbeatTick(onTick);
      api.offAppQuitting?.(onQuitting);
      api.offPausedChange?.(onPausedChange);
      // 계정전환·재인증 시 이전 세션 CSRF 캐시·진행 중 발급을 무효화한다(F07).
      resetCsrfToken();
    };
  }, [userId, token]);
}
