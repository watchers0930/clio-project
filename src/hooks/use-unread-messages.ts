'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMessageInserts } from '@/hooks/use-message-inserts';

/** 메시지 화면이 채널을 읽은 뒤 알리는 이벤트 — 메뉴 뱃지가 즉시 다시 센다 */
export const MESSAGES_READ_EVENT = 'clio:messages-read';

// Realtime 이 끊겼을 때를 대비한 보조 확인 주기
const UNREAD_POLL_INTERVAL_MS = 60_000;
// 메시지가 몰려 올 때 한 번만 다시 세도록 묶는 시간
const REFETCH_DELAY_MS = 400;

interface Options {
  enabled: boolean;
  userId: string | undefined;
  /**
   * true(메뉴 뱃지): 새 메시지 Realtime·읽음 이벤트·포커스·60초 확인으로 스스로 다시 센다.
   * false(메시지 화면): 화면이 refresh/scheduleRefresh 를 직접 부른다.
   */
  background: boolean;
}

/**
 * 안 읽은 메시지 수(전체·채널별) — 서버(/api/messages/unread)가 유일한 기준.
 * 늦게 도착한 옛 응답이 새 결과를 덮지 않도록 마지막으로 보낸 요청의 응답만 반영한다.
 */
export function useUnreadMessages({ enabled, userId, background }: Options) {
  const [state, setState] = useState<{
    total: number;
    channels: Record<string, number>;
    latestChannelId: string | null;
    /** 한 번이라도 성공적으로 받았는지 — 실패만 했으면 false 로 남아 다음 조회 때 다시 판단 */
    loaded: boolean;
  }>({ total: 0, channels: {}, latestChannelId: null, loaded: false });
  const seqRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current;
    try {
      const res = await fetch('/api/messages/unread', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data?.success) return;
      if (seq === seqRef.current) {
        setState({ total: data.total ?? 0, channels: data.channels ?? {}, latestChannelId: data.latestChannelId ?? null, loaded: true });
      }
    } catch {
      // 실패는 다음 조회(포커스·새 메시지·60초 확인)에서 다시 받는다
    }
  }, []);

  // 이미 예약돼 있으면 그 예약에 합친다(계속 몰려도 REFETCH_DELAY_MS 안에는 반드시 한 번 센다)
  const scheduleRefresh = useCallback(() => {
    if (debounceRef.current) return;
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void refresh();
    }, REFETCH_DELAY_MS);
  }, [refresh]);

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  useMessageInserts(enabled && background && Boolean(userId), (row) => {
    if (row.sender_id !== userId) scheduleRefresh();
  });

  useEffect(() => {
    if (!enabled || !background) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const startPolling = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(refreshIfVisible, UNREAD_POLL_INTERVAL_MS);
    };

    refreshIfVisible();
    startPolling();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshIfVisible();
        startPolling();
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    window.addEventListener('focus', refreshIfVisible);
    window.addEventListener(MESSAGES_READ_EVENT, scheduleRefresh);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      window.removeEventListener(MESSAGES_READ_EVENT, scheduleRefresh);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, background, refresh, scheduleRefresh]);

  // 메시지 메뉴를 끈 사용자는 늘 0
  return {
    total: enabled ? state.total : 0,
    channels: enabled ? state.channels : {},
    latestChannelId: enabled ? state.latestChannelId : null,
    loaded: enabled && state.loaded,
    refresh,
    scheduleRefresh,
  };
}
