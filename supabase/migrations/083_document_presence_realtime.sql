-- 083: 문서 '다른 곳에서 보는 중' 표시(Realtime presence) — 그 문서를 볼 수 있는 사람만 채널에 들어온다
--
-- 배경(2026-12-03 대장 결정, 4번 A안 2단계):
--   문서 창·상세 화면이 private 채널 'doc-presence:<문서 id>' 에 들어가 누가 보고 있는지 주고받는다.
--   공개 채널은 앱에 공개된 anon 키만으로 '누가 어떤 문서를 보는지' 엿볼 수 있어 쓰지 않는다.
--   private 채널은 realtime.messages RLS 가 허용해야 들어갈 수 있다(정책이 없으면 Unauthorized — 2026-12-03 운영 실측).
--   허용 기준 = 그 문서를 지금 사용자 권한으로 조회할 수 있는가(documents RLS: 작성자·같은 부서·활성 사용자 그대로).
--
-- 읽기 정책에 broadcast 도 넣는다 — Realtime 이 private 채널 참여 때 broadcast 읽기까지 확인해서 presence 만 허용하면
--   볼 수 있는 문서도 Unauthorized 로 거부됐다(2026-12-03 운영 실측). 쓰기는 presence 만이라 이 채널에 broadcast 를 보낼 수 없다.
-- 함수는 security invoker — 호출한 사용자의 documents RLS 로 판정한다(definer 로 바꾸면 모든 문서가 보이므로 금지).
-- DROP 없음(정책은 없을 때만 만든다).
--
-- 되돌리기:
--   drop policy if exists document_presence_read on realtime.messages;
--   drop policy if exists document_presence_write on realtime.messages;
--   drop function if exists public.can_join_document_presence(text);
--   (앱은 채널 참여가 거부되면 표시만 하지 않는다 — 문서 보기·저장에는 영향 없음)

begin;
set local lock_timeout = '3s';

create or replace function public.can_join_document_presence(p_topic text)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare doc_id text := substring(p_topic from '^doc-presence:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
begin
  if doc_id is null then
    return false;
  end if;
  return exists (select 1 from public.documents d where d.id = doc_id::uuid);
end;
$$;

revoke all on function public.can_join_document_presence(text) from public, anon;
grant execute on function public.can_join_document_presence(text) to authenticated;

do $policies$
begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'document_presence_read') then
    create policy document_presence_read on realtime.messages
      for select to authenticated
      using (realtime.messages.extension in ('presence', 'broadcast') and public.can_join_document_presence((select realtime.topic())));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'document_presence_write') then
    create policy document_presence_write on realtime.messages
      for insert to authenticated
      with check (realtime.messages.extension = 'presence' and public.can_join_document_presence((select realtime.topic())));
  end if;
end $policies$;

commit;

-- 적용 후 확인 SQL:
--   select policyname, cmd from pg_policies where schemaname = 'realtime' and tablename = 'messages';  -- read SELECT(presence·broadcast), write INSERT(presence)
--   select has_function_privilege('anon', 'public.can_join_document_presence(text)', 'EXECUTE');       -- false
--   select prosecdef from pg_proc where oid = 'public.can_join_document_presence(text)'::regprocedure;  -- false(invoker)
