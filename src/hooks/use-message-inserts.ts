'use client';

import { useEffect, useId, useRef } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { applyRealtimeAuth } from '@/lib/supabase/realtime-auth';

export interface MessageInsertRow {
  id: string;
  channel_id: string | null;
  sender_id: string | null;
  content: string | null;
  created_at: string;
}

/**
 * 새 메시지 INSERT 를 Realtime 으로 받는다.
 * 채널 필터 없이 구독해도 RLS(messages_select)가 내가 속한 채널 메시지만 보내 준다.
 * 같은 화면에 여러 곳(메뉴 뱃지·메시지 화면)이 구독하므로 topic 은 인스턴스마다 다르게 둔다.
 */
export function useMessageInserts(enabled: boolean, onInsert: (row: MessageInsertRow) => void) {
  const instanceId = useId();
  const onInsertRef = useRef(onInsert);
  useEffect(() => { onInsertRef.current = onInsert; }, [onInsert]);

  useEffect(() => {
    if (!enabled) return;
    const supabase = createClient();
    if (!supabase) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let authListener: { unsubscribe: () => void } | null = null;

    const subscribe = () => {
      if (cancelled || channel) return;
      channel = supabase
        .channel(`message-inserts:${instanceId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages' },
          (payload) => onInsertRef.current(payload.new as MessageInsertRow),
        )
        .subscribe();
    };

    (async () => {
      if (await applyRealtimeAuth(supabase)) {
        subscribe();
        return;
      }
      if (cancelled) return;
      // 세션이 아직 준비 전이면 로그인 세션이 생기는 순간 구독한다(anon 으로 구독하면 RLS 에 막혀 아무것도 안 옴)
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        if (!session?.access_token || cancelled || channel) return;
        supabase.realtime.setAuth(session.access_token);
        subscribe();
      });
      authListener = data.subscription;
    })();

    return () => {
      cancelled = true;
      authListener?.unsubscribe();
      if (channel) supabase.removeChannel(channel);
    };
  }, [enabled, instanceId]);
}
