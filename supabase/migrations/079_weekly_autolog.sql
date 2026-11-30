-- Weekly autolog: isolated items, personal tokens, transactional document reconciliation.
-- Preflight (run against production before applying):
-- select column_name,data_type from information_schema.columns where table_schema='public' and table_name='documents';
-- select tgname,pg_get_triggerdef(oid) from pg_trigger where tgrelid='public.documents'::regclass and not tgisinternal;
-- Requires 071/076 and production output_format/storage_path columns. No existing data is rewritten.
-- Rollback: revert application deployment; retain tables/documents as ordinary weekly reports.
-- Integration: scripts/csrf-guard-scan.mjs permits withPersonalToken only on POST /api/mcp.
-- vercel.json UTC schedules: /api/cron/autolog-daily "10 15 * * *" (00:10 KST),
-- /api/cron/autolog-reminder "0 8 * * 1-5" (weekday 17:00 KST). Requires CRON_SECRET.
-- changed_at tracks document changes including deletions/restores for daily embeddings.
-- automatic_document_id reuses the single automatic document when switching targets repeatedly.
begin;
set local lock_timeout='3s';
create table if not exists public.personal_access_tokens (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users on delete cascade,
  name text not null check(char_length(name) between 1 and 50), token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null, scopes text[] not null default array['autolog:write'],
  created_at timestamptz not null default now(), expires_at timestamptz not null,
  last_used_at timestamptz, revoked_at timestamptz,
  check(expires_at>created_at and expires_at<=created_at+interval '365 days')
);
create index if not exists personal_tokens_active_user on public.personal_access_tokens(user_id) where revoked_at is null;
create table if not exists public.autolog_settings (
  user_id uuid primary key references public.users on delete cascade, enabled boolean not null,
  reminder boolean not null default true, updated_at timestamptz not null default now()
);
create table if not exists public.autolog_items (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users on delete cascade,
  work_date date not null, task_key text not null check(task_key ~ '^[a-z0-9가-힣][a-z0-9가-힣-]{0,39}$'),
  title text not null check(char_length(title) between 1 and 60), content text not null default '' check(char_length(content)<=300),
  progress text not null default '' check(char_length(progress)<=20),
  source text not null check(source in ('mcp','dashboard')), client text not null default '' check(char_length(client)<=40),
  sync_status text not null default 'pending' check(sync_status in ('pending','applied','user_edited','missing_in_doc','deleting','dismissed')),
  pending_reason text check(pending_reason in ('locked','new_version','manual_report','conflict','week_dismissed','error')),
  notified_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default clock_timestamp(),
  unique(user_id,work_date,task_key)
);
create index if not exists autolog_items_user_date on public.autolog_items(user_id,work_date);
create index if not exists autolog_items_waiting on public.autolog_items(sync_status) where sync_status in ('pending','deleting','missing_in_doc');
create table if not exists public.autolog_weeks (
  user_id uuid not null references public.users on delete cascade, week_start date not null check(extract(isodow from week_start)=1),
  document_id uuid references public.documents on delete set null, document_created_at timestamptz,
  automatic_document_id uuid references public.documents on delete set null,
  period_written text, report_date_written text, rows_hash text, embedded_at timestamptz, changed_at timestamptz,
  primary key(user_id,week_start)
);
do $$ declare t text; begin
  foreach t in array array['personal_access_tokens','autolog_settings','autolog_items','autolog_weeks'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant all on public.%I to service_role',t);
    if not exists(select 1 from pg_policies where schemaname='public' and tablename=t and policyname='active_user_required') then
      execute format('create policy active_user_required on public.%I as restrictive for all to authenticated using ((select public.current_user_is_active())) with check ((select public.current_user_is_active()))',t);
    end if;
  end loop;
end $$;

-- All entry points serialize on the same user/week key. Item snapshots are checked by apply.
create or replace function public.autolog_ensure_week_document(
  p_user uuid,p_week_start date,p_title text,p_content text,p_input_values jsonb,p_created_at timestamptz
) returns table(document_id uuid,state text) language plpgsql security definer set search_path=public as $$
declare w public.autolog_weeks; did uuid; born timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start,0));
  if extract(isodow from p_week_start)<>1 then raise invalid_parameter_value; end if;
  if not exists(select 1 from users where id=p_user and is_active) then raise insufficient_privilege; end if;
  if exists(select 1 from autolog_settings where user_id=p_user and not enabled) then raise exception 'autolog_disabled'; end if;
  select * into w from autolog_weeks where user_id=p_user and week_start=p_week_start;
  if w.document_id is not null then return query select w.document_id,'existing'::text; return; end if;
  if w.document_created_at is not null then return query select null::uuid,'dismissed'::text; return; end if;
  if w.user_id is null and exists(select 1 from documents d where d.created_by=p_user and d.parent_id is null
    and d.created_at>=p_week_start::timestamp at time zone 'Asia/Seoul'
    and d.created_at<(p_week_start+7)::timestamp at time zone 'Asia/Seoul'
    and public.document_builtin_template_name(d.template_id,d.title,public.document_inputs_of(d.input_values,d.content))='주간업무') then
    return query select null::uuid,'manual_report'::text; return;
  end if;
  born:=least(now(),p_created_at);
  insert into documents(title,content,input_values,status,created_by,output_format,created_at,template_id,parent_id,origin_document_id,storage_path)
    values(p_title,p_content,coalesce(p_input_values,'{}')||jsonb_build_object('__template_name','주간업무'),
      'draft',p_user,'pdf',born,null,null,null,null) returning id into did;
  insert into autolog_weeks(user_id,week_start,document_id,automatic_document_id,document_created_at,period_written,report_date_written)
    values(p_user,p_week_start,did,did,born,p_input_values->>'report_period',p_input_values->>'report_date')
    on conflict(user_id,week_start) do update set document_id=excluded.document_id,document_created_at=excluded.document_created_at,
      automatic_document_id=excluded.automatic_document_id,period_written=excluded.period_written,report_date_written=excluded.report_date_written,rows_hash=null;
  return query select did,'created'::text;
end $$;

create or replace function public.autolog_apply_rows(
  p_document uuid,p_user uuid,p_week_start date,p_expected_rows text,p_expected_period text,p_expected_date text,
  p_rows text,p_period text,p_report_date text,p_content text,p_item_results jsonb
) returns text language plpgsql security definer set search_path=public as $$
declare d public.documents; r record; root uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start,0));
  if not exists(select 1 from users where id=p_user and is_active) then return 'forbidden'; end if;
  if exists(select 1 from autolog_settings where user_id=p_user and not enabled) then return 'forbidden'; end if;
  select * into d from documents where id=p_document for update;
  if not found then return 'missing'; end if;
  if d.created_by is distinct from p_user then return 'forbidden'; end if;
  if not exists(select 1 from autolog_weeks where user_id=p_user and week_start=p_week_start and document_id=p_document) then return 'conflict'; end if;
  if d.status='approved' or exists(select 1 from approval_requests where document_id=p_document and status='approved') then return 'approved'; end if;
  if d.status in ('in_approval','submitted') or exists(select 1 from approval_requests where document_id=p_document and status='pending') then return 'locked'; end if;
  root := coalesce(d.parent_id,d.id);
  if exists(select 1 from documents n where (n.id=root or n.parent_id=root) and n.id<>d.id
    and (n.version_number>d.version_number or (n.version_number=d.version_number and n.created_at>d.created_at))) then return 'new_version'; end if;
  if d.input_values->>'work_rows' is distinct from p_expected_rows
    or d.input_values->>'report_period' is distinct from p_expected_period
    or d.input_values->>'report_date' is distinct from p_expected_date then return 'conflict'; end if;
  if char_length(p_rows)>50000 then return 'too_long'; end if;
  -- Lock item rows too: a concurrent upsert must not overwrite/erase a newer item state.
  perform 1 from autolog_items where user_id=p_user and work_date between p_week_start and p_week_start+6 order by id for update;
  if (select count(*) from autolog_items where user_id=p_user and work_date between p_week_start and p_week_start+6) <> jsonb_array_length(p_item_results)
    or exists(select 1 from jsonb_to_recordset(p_item_results) as x(id uuid,updated_at timestamptz,sync_status text)
      left join autolog_items i on i.id=x.id and i.user_id=p_user and i.work_date between p_week_start and p_week_start+6
      where i.id is null or i.updated_at is distinct from x.updated_at or x.sync_status not in ('applied','user_edited','missing_in_doc','deleting','dismissed')) then return 'conflict'; end if;
  if d.input_values->>'work_rows' is distinct from p_rows or (p_period is not null and d.input_values->>'report_period' is distinct from p_period)
    or (p_report_date is not null and d.input_values->>'report_date' is distinct from p_report_date) then
    update autolog_weeks set changed_at=clock_timestamp() where user_id=p_user and week_start=p_week_start;
  end if;
  -- R14: 사용자가 고른 대상 문서(p_content null)는 본문을 건드리지 않는다 — content 를 SET 목록에서 아예 뺀다.
  -- 같은 값이라도 content 를 SET 하면 059 트리거(before update of content)가 돌아, 본문 첫 줄의 옛 입력값 주석으로
  -- input_values 를 되돌려 새 행이 사라진다(codex 재현, 설계 §21.1 R25)
  if p_content is null then
    update documents set input_values=coalesce(input_values,'{}')||jsonb_build_object('work_rows',p_rows)
      ||case when p_period is null then '{}'::jsonb else jsonb_build_object('report_period',p_period) end
      ||case when p_report_date is null then '{}'::jsonb else jsonb_build_object('report_date',p_report_date) end
      where id=p_document;
  else
    update documents set input_values=coalesce(input_values,'{}')||jsonb_build_object('work_rows',p_rows)
      ||case when p_period is null then '{}'::jsonb else jsonb_build_object('report_period',p_period) end
      ||case when p_report_date is null then '{}'::jsonb else jsonb_build_object('report_date',p_report_date) end,
      content=p_content where id=p_document;
  end if;
  -- 사후 확인: 트리거 등으로 넣으려던 행이 실제로 들어가지 않았다면 '반영됨'으로 거짓 보고하지 않고 전체를 되돌린다
  if (select input_values->>'work_rows' from documents where id=p_document) is distinct from p_rows then
    raise exception 'autolog_apply_not_persisted';
  end if;
  for r in select * from jsonb_to_recordset(p_item_results) as x(id uuid,sync_status text) loop
    if r.sync_status='deleting' then delete from autolog_items where id=r.id and user_id=p_user;
    else update autolog_items set sync_status=r.sync_status,pending_reason=null where id=r.id and user_id=p_user; end if;
  end loop;
  update autolog_weeks set rows_hash=encode(sha256(convert_to(p_rows,'UTF8')),'hex'),
    period_written=coalesce(p_period,period_written),report_date_written=coalesce(p_report_date,report_date_written)
    where user_id=p_user and week_start=p_week_start;
  return 'applied';
end $$;

-- Atomic quota/settings/upsert, instead of count-then-insert races in application code.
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
  if old.id is not null and old.title=p_body->>'title' and old.content=p_body->>'content' and old.progress=p_body->>'progress' and old.sync_status not in ('deleting','missing_in_doc') then
    return jsonb_build_object('status','unchanged','item',to_jsonb(old));
  end if;
  if old.id is null and ((select count(*) from autolog_items where user_id=p_user and work_date=dt)>=20
    or (select count(*) from autolog_items where user_id=p_user and work_date between ws and ws+6)>=60) then raise exception 'item_limit'; end if;
  st:=case when old.id is null then 'created' else 'updated' end;
  insert into autolog_items(user_id,work_date,task_key,title,content,progress,source,client)
    values(p_user,dt,p_body->>'task_key',p_body->>'title',p_body->>'content',p_body->>'progress',p_source,p_client)
    on conflict(user_id,work_date,task_key) do update set title=excluded.title,content=excluded.content,progress=excluded.progress,
      source=excluded.source,client=excluded.client,sync_status=case when autolog_items.sync_status='user_edited' then 'user_edited' else 'pending' end,
      pending_reason=null,updated_at=clock_timestamp() returning * into result;
  return jsonb_build_object('status',st,'item',to_jsonb(result));
end $$;

create or replace function public.autolog_set_target(p_user uuid,p_week_start date,p_document uuid)
returns void language plpgsql security definer set search_path=public as $$
declare d public.documents;
begin
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start,0));
  if extract(isodow from p_week_start)<>1 or not exists(select 1 from users where id=p_user and is_active) then raise invalid_parameter_value; end if;
  if exists(select 1 from autolog_settings where user_id=p_user and not enabled) then raise exception 'autolog_disabled'; end if;
  -- Repeated 'separate document' requests reuse this week's own automatic document.
  if p_document is null then
    select automatic_document_id into p_document from autolog_weeks where user_id=p_user and week_start=p_week_start;
  end if;
  if p_document is not null then
    select * into d from documents where id=p_document for update;
    if not found or d.created_by is distinct from p_user or d.status in ('approved','submitted','in_approval')
      or exists(select 1 from approval_requests where document_id=p_document and status in ('pending','approved'))
      or d.created_at<p_week_start::timestamp at time zone 'Asia/Seoul' or d.created_at>=(p_week_start+7)::timestamp at time zone 'Asia/Seoul'
      or public.document_builtin_template_name(d.template_id,d.title,public.document_inputs_of(d.input_values,d.content)) is distinct from '주간업무' then raise invalid_parameter_value; end if;
  end if;
  insert into autolog_weeks(user_id,week_start,document_id,document_created_at,period_written,report_date_written)
    values(p_user,p_week_start,p_document,d.created_at,null,null)
    on conflict(user_id,week_start) do update set document_id=excluded.document_id,document_created_at=excluded.document_created_at,
      period_written=case when autolog_weeks.document_id=excluded.document_id then autolog_weeks.period_written else null end,
      report_date_written=case when autolog_weeks.document_id=excluded.document_id then autolog_weeks.report_date_written else null end,rows_hash=null;
  -- Explicitly selecting a target or requesting a separate document authorizes insertion there.
  update autolog_items set sync_status=case when sync_status='deleting' then 'deleting' else 'pending' end,
    pending_reason=null,updated_at=clock_timestamp() where user_id=p_user and work_date between p_week_start and p_week_start+6;
end $$;

create or replace function public.autolog_mutate_item(p_user uuid,p_id uuid,p_restore boolean)
returns public.autolog_items language plpgsql security definer set search_path=public as $$
declare i public.autolog_items; ws date;
begin
  select * into i from autolog_items where id=p_id and user_id=p_user;
  if not found then raise no_data_found; end if;
  ws:=i.work_date-(extract(isodow from i.work_date)::integer-1);
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||ws,0));
  if not exists(select 1 from users where id=p_user and is_active) then raise insufficient_privilege; end if;
  if exists(select 1 from autolog_settings where user_id=p_user and not enabled) then raise exception 'autolog_disabled'; end if;
  if i.work_date not between (now() at time zone 'Asia/Seoul')::date-13 and (now() at time zone 'Asia/Seoul')::date then raise invalid_parameter_value; end if;
  update autolog_items set sync_status=case when p_restore then 'pending' else 'deleting' end,pending_reason=null,updated_at=clock_timestamp()
    where id=p_id and user_id=p_user returning * into i;
  if not found then raise no_data_found; end if;
  return i;
end $$;

create or replace function public.autolog_defer_items(p_user uuid,p_week_start date,p_state text,p_items jsonb)
returns integer language plpgsql security definer set search_path=public as $$
declare changed integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start,0));
  -- 승인 마감은 미반영(pending·deleting)만 dismissed(R3). 값이 같으면 갱신하지 않고, 실제로 바뀐 수를 돌려준다
  -- — 호출부는 0 이면 알리지 않는다(매일 정리가 같은 대기·마감을 반복 알리지 않게, R15)
  with target as (
    select i.id,
      case when p_state='approved' then 'dismissed' else i.sync_status end as next_status,
      case when p_state='approved' then null when p_state='dismissed' then 'week_dismissed'
        when p_state in ('locked','new_version','manual_report','conflict') then p_state else 'error' end as next_reason
    from autolog_items i join jsonb_to_recordset(p_items) as x(id uuid,updated_at timestamptz,sync_status text) on i.id=x.id
    where i.user_id=p_user and i.work_date between p_week_start and p_week_start+6
      and i.updated_at=x.updated_at and i.sync_status=x.sync_status
      and (p_state<>'approved' or i.sync_status in ('pending','deleting'))
  )
  update autolog_items i set sync_status=t.next_status,pending_reason=t.next_reason,updated_at=clock_timestamp()
    from target t where i.id=t.id
      and (i.sync_status is distinct from t.next_status or i.pending_reason is distinct from t.next_reason);
  get diagnostics changed = row_count;
  return changed;
end $$;

-- R17: 4주 지난 대기 마감을 주 잠금 안에서 — pending→dismissed, deleting→항목 삭제(행은 잠긴 문서에 남아도 사람 행 취급)
create or replace function public.autolog_expire_items(p_users uuid[],p_before date)
returns integer language plpgsql security definer set search_path=public as $$
declare w record; n integer := 0; c integer;
begin
  for w in select distinct i.user_id,(i.work_date-(extract(isodow from i.work_date)::integer-1))::date as ws
    from autolog_items i where i.user_id=any(p_users) and i.work_date<p_before and i.sync_status in ('pending','deleting')
    order by 1,2 loop -- 잠금 획득 순서 고정(사용자·주 오름차순) — 겹친 실행끼리 교착하지 않게
    perform pg_advisory_xact_lock(hashtextextended('autolog:'||w.user_id||w.ws,0));
    delete from autolog_items where user_id=w.user_id and work_date between w.ws and w.ws+6 and work_date<p_before and sync_status='deleting';
    get diagnostics c = row_count; n := n + c;
    update autolog_items set sync_status='dismissed',pending_reason=null,updated_at=clock_timestamp()
      where user_id=w.user_id and work_date between w.ws and w.ws+6 and work_date<p_before and sync_status='pending';
    get diagnostics c = row_count; n := n + c;
  end loop;
  return n;
end $$;

create or replace function public.autolog_list_weeks(p_user uuid,p_from date,p_to date)
returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('week_start',s.ws::date,'document_id',w.document_id,'document_title',d.title,
    'candidates',(select coalesce(jsonb_agg(c),'[]') from (
      select n.id,n.title,n.created_at from documents n where n.created_by=p_user
      and n.created_at>=s.ws at time zone 'Asia/Seoul' and n.created_at<(s.ws+interval '7 days') at time zone 'Asia/Seoul'
      and n.status not in ('approved','submitted','in_approval')
      and not exists(select 1 from approval_requests a where a.document_id=n.id and a.status in ('pending','approved'))
      and public.document_builtin_template_name(n.template_id,n.title,public.document_inputs_of(n.input_values,n.content))='주간업무'
      order by n.created_at desc,n.id limit 100
    ) c)) order by s.ws),'[]')
  from generate_series(date_trunc('week',p_from::timestamp),date_trunc('week',p_to::timestamp),interval '7 days') s(ws)
  left join autolog_weeks w on w.user_id=p_user and w.week_start=s.ws::date
  left join documents d on d.id=w.document_id and d.created_by=p_user
  where p_to>=p_from and p_to-p_from<=30 and exists(select 1 from users where id=p_user and is_active)
$$;

-- Group before returning so PostgREST's row cap cannot hide a user's existing daily item.
create or replace function public.autolog_pending_weeks(p_users uuid[],p_since date)
returns table(user_id uuid,week_start date) language sql stable security definer set search_path=public as $$
  select i.user_id,(i.work_date-(extract(isodow from i.work_date)::integer-1))::date
  from autolog_items i join users u on u.id=i.user_id and u.is_active
  join autolog_settings s on s.user_id=i.user_id and s.enabled
  where i.user_id=any(p_users) and i.work_date>=p_since and i.sync_status in ('pending','deleting')
  group by 1,2
$$;

create or replace function public.autolog_reminder_candidates(p_users uuid[],p_today date)
returns table(user_id uuid) language sql stable security definer set search_path=public as $$
  select s.user_id from autolog_settings s join users u on u.id=s.user_id and u.is_active
  where s.enabled and s.reminder and s.user_id=any(p_users)
  and not exists(select 1 from autolog_items i where i.user_id=s.user_id and i.work_date=p_today)
  and not exists(select 1 from leave_requests l where l.user_id=s.user_id and l.status='approved' and l.start_date<=p_today and l.end_date>=p_today)
  and not exists(select 1 from notifications n where n.recipient_id=s.user_id and n.type='autolog_reminder'
    and n.created_at>=p_today::timestamp at time zone 'Asia/Seoul')
$$;

create or replace function public.autolog_create_token(p_user uuid,p_name text,p_hash text,p_prefix text,p_days integer)
returns public.personal_access_tokens language plpgsql security definer set search_path=public as $$
declare t public.personal_access_tokens;
begin
  perform 1 from users where id=p_user and is_active for update;
  if not found then raise insufficient_privilege; end if;
  if p_days not in (30,90,365) then raise invalid_parameter_value; end if;
  if (select count(*) from personal_access_tokens where user_id=p_user and revoked_at is null and expires_at>now())>=5 then raise exception 'token_limit'; end if;
  insert into personal_access_tokens(user_id,name,token_hash,token_prefix,expires_at)
    values(p_user,p_name,p_hash,p_prefix,now()+make_interval(days=>p_days)) returning * into t;
  return t;
end $$;

do $$ declare f record; begin
  for f in select p.oid,p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('autolog_ensure_week_document','autolog_apply_rows','autolog_save_item','autolog_set_target','autolog_create_token','autolog_mutate_item','autolog_defer_items','autolog_list_weeks','autolog_pending_weeks','autolog_reminder_candidates','autolog_expire_items') loop
    if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=f.oid and
      (r.rolsuper or r.rolbypassrls or (not exists(select 1 from pg_class c where c.oid in
        ('public.users'::regclass,'public.documents'::regclass,'public.autolog_items'::regclass,'public.autolog_weeks'::regclass,'public.personal_access_tokens'::regclass,'public.autolog_settings'::regclass)
        and (c.relowner<>r.oid or c.relforcerowsecurity))))) then raise exception 'autolog function owner must bypass RLS'; end if;
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
commit;
