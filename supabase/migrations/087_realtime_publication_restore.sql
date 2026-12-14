-- ============================================================
-- Migration 087: Realtime 발행 목록 복구 (messages · notifications)
-- ------------------------------------------------------------
-- 2026-12-14 운영 조회: supabase_realtime 발행에 테이블이 0개였다.
-- 037 에서 notifications 를 넣었지만 서울 리전 이전 뒤 빠진 것으로 보이며,
-- messages 는 어느 마이그레이션에서도 넣은 적이 없다.
-- 그 결과 알림 슬라이드·대화창 새 메시지·메뉴 안 읽은 뱃지가 실시간으로 오지 않았다.
--
-- 받는 범위는 기존 RLS 가 그대로 정한다(postgres_changes 는 구독자 권한으로 판정):
--   messages      : messages_select = 내가 속한 채널만 + active_user_required(RESTRICTIVE)
--   notifications : notifications_select = 본인 것만 + active_user_required(RESTRICTIVE)
-- 멱등·비파괴(존재검사 후 추가) — 재실행 안전.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END $$;

-- 확인:
-- select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1;
--   → messages, notifications
