'use client';

import { useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { useAuthStore } from '@/store/auth-store';

/** 같은 문서를 보고 있는 다른 창 하나(사람 또는 내 다른 창) */
export interface PresenceViewer {
  tabKey: string;
  userId: string;
  name: string;
  editing: boolean;
  /** 같은 계정의 다른 창 */
  self: boolean;
}

type PresencePayload = { userId?: unknown; name?: unknown; editing?: unknown };

// 다른 창이 보낸 값은 그대로 믿지 않는다 — 형식이 맞는 것만 표시(이름은 화면 표시용이라 길이만 자름)
function toViewer(tabKey: string, payload: PresencePayload, myUserId: string): PresenceViewer | null {
  if (typeof payload.userId !== 'string' || typeof payload.name !== 'string') return null;
  return {
    tabKey,
    userId: payload.userId,
    name: payload.name.slice(0, 30) || '사용자',
    editing: payload.editing === true,
    self: payload.userId === myUserId,
  };
}

/**
 * 이 문서를 지금 다른 곳에서 보고 있는 창 목록 — private 채널 doc-presence:<문서 id>(083: 그 문서를 볼 수 있는 사람만 참여).
 * editing: 이 창에 저장 안 한 수정이 있는가(다른 창에 '편집 중'으로 보인다).
 * 참여가 거부되거나 연결이 실패하면 빈 목록 — 표시만 하지 않고 문서 보기·저장에는 영향이 없다.
 */
export function useDocumentPresence(documentId: string | null, editing: boolean): PresenceViewer[] {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const name = useAuthStore((s) => s.user?.name ?? '사용자');
  const [tabKey] = useState(() => crypto.randomUUID());
  // 목록은 어느 문서의 것인지와 함께 둔다 — 문서를 바꾼 직후 이전 문서의 목록이 보이지 않게
  const [viewers, setViewers] = useState<{ documentId: string; list: PresenceViewer[] } | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const editingRef = useRef(editing);

  useEffect(() => {
    if (!documentId || !userId) return;
    const supabase = createClient();
    if (!supabase) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    // 알림 구독과 같은 이유로 세션 토큰을 먼저 주입한다(private 채널 권한 판정이 이 토큰의 사용자로 이뤄짐)
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token || cancelled) return;
      supabase.realtime.setAuth(token);
      const joined = supabase.channel(`doc-presence:${documentId}`, { config: { private: true, presence: { key: tabKey } } });
      channel = joined;
      joined
        .on('presence', { event: 'sync' }, () => {
          const state = joined.presenceState<PresencePayload>();
          const list = Object.entries(state)
            .filter(([key]) => key !== tabKey)
            .map(([key, metas]) => (metas[0] ? toViewer(key, metas[0], userId) : null))
            .filter((v): v is PresenceViewer => v !== null);
          if (!cancelled) setViewers({ documentId, list });
        })
        .subscribe((status) => {
          if (status !== 'SUBSCRIBED' || cancelled) return;
          channelRef.current = joined;
          void joined.track({ userId, name, editing: editingRef.current });
        });
    })();

    return () => {
      cancelled = true;
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [documentId, userId, name, tabKey]);

  // 편집 상태가 바뀌면 다른 창에 알린다(채널 참여 전이면 참여할 때 이 값으로 보낸다)
  useEffect(() => {
    editingRef.current = editing;
    if (userId) void channelRef.current?.track({ userId, name, editing });
  }, [editing, userId, name]);

  return documentId && viewers?.documentId === documentId ? viewers.list : [];
}
