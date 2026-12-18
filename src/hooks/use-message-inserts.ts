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

/** 실시간 구독 상태 — ok: 가입됨, lost: 끊김·오류·시간 초과(그동안 새 메시지 알림이 오지 않는다) */
export type MessageInsertsStatus = 'ok' | 'lost';
// 끊긴 뒤 다시 가입됐는지 확인하는 간격 — 다시 가입될 때 콜백이 또 오는지는 라이브러리 내부(phoenix) 동작이라 채널 상태도 본다
const REJOIN_CHECK_MS = 5000;

/**
 * 새 메시지 INSERT 를 Realtime 으로 받는다.
 * 채널 필터 없이 구독해도 RLS(messages_select)가 내가 속한 채널 메시지만 보내 준다.
 * 같은 화면에 여러 곳(메뉴 뱃지·메시지 화면)이 구독하므로 topic 은 인스턴스마다 다르게 둔다.
 */
export function useMessageInserts(
  enabled: boolean,
  onInsert: (row: MessageInsertRow) => void,
  onStatus?: (status: MessageInsertsStatus) => void,
) {
  const instanceId = useId();
  const onInsertRef = useRef(onInsert);
  useEffect(() => { onInsertRef.current = onInsert; }, [onInsert]);
  const onStatusRef = useRef(onStatus);
  useEffect(() => { onStatusRef.current = onStatus; }, [onStatus]);

  useEffect(() => {
    if (!enabled) return;
    const supabase = createClient();
    if (!supabase) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let authListener: { unsubscribe: () => void } | null = null;
    let lost = false;
    let rejoinTimer: ReturnType<typeof setInterval> | null = null;

    const report = (next: MessageInsertsStatus) => {
      if (cancelled) return;
      if (next === 'lost') {
        if (!lost) {
          lost = true;
          onStatusRef.current?.('lost');
        }
        // 다시 가입되면 알린다(콜백이 오지 않는 경우 대비해 채널 상태로도 확인)
        if (!rejoinTimer) {
          // 오프라인 중에는 '연결됨'으로 보지 않는다 — 끊긴 직후엔 소켓이 아직 살아 있는 것처럼 보인다(하트비트 시간 초과까지 25~50초)
          rejoinTimer = setInterval(() => {
            if (navigator.onLine !== false && channel?.state === 'joined') report('ok');
          }, REJOIN_CHECK_MS);
        }
        return;
      }
      if (rejoinTimer) { clearInterval(rejoinTimer); rejoinTimer = null; }
      if (lost) lost = false;
      onStatusRef.current?.('ok');
    };

    const subscribe = () => {
      if (cancelled || channel) return;
      channel = supabase
        .channel(`message-inserts:${instanceId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages' },
          (payload) => onInsertRef.current(payload.new as MessageInsertRow),
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') report('ok');
          else report('lost'); // CHANNEL_ERROR · TIMED_OUT · CLOSED
        });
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

    // Wi‑Fi 끊김 등은 브라우저가 바로 알려 준다 — 실시간 연결의 하트비트 시간 초과(25~50초)를 기다리지 않고 '끊김'으로
    const onOffline = () => report('lost');
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('offline', onOffline);
      if (rejoinTimer) clearInterval(rejoinTimer);
      authListener?.unsubscribe();
      if (channel) supabase.removeChannel(channel);
    };
  }, [enabled, instanceId]);
}
