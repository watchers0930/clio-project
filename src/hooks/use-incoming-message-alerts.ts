'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useMessageInserts, type MessageInsertRow } from '@/hooks/use-message-inserts';
import { useIncomingAlertStore } from '@/store/incoming-alert-store';
import { isClioInFront, showSystemNotification } from '@/lib/notifications/system-notification';
import { firstLine, hasMessagePopup, showMessagePopup, subscribeMessagePopupOpen } from '@/lib/notifications/message-popup';

interface ChannelListItem {
  id: string;
  name: string | null;
  type?: string;
  peerName?: string | null;
}

// 메시지가 몰려 와도 대화방 이름 조회는 한 번만
const NAME_FETCH_DELAY_MS = 300;
// 이름 목록을 다시 받는 최소 간격 — 목록에 없는 방·조회 실패가 이어져도 메시지마다 전체 목록을 받지 않게
const NAME_REFETCH_MIN_MS = 30_000;
// 같은 메시지 이벤트가 두 번 와도 한 번만 세기 위해 기억하는 최근 메시지 수
const SEEN_LIMIT = 200;

/** 메시지 화면이 이미 열려 있을 때 특정 방을 열라는 이벤트(주소만 바꾸면 화면이 다시 마운트되지 않음) */
export const OPEN_CHANNEL_EVENT = 'clio:open-channel';

export function messagesHref(channelId: string): string {
  return `/messages?channel=${encodeURIComponent(channelId)}`;
}

/**
 * 새 메시지를 받으면 모달 목록에 쌓고, 클리오를 보고 있지 않으면 시스템 알림도 띄운다.
 * - 메시지 화면을 보고 있는 동안은 모달을 띄우지 않는다(화면 목록·뱃지가 이미 보여 준다)
 * - 대화방 이름은 /api/messages/channels 한 번으로 받아 캐시한다(메시지마다 조회하지 않음)
 */
export function useIncomingMessageAlerts(enabled: boolean, userId: string | undefined) {
  const router = useRouter();
  const pathname = usePathname();
  const onMessagesPage = (pathname ?? '').startsWith('/messages');
  const onMessagesPageRef = useRef(onMessagesPage);
  useEffect(() => { onMessagesPageRef.current = onMessagesPage; }, [onMessagesPage]);

  const namesRef = useRef<Map<string, string | null>>(new Map());
  const pendingRef = useRef<MessageInsertRow[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNameFetchRef = useRef(0);
  // 보낸 사람 이름(데스크탑 알림 창 '○○님으로부터') — 그룹 대화는 방 이름과 다르므로 사람 목록에서 찾는다
  const userNamesRef = useRef<Map<string, string>>(new Map());
  const lastUserFetchRef = useRef(0);
  const seenRef = useRef<Set<string>>(new Set());
  // 계정이 바뀔 때마다 올린다 — 바뀌기 전에 시작한 이름 조회가 끝나도 알림을 만들지 않게
  const generationRef = useRef(0);

  // 계정이 바뀌면 앞 사용자의 대기 중 알림·이름 캐시를 버린다
  useEffect(() => () => {
    generationRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    pendingRef.current = [];
    namesRef.current = new Map();
    seenRef.current = new Set();
    lastNameFetchRef.current = 0;
    userNamesRef.current = new Map();
    lastUserFetchRef.current = 0;
  }, [userId]);

  // 대화방 열기 — 시스템 알림 클릭·데스크탑 알림 창 [열기] 공용
  const openChannel = (channelId: string) => {
    useIncomingAlertStore.getState().removeMessage(channelId);
    if (onMessagesPageRef.current) window.dispatchEvent(new CustomEvent(OPEN_CHANNEL_EVENT, { detail: channelId }));
    else router.push(messagesHref(channelId));
  };
  const openChannelRef = useRef(openChannel);
  useEffect(() => { openChannelRef.current = openChannel; });
  useEffect(() => {
    if (!enabled || !userId) return;
    return subscribeMessagePopupOpen((channelId) => openChannelRef.current(channelId));
  }, [enabled, userId]);

  /** 모르는 보낸 사람이 있으면 사람 목록을 한 번 받는다(최소 간격 유지 — 메시지마다 받지 않음) */
  const loadSenderNames = async (rows: MessageInsertRow[]) => {
    const unknown = rows.some((r) => r.sender_id && !userNamesRef.current.has(r.sender_id));
    if (!unknown || Date.now() - lastUserFetchRef.current < NAME_REFETCH_MIN_MS) return;
    lastUserFetchRef.current = Date.now();
    try {
      const res = await fetch('/api/users', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json?.success) {
        for (const u of (json.data ?? []) as { id: string; name: string | null }[]) {
          if (u.name) userNamesRef.current.set(u.id, u.name);
        }
      }
    } catch {
      // 이름을 못 받으면 대화방 이름으로 대신한다
    }
  };

  // 메시지 화면에 들어가면 쌓인 메시지 알림은 본 것으로 친다
  useEffect(() => {
    if (onMessagesPage) useIncomingAlertStore.getState().clearMessages();
  }, [onMessagesPage]);

  const flush = async () => {
    timerRef.current = null;
    const rows = pendingRef.current;
    pendingRef.current = [];
    if (rows.length === 0) return;
    const generation = generationRef.current;

    const unknown = rows.some((r) => r.channel_id && !namesRef.current.has(r.channel_id));
    if (unknown && Date.now() - lastNameFetchRef.current >= NAME_REFETCH_MIN_MS) {
      lastNameFetchRef.current = Date.now();
      try {
        const res = await fetch('/api/messages/channels', { cache: 'no-store' });
        const json = await res.json();
        if (res.ok && json?.success) {
          for (const c of (json.data ?? []) as ChannelListItem[]) {
            namesRef.current.set(c.id, (c.type === 'direct' ? c.peerName : c.name) ?? c.name ?? null);
          }
        }
      } catch {
        // 이름 없이도 알림은 띄운다
      }
      if (generation !== generationRef.current) return;
      const names: Record<string, string | null> = {};
      namesRef.current.forEach((v, k) => { names[k] = v; });
      useIncomingAlertStore.getState().setChannelNames(names);
    }

    if (isClioInFront()) return;
    // 같은 대화방은 마지막 메시지 하나로 알림(tag 로 앞 알림을 바꿔 끼움)
    const latestByChannel = new Map<string, MessageInsertRow>();
    const countByChannel = new Map<string, number>();
    for (const r of rows) {
      if (!r.channel_id) continue;
      latestByChannel.set(r.channel_id, r);
      countByChannel.set(r.channel_id, (countByChannel.get(r.channel_id) ?? 0) + 1);
    }

    // 새 데스크탑 앱: 우측 하단 알림 창(닫을 때까지 유지)이 시스템 알림을 대신한다 — 두 번 뜨지 않게
    if (hasMessagePopup()) {
      await loadSenderNames(Array.from(latestByChannel.values()));
      if (generation !== generationRef.current || isClioInFront()) return;
      latestByChannel.forEach((r, channelId) => {
        const senderName = (r.sender_id && userNamesRef.current.get(r.sender_id)) || namesRef.current.get(channelId) || '알 수 없는 사용자';
        showMessagePopup({ channelId, senderName, preview: firstLine(r.content) || '새 메시지가 도착했습니다.', count: countByChannel.get(channelId) ?? 1 });
      });
      return;
    }

    latestByChannel.forEach((r, channelId) => {
      const name = namesRef.current.get(channelId) ?? null;
      showSystemNotification({
        title: name ? `${name} 님의 메시지` : 'CLIO 새 메시지',
        body: r.content?.trim() || '새 메시지가 도착했습니다.',
        group: `clio-message-${channelId}`,
        onClick: () => openChannelRef.current(channelId),
      });
    });
  };

  useMessageInserts(enabled && Boolean(userId), (row) => {
    if (!row.channel_id || row.sender_id === userId) return;
    if (seenRef.current.has(row.id)) return;
    seenRef.current.add(row.id);
    if (seenRef.current.size > SEEN_LIMIT) seenRef.current.delete(seenRef.current.values().next().value as string);
    const inFront = isClioInFront();
    // 메시지 화면을 보고 있으면 화면이 처리한다(모달·시스템 알림 모두 생략)
    if (onMessagesPageRef.current && inFront) return;
    if (!onMessagesPageRef.current) {
      useIncomingAlertStore.getState().addMessage(row.channel_id, row.created_at, namesRef.current.get(row.channel_id) ?? null);
    }
    pendingRef.current.push(row);
    if (!timerRef.current) timerRef.current = setTimeout(() => void flush(), NAME_FETCH_DELAY_MS);
  });
}
