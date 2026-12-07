-- 086: 주간업무 프로젝트별 정리(12-07 대장) — 자동기록 항목에 프로젝트명
--
-- 배경: 주간업무를 날짜별이 아니라 프로젝트별로 묶는다(금주 업무 표 첫 칸 = 프로젝트, 내용 = 그 주 작업 내역).
--   커넥터(AI)가 작업마다 project 를 보내고, 문서 줄(work_rows)에 project 로 들어간다. 없으면 '기타'로 묶임(화면 규칙).
-- 변경: autolog_items.project 칸(빈 값 기본, 40자) + autolog_save_item 이 project 를 저장·비교(079 정의에서 project 만 추가).
-- 순서: 이 마이그레이션을 먼저 적용하고 앱을 배포한다(앱이 항목 조회에 project 칸을 읽는다).
-- 되돌리기: 079 의 autolog_save_item 을 다시 실행하고 alter table public.autolog_items drop column if exists project;

begin;
set local lock_timeout = '3s';

alter table public.autolog_items add column if not exists project text not null default ''
  check (char_length(project) <= 40);

create or replace function public.autolog_save_item(p_user uuid,p_body jsonb,p_source text,p_client text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare dt date:=(p_body->>'date')::date; ws date; old public.autolog_items; result public.autolog_items; st text;
begin
  ws:=dt-(extract(isodow from dt)::integer-1);
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||ws,0));
  perform 1 from users where id=p_user and is_active for update;
  if not found then raise insufficient_privilege; end if;
  if dt not between (now() at time zone 'Asia/Seoul')::date-13 and (now() at time zone 'Asia/Seoul')::date then raise invalid_parameter_value; end if;
  insert into autolog_settings(user_id,enabled) values(p_user,true) on conflict do nothing;
  if not (select enabled from autolog_settings where user_id=p_user) then raise exception 'autolog_disabled'; end if;
  select * into old from autolog_items where user_id=p_user and work_date=dt and task_key=p_body->>'task_key';
  if old.id is not null and old.title=p_body->>'title' and old.content=p_body->>'content' and old.progress=p_body->>'progress'
    and (coalesce(p_body->>'project','')='' or old.project=p_body->>'project') and old.sync_status not in ('deleting','missing_in_doc') then
    return jsonb_build_object('status','unchanged','item',to_jsonb(old));
  end if;
  if old.id is null and ((select count(*) from autolog_items where user_id=p_user and work_date=dt)>=20
    or (select count(*) from autolog_items where user_id=p_user and work_date between ws and ws+6)>=60) then raise exception 'item_limit'; end if;
  st:=case when old.id is null then 'created' else 'updated' end;
  insert into autolog_items(user_id,work_date,task_key,title,content,progress,project,source,client)
    values(p_user,dt,p_body->>'task_key',p_body->>'title',p_body->>'content',p_body->>'progress',coalesce(p_body->>'project',''),p_source,p_client)
    on conflict(user_id,work_date,task_key) do update set title=excluded.title,content=excluded.content,progress=excluded.progress,
      -- 프로젝트를 빼고 다시 보내면(옛 연결) 저장된 프로젝트를 지우지 않는다
      project=case when excluded.project='' then autolog_items.project else excluded.project end,
      source=excluded.source,client=excluded.client,sync_status=case when autolog_items.sync_status='user_edited' then 'user_edited' else 'pending' end,
      pending_reason=null,updated_at=clock_timestamp() returning * into result;
  return jsonb_build_object('status',st,'item',to_jsonb(result));
end $$;

revoke all on function public.autolog_save_item(uuid,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.autolog_save_item(uuid,jsonb,text,text) to service_role;

commit;

-- 적용 후 확인:
--   select column_name, data_type, column_default from information_schema.columns where table_name='autolog_items' and column_name='project';
--   select has_function_privilege('authenticated', 'public.autolog_save_item(uuid,jsonb,text,text)', 'EXECUTE');  -- false
--   select has_function_privilege('service_role', 'public.autolog_save_item(uuid,jsonb,text,text)', 'EXECUTE');   -- true
