'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import { MESSAGES_READ_EVENT } from '@/hooks/use-unread-messages';
import type { Msg } from '@/components/messages/types';
import {
  MESSAGE_PAGE_SIZE, apiToMsg, formatMessageTime, localIdFor, newClientKey, oldestServerMessage,
  type ApiMessage,
} from '@/lib/messages/message-list';
import {
  addLocal, applyLatestPage, applyOlderPage, applySaved, markOlderFailed, markStale, patchLocal, type Timeline,
} from '@/lib/messages/channel-timeline';

// 조회 시간 제한 — 응답 없이 멈춘 조회를 실패로 끝내 '최신 아님' 표시로 잇는다(멈추면 어떤 표시도 안 뜬다)
const REQUEST_TIMEOUT_MS = 10_000;

interface Deps {
  currentUser: { id?: string; name?: string | null } | null;
  /** 조회 API 가 읽음 시각을 갱신한 뒤 안 읽은 수를 다시 세게 한다 */
  scheduleUnreadRefresh: () => void;
  /** 전송이 확인된 뒤 최근 페이지를 다시 받게 한다 — 화면이 실시간 재조회와 한 번으로 묶는다 */
  requestRefresh: (channelId: string) => void;
  toast: { error: (message: string) => void };
}

/**
 * 대화방별 메시지 목록 — 최근 페이지·위로 올리면 이전 페이지·보내기·실패 시 다시 보내기.
 * 목록 상태 변경은 전부 lib/messages/channel-timeline 의 순수 함수로 한다(빈 구간·중복 표시 불변식).
 */
export function useChannelMessages({ currentUser, scheduleUnreadRefresh, requestRefresh, toast }: Deps) {
  const [timelines, setTimelines] = useState<Record<string, Timeline>>({});
  const [loadingOlder, setLoadingOlder] = useState<string | null>(null);
  const loadingOlderRef = useRef<string | null>(null);
  // 콜백이 최신 상태를 보도록(이전 페이지 기준점·세대·다시 보낼 내용)
  const timelinesRef = useRef<Record<string, Timeline>>({});
  useEffect(() => { timelinesRef.current = timelines; }, [timelines]);
  const userId = currentUser?.id;
  // 최근 페이지 요청 순번 — 늦게 온 옛 응답을 가려낸다(channel-timeline.applyLatestPage)
  const latestSeqRef = useRef(0);
  // 전역 기준선 — 실시간 가입 때 올린다. 이보다 먼저 출발한 최근 페이지는 '최신'으로 확정하지 못한다(아직 목록 없는 방 포함)
  const baselineRef = useRef(0);

  const update = useCallback((channelId: string, fn: (t: Timeline | undefined) => Timeline | undefined) => {
    setTimelines((prev) => {
      const next = fn(prev[channelId]);
      return next === prev[channelId] || !next ? prev : { ...prev, [channelId]: next };
    });
  }, []);

  const requestPage = useCallback(async (channelId: string, before?: Msg): Promise<Msg[] | null> => {
    const params = new URLSearchParams({ limit: String(MESSAGE_PAGE_SIZE) });
    if (before) {
      params.set('before', before.createdAt);
      params.set('beforeId', before.id);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(`/api/messages/channels/${channelId}?${params.toString()}`, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) return null;
      const json = await res.json();
      return ((json.data ?? []) as ApiMessage[]).map((m) => apiToMsg(m, userId));
    } catch (e) {
      console.warn('[ui]', e);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }, [userId]);

  /** 최근 메시지 — 대화방을 열 때·실시간 새 메시지·파일 공유 뒤·화면으로 돌아왔을 때. 받았으면 true */
  const fetchMessages = useCallback(async (channelId: string): Promise<boolean> => {
    latestSeqRef.current += 1;
    const seq = latestSeqRef.current;
    const page = await requestPage(channelId);
    if (!page) {
      // 화면이 최신이 아닐 수 있음을 보이게(불변식 ④) — 더 늦게 출발한 조회가 성공했으면 무시
      update(channelId, (t) => markStale(t, seq));
      return false;
    }
    update(channelId, (t) => applyLatestPage(t, page, MESSAGE_PAGE_SIZE, seq, baselineRef.current));
    // 조회 API 가 last_read_at 을 갱신했으므로 메뉴 뱃지·이 화면 목록에 다시 세라고 알림
    window.dispatchEvent(new Event(MESSAGES_READ_EVENT));
    scheduleUnreadRefresh();
    return true;
  }, [requestPage, scheduleUnreadRefresh, update]);

  /**
   * 받아 둔 모든 방을 '최신 아님'으로(실시간 연결이 끊겼다 다시 붙음) — 새 순번을 예약해 표시하므로,
   * 그 뒤에 출발한 그 방의 최근 페이지 조회가 성공해야 풀린다(방을 바꿔도 방마다 같은 규칙)
   */
  const invalidateAll = useCallback(() => {
    latestSeqRef.current += 1;
    const seq = latestSeqRef.current;
    baselineRef.current = seq;
    setTimelines((prev) => {
      const next: Record<string, Timeline> = {};
      for (const [id, t] of Object.entries(prev)) next[id] = markStale(t, seq);
      return next;
    });
  }, []);

  /**
   * 위로 올렸을 때 — 지금 가장 오래된 메시지보다 앞의 한 페이지(그사이 목록을 새로 시작했으면 버림).
   * 실패하면 자동으로 다시 부르지 않는다 — '다시 시도'(retry=true)로만
   */
  const loadOlder = useCallback(async (channelId: string, retry = false) => {
    const t = timelinesRef.current[channelId];
    if (loadingOlderRef.current || !t || !t.hasMore || (t.olderFailed && !retry)) return;
    const oldest = oldestServerMessage(t.messages);
    if (!oldest) return;
    const genAtRequest = t.gen;
    loadingOlderRef.current = channelId;
    setLoadingOlder(channelId);
    try {
      const page = await requestPage(channelId, oldest);
      if (page) update(channelId, (cur) => applyOlderPage(cur, page, MESSAGE_PAGE_SIZE, genAtRequest));
      else update(channelId, (cur) => markOlderFailed(cur, genAtRequest));
    } finally {
      loadingOlderRef.current = null;
      setLoadingOlder(null);
    }
  }, [requestPage, update]);

  // 보내는 중인 전송 키 — 다시 보내기를 빠르게 두 번 눌러도 한 번만 보낸다
  const inFlightRef = useRef<Set<string>>(new Set());

  /**
   * 보내기 — 화면에 먼저 그리고(전송 중), 저장되면 서버 메시지로 바꾸고, 실패하면 '전송 실패'로 남긴다.
   * 같은 전송 키로 보내므로 응답만 끊긴 경우 다시 보내도 서버가 이미 저장된 메시지를 돌려준다(두 번 저장 안 됨).
   */
  const deliver = useCallback(async (channelId: string, clientKey: string, content: string) => {
    if (inFlightRef.current.has(clientKey)) return;
    inFlightRef.current.add(clientKey);
    const localId = localIdFor(clientKey);
    try {
      const res = await csrfFetch('/api/messages/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientKey, channelId, content }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.id) {
        update(channelId, (t) => patchLocal(t, localId, { status: 'failed' }));
        toast.error((json?.error as string | undefined) ?? '메시지 전송에 실패했습니다.');
        return;
      }
      const row = json.data as { id: string; content: string; created_at: string; client_key?: string | null };
      const saved = apiToMsg({
        id: row.id, userId: userId ?? '', userName: currentUser?.name ?? '나',
        content: row.content, createdAt: row.created_at, clientKey: row.client_key ?? clientKey,
      }, userId);
      update(channelId, (t) => applySaved(t, saved));
      // 저장 확인 행은 목록 끝에 따로 있다 — 최근 페이지로 편입(그사이 놓친 메시지도 함께 받음)
      requestRefresh(channelId);
    } catch {
      update(channelId, (t) => patchLocal(t, localId, { status: 'failed' }));
      toast.error('메시지 전송 중 오류가 발생했습니다.');
    } finally {
      inFlightRef.current.delete(clientKey);
    }
  }, [currentUser?.name, requestRefresh, toast, update, userId]);

  const sendMessage = useCallback((channelId: string, content: string) => {
    const now = new Date().toISOString();
    const name = currentUser?.name ?? '나';
    const clientKey = newClientKey();
    const temp: Msg = {
      id: localIdFor(clientKey), clientKey, sender: name, avatar: name.charAt(0), content,
      createdAt: now, time: formatMessageTime(now), isOwn: true, status: 'sending',
    };
    update(channelId, (t) => addLocal(t, temp));
    void deliver(channelId, clientKey, content);
  }, [currentUser?.name, deliver, update]);

  const retryMessage = useCallback((channelId: string, localId: string) => {
    const msg = timelinesRef.current[channelId]?.messages.find((m) => m.id === localId);
    if (!msg?.clientKey || msg.status !== 'failed' || inFlightRef.current.has(msg.clientKey)) return;
    update(channelId, (t) => patchLocal(t, localId, { status: 'sending' }));
    void deliver(channelId, msg.clientKey, msg.content);
  }, [deliver, update]);

  const discardMessage = useCallback((channelId: string, localId: string) => {
    update(channelId, (t) => patchLocal(t, localId, null));
  }, [update]);

  return {
    timelines, loadingOlder, update,
    fetchMessages, invalidateAll, loadOlder, sendMessage, retryMessage, discardMessage,
  };
}
