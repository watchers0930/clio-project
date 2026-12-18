'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { MessageInsertsStatus } from '@/hooks/use-message-inserts';
import { PENDING_LIMIT_MS, nextLink, type LinkEvent, type LinkPhase } from '@/lib/messages/realtime-link';

/**
 * 메시지 화면의 실시간 연결 상태(불변식 ④, 상태 기계는 lib/messages/realtime-link).
 * 끊겼으면 안내하고, 다시 가입되면 받아 둔 방을 '최신 아님'으로 표시한 뒤 보고 있는 방을 다시 받는다.
 */
export function useRealtimeLink({ activeChannelRef, fetchMessages, invalidateAll }: {
  activeChannelRef: RefObject<string | null>;
  fetchMessages: (channelId: string) => Promise<boolean>;
  /** 받아 둔 모든 방을 '최신 아님'으로 — 이후 출발한 그 방의 조회가 성공해야 풀린다 */
  invalidateAll: () => void;
}) {
  const [phase, setPhase] = useState<LinkPhase>('pending');
  const phaseRef = useRef<LinkPhase>('pending');
  const depsRef = useRef({ fetchMessages, invalidateAll });
  useEffect(() => { depsRef.current = { fetchMessages, invalidateAll }; }, [fetchMessages, invalidateAll]);

  const dispatch = useCallback((event: LinkEvent) => {
    const { phase: next, action } = nextLink(phaseRef.current, event);
    phaseRef.current = next;
    setPhase(next);
    if (!action) return;
    depsRef.current.invalidateAll();
    const id = activeChannelRef.current;
    if (id) void depsRef.current.fetchMessages(id);
  }, [activeChannelRef]);

  // 처음 열고 한참 가입이 안 되면(세션 준비 실패 등) 끊김으로 본다
  useEffect(() => {
    const timer = setTimeout(() => dispatch({ type: 'pending-timeout' }), PENDING_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [dispatch]);

  /** use-message-inserts 의 구독 상태 콜백 */
  const onStatus = useCallback((status: MessageInsertsStatus) => {
    dispatch(status === 'ok' ? { type: 'subscribed' } : { type: 'lost' });
  }, [dispatch]);

  return { lost: phase === 'lost', onStatus };
}
