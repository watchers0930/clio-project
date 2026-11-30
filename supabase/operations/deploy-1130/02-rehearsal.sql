-- 리허설 전용: SQL Editor 에 통째로 붙여 실행. 마지막 rollback 으로 아무것도 남지 않는다.
-- 070~075 본문(begin/commit 제거, 마이그레이션에서 기계적으로 생성 — 본문 수정 금지) → 단정(assert) 확인 → rollback.
-- 판정: 오류 없이 끝나면 통과(확인은 실패 시 오류를 낸다 — SQL Editor 가 마지막 결과만 보여도 판정 가능).
-- ⚠️ 075 에 DROP CONSTRAINT 가 있어 SQL Editor 가 확인창을 띄운다 — rollback 으로 끝나므로 남지 않는다.
-- ⚠️ 071 은 RLS 테이블 전체에 정책을 만들며 잠금을 잡는다 — 사용이 적은 시간에 실행(lock_timeout 3초, 막히면 오류로 끝남).
begin;
set local lock_timeout = '3s';

-- ===== 070_delete_document_chain.sql =====
-- Refuse drifted pre-existing objects; preserve their definitions for operator review.
do $preflight$
declare expected record; existing record;
begin
  for expected in select * from (values
    ('public.delete_document_chain(uuid,uuid,boolean)','record','v','31e8de36a9c16f44b048286e8df7108a'),
    ('public.submit_document_approval(uuid,uuid,jsonb,text)','uuid','v','be08fa9db819989c2fc2468db301e506')
  ) as x(signature, return_type, volatility, body_hash) loop
    select p.* into existing from pg_proc p where p.oid=to_regprocedure(expected.signature);
    if found then
      if existing.proowner <> (select oid from pg_roles where rolname=current_user)
        or not existing.prosecdef or existing.provolatile::text <> expected.volatility
        or format_type(existing.prorettype,null) <> expected.return_type
        or existing.proconfig is distinct from array['search_path=public']
        or md5(regexp_replace(existing.prosrc, '\s+', '', 'g')) <> expected.body_hash
        or exists(select 1 from aclexplode(coalesce(existing.proacl,acldefault('f',existing.proowner))) a
          where a.grantee <> existing.proowner and a.grantee not in (
            select oid from pg_roles where rolname in ('service_role')
          ))
      then raise exception 'pre-existing function contract mismatch: %', expected.signature; end if;
    end if;
  end loop;
end $preflight$;
-- The lock protocol relies on validated, immediate foreign keys to document IDs.
do $references$
declare expected record; relation regclass; column_number smallint; document_id_number smallint;
begin
  select attnum into document_id_number from pg_attribute where attrelid='public.documents'::regclass and attname='id';
  for expected in select * from (values
    ('documents','parent_id'),('documents','origin_document_id'),
    ('approval_requests','document_id'),('leave_requests','document_id')
  ) as x(table_name,column_name) loop
    relation := to_regclass(format('public.%I',expected.table_name));
    select attnum into column_number from pg_attribute where attrelid=relation and attname=expected.column_name and not attisdropped;
    if not exists(select 1 from pg_constraint c where c.conrelid=relation and c.contype='f'
      and c.confrelid='public.documents'::regclass and c.conkey=array[column_number]
      and c.confkey=array[document_id_number] and c.convalidated and not c.condeferrable)
    then raise exception 'validated immediate document FK required: %.%',expected.table_name,expected.column_name; end if;
  end loop;
  if exists(select 1 from public.documents c join public.documents r on r.id=c.parent_id where r.parent_id is not null)
  then raise exception 'nested document version chains require operator repair'; end if;
end $references$;
create or replace function public.delete_document_chain(p_root uuid, p_actor uuid, p_actor_is_admin boolean)
returns table (id uuid, storage_path text)
language plpgsql security definer set search_path = public
as $$
declare
  actor_role text;
  actor_active boolean;
  root_owner uuid;
  root_parent uuid;
  chain uuid[];
begin
  set local lock_timeout = '5s';
  if p_root is null or p_actor is null or p_actor_is_admin is null then
    raise exception 'invalid argument' using errcode = '22023', detail = 'invalid_argument';
  end if;
  select u.role, u.is_active into actor_role, actor_active from public.users u where u.id = p_actor;
  if actor_active is distinct from true then
    raise exception 'inactive actor' using errcode = '42501', detail = 'actor_inactive';
  end if;
  if p_actor_is_admin is distinct from (actor_role = 'admin') then
    raise exception 'admin mismatch' using errcode = '42501', detail = 'not_owner';
  end if;
  select d.created_by, d.parent_id into root_owner, root_parent from public.documents d where d.id = p_root for update;
  if not found then
    raise exception 'missing document' using errcode = 'P0002', detail = 'document_not_found';
  end if;
  if root_parent is not null then
    raise exception 'root required' using errcode='22023', detail='invalid_argument';
  end if;
  if not p_actor_is_admin and root_owner is distinct from p_actor then
    raise exception 'not owner' using errcode = '42501', detail = 'not_owner';
  end if;
  perform d.id from public.documents d where d.id = p_root or d.parent_id = p_root order by d.id for update;
  select array_agg(d.id) into chain from public.documents d where d.id = p_root or d.parent_id = p_root;
  perform d.id from public.documents d where d.parent_id = any(chain) or d.origin_document_id = any(chain) order by d.id for update;
  perform r.id from public.approval_requests r where r.document_id = any(chain) order by r.id for update;
  -- Separate statements use fresh READ COMMITTED snapshots after waiting for locks.
  if not p_actor_is_admin and (
    exists(select 1 from public.documents d where d.id = any(chain) and d.status in ('in_approval','submitted','approved'))
    or exists(select 1 from public.approval_requests r where r.document_id = any(chain) and r.status in ('pending','approved'))
  ) then
    raise exception 'workflow locked' using errcode = '42501', detail = 'workflow_locked';
  end if;
  if exists(select 1 from public.documents d
    where (d.parent_id = any(chain) or d.origin_document_id = any(chain))
    and (d.status in ('in_approval','submitted','approved') or exists(
      select 1 from public.approval_requests r where r.document_id = d.id and r.status in ('pending','approved')
    ))) then
    raise exception 'locked reference' using errcode = '23001', detail = 'locked_reference';
  end if;
  if exists(select 1 from public.leave_requests l where l.document_id = any(chain))
    or exists(select 1 from public.leave_approval_history h
      join public.approval_requests r on r.id=h.request_id where r.document_id=any(chain)) then
    raise exception 'leave linked' using errcode = '23001', detail = 'leave_linked';
  end if;
  delete from public.todo_extractions t where t.document_id = any(chain);
  return query delete from public.documents d where d.id = any(chain) and d.id <> p_root returning d.id, d.storage_path;
  return query delete from public.documents d where d.id = p_root returning d.id, d.storage_path;
end;
$$;
revoke all on function public.delete_document_chain(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.delete_document_chain(uuid,uuid,boolean) to service_role;
-- All submission state is committed together; no compensating DELETE is needed.
create or replace function public.submit_document_approval(
  p_document uuid, p_actor uuid, p_line jsonb, p_signature text
) returns uuid language plpgsql security definer set search_path=public
as $$
declare doc public.documents; request_id uuid; steps integer;
begin
  set local lock_timeout='5s';
  if p_document is null or p_actor is null or jsonb_typeof(p_line) is distinct from 'array' then
    raise exception 'invalid submission' using errcode='22023', detail='invalid_argument';
  end if;
  if not exists(select 1 from public.users where id=p_actor and is_active) then
    raise exception 'inactive actor' using errcode='42501', detail='actor_inactive';
  end if;
  -- Same lock order as delete_document_chain: document before approval request.
  select * into doc from public.documents where id=p_document for update;
  if not found then raise exception 'missing document' using errcode='P0002', detail='document_not_found'; end if;
  if doc.created_by is distinct from p_actor then raise exception 'not owner' using errcode='42501', detail='not_owner'; end if;
  if doc.status in ('in_approval','submitted','approved')
    or exists(select 1 from public.approval_requests where document_id=p_document and status in ('pending','approved')) then
    raise exception 'workflow locked' using errcode='23001', detail='workflow_locked';
  end if;
  -- Linked leave approvals have their own transactional workflow.
  if exists(select 1 from public.leave_requests where document_id=p_document)
    or doc.title ~ '휴가원' then raise exception 'leave linkage required' using errcode='23001', detail='leave_linkage_required'; end if;
  steps:=jsonb_array_length(p_line);
  if steps<2 or exists(
    select 1 from jsonb_to_recordset(p_line) as s(step_order integer,approver_id uuid)
    left join public.users u on u.id=s.approver_id
    where s.step_order is null or s.step_order<1 or s.step_order>steps or u.is_active is distinct from true
      or (s.step_order=1 and s.approver_id is distinct from p_actor)
      or (s.step_order>1 and s.approver_id=p_actor)
  ) or (select count(distinct (s->>'step_order')::integer) from jsonb_array_elements(p_line) s)<>steps then
    raise exception 'invalid approval line' using errcode='22023', detail='invalid_approval_line';
  end if;
  insert into public.approval_requests(document_id,requester_id,status,current_step)
    values(p_document,p_actor,'pending',2) returning id into request_id;
  insert into public.approval_steps(request_id,step_order,approver_id,rank_title,status,signature_path,decided_at)
    select request_id,s.step_order,s.approver_id,s.rank_title,
      case when s.step_order=1 then 'approved' else 'waiting' end,
      case when s.step_order=1 then p_signature else null end,
      case when s.step_order=1 then now() else null end
    from jsonb_to_recordset(p_line) as s(step_order integer,approver_id uuid,rank_title text);
  update public.documents set status='in_approval' where id=p_document;
  return request_id;
end $$;
revoke all on function public.submit_document_approval(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_document_approval(uuid,uuid,jsonb,text) to service_role;

-- ===== 071_active_user_rls.sql =====
set local lock_timeout = '3s';
-- Refuse drifted pre-existing objects; preserve their definitions for operator review.
do $preflight$
declare expected record; existing record;
begin
  for expected in select * from (values
    ('public.current_user_is_active()','boolean','s','818b79591baab2158c244f05dc4ac98e')
  ) as x(signature, return_type, volatility, body_hash) loop
    select p.* into existing from pg_proc p where p.oid=to_regprocedure(expected.signature);
    if found then
      if existing.proowner <> (select oid from pg_roles where rolname=current_user)
        or not existing.prosecdef or existing.provolatile::text <> expected.volatility
        or format_type(existing.prorettype,null) <> expected.return_type
        or existing.proconfig is distinct from array['search_path=public']
        or md5(regexp_replace(existing.prosrc, '\s+', '', 'g')) <> expected.body_hash
        or exists(select 1 from aclexplode(coalesce(existing.proacl,acldefault('f',existing.proowner))) a
          where a.grantee <> existing.proowner and a.grantee not in (
            select oid from pg_roles where rolname in ('service_role', 'authenticated')
          ))
      then raise exception 'pre-existing function contract mismatch: %', expected.signature; end if;
    end if;
  end loop;
end $preflight$;
create or replace function public.current_user_is_active() returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select u.is_active from public.users u where u.id = auth.uid()), false) is true $$;
revoke all on function public.current_user_is_active() from public, anon;
grant execute on function public.current_user_is_active() to authenticated, service_role;
-- The function owner must bypass users RLS. Abort instead of installing a recursive policy.
do $$
declare t record; policy record;
begin
  if not exists (
    select 1 from pg_proc p join pg_roles r on r.oid = p.proowner
    join pg_class c on c.oid = 'public.users'::regclass
    where p.oid = 'public.current_user_is_active()'::regprocedure
      and (r.rolsuper or r.rolbypassrls or (c.relowner = r.oid and not c.relforcerowsecurity))
  ) then raise exception 'current_user_is_active owner must bypass users RLS'; end if;
  for t in select tablename from pg_tables where schemaname = 'public' and rowsecurity and tablename <> 'api_rate_limits' loop
    select * into policy from pg_policy where polrelid = format('public.%I', t.tablename)::regclass and polname = 'active_user_required';
    if found then
      if policy.polpermissive or policy.polcmd <> '*' or policy.polroles <> array[(select oid from pg_roles where rolname='authenticated')]::oid[] then
        raise exception 'incompatible active_user_required policy on %', t.tablename;
      end if;
      execute format('alter policy active_user_required on public.%I using ((select public.current_user_is_active())) with check ((select public.current_user_is_active()))', t.tablename);
    else
      execute format('create policy active_user_required on public.%I as restrictive for all to authenticated using ((select public.current_user_is_active())) with check ((select public.current_user_is_active()))', t.tablename);
    end if;
  end loop;
end $$;
-- Missing-policy audit (must return zero rows):
-- select tablename from pg_tables t where schemaname='public' and rowsecurity
-- and tablename <> 'api_rate_limits' and not exists (select 1 from pg_policies p
-- where p.schemaname=t.schemaname and p.tablename=t.tablename and policyname='active_user_required');


-- ===== 072_ai_rate_limits.sql =====
-- Refuse drifted pre-existing objects; preserve their definitions for operator review.
do $preflight$
declare expected record; existing record;
begin
  for expected in select * from (values
    ('public.consume_rate_limit(uuid,text,integer,integer)','record','v','7d0d64834301af3ee934cec21b16b5af'),
    ('public.purge_rate_limits()','integer','v','aa2ea864cd48c697bcf0618ba5235d8b')
  ) as x(signature, return_type, volatility, body_hash) loop
    select p.* into existing from pg_proc p where p.oid=to_regprocedure(expected.signature);
    if found then
      if existing.proowner <> (select oid from pg_roles where rolname=current_user)
        or not existing.prosecdef or existing.provolatile::text <> expected.volatility
        or format_type(existing.prorettype,null) <> expected.return_type
        or existing.proconfig is distinct from array['search_path=public']
        or md5(regexp_replace(existing.prosrc, '\s+', '', 'g')) <> expected.body_hash
        or exists(select 1 from aclexplode(coalesce(existing.proacl,acldefault('f',existing.proowner))) a
          where a.grantee <> existing.proowner and a.grantee not in (
            select oid from pg_roles where rolname in ('service_role')
          ))
      then raise exception 'pre-existing function contract mismatch: %', expected.signature; end if;
    end if;
  end loop;
end $preflight$;
do $table_preflight$
declare relation regclass := to_regclass('public.api_rate_limits'); columns text[];
begin
  if relation is not null then
    select array_agg(a.attname || ':' || format_type(a.atttypid,a.atttypmod) || ':' || a.attnotnull::text order by a.attnum)
      into columns from pg_attribute a where a.attrelid=relation and a.attnum>0 and not a.attisdropped;
    if columns is distinct from array[
      'user_id:uuid:true','bucket:text:true','window_start:timestamp with time zone:true',
      'used:integer:true','reset_at:timestamp with time zone:true','updated_at:timestamp with time zone:true'
    ] or not exists(select 1 from pg_class where oid=relation and relrowsecurity and relowner=(select oid from pg_roles where rolname=current_user))
    or exists(select 1 from pg_policy where polrelid=relation)
    or exists(select 1 from pg_constraint where conrelid=relation and contype='f')
    or not exists(select 1 from pg_constraint where conrelid=relation and contype='p' and conkey=array[1,2]::smallint[])
    or not exists(select 1 from pg_constraint where conrelid=relation and contype='c' and convalidated and lower(regexp_replace(pg_get_constraintdef(oid), '[[:space:]()]', '', 'g'))='checkused>=0')
    or not exists(select 1 from pg_constraint where conrelid=relation and contype='c' and convalidated and lower(regexp_replace(pg_get_constraintdef(oid), '[[:space:]()]', '', 'g'))='checkchar_lengthbucket>=1andchar_lengthbucket<=64')
    or not exists(select 1 from pg_attrdef d where d.adrelid=relation and d.adnum=6
      and lower(regexp_replace(pg_get_expr(d.adbin,d.adrelid), '[[:space:]]', '', 'g'))='now()')
    or exists(select 1 from pg_class c, lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.oid=relation and a.grantee<>c.relowner and a.grantee not in(select oid from pg_roles where rolname='service_role'))
    then raise exception 'pre-existing api_rate_limits table contract mismatch'; end if;
  end if;
end $table_preflight$;
do $index_preflight$
declare idx regclass := to_regclass('public.api_rate_limits_reset_at_idx');
begin
  if idx is not null and not exists(
    select 1 from pg_index i join pg_class c on c.oid=i.indexrelid join pg_am a on a.oid=c.relam
    where i.indexrelid=idx and i.indrelid=to_regclass('public.api_rate_limits')
      and i.indisvalid and i.indisready and not i.indisunique and i.indnatts=1
      and i.indkey::text='5' and i.indoption::text='0' and i.indpred is null and i.indexprs is null and a.amname='btree'
  ) then raise exception 'pre-existing rate-limit cleanup index contract mismatch'; end if;
end $index_preflight$;
create table if not exists public.api_rate_limits (
  user_id uuid not null,
  bucket text not null check (char_length(bucket) between 1 and 64),
  window_start timestamptz not null,
  used integer not null check (used >= 0),
  reset_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key(user_id, bucket)
);
create index if not exists api_rate_limits_reset_at_idx on public.api_rate_limits(reset_at);
alter table public.api_rate_limits enable row level security;
revoke all on public.api_rate_limits from public, anon, authenticated;
grant all on public.api_rate_limits to service_role;
create or replace function public.consume_rate_limit(p_user uuid, p_bucket text, p_limit integer, p_window_seconds integer)
returns table(allowed boolean, remaining integer, reset timestamptz)
language plpgsql security definer set search_path = public
as $$
declare
  start_at timestamptz;
  end_at timestamptz;
  consumed integer;
  actual_reset timestamptz;
begin
  if p_user is null or p_bucket is null or char_length(btrim(p_bucket)) not between 1 and 64
    or char_length(p_bucket) > 64 or p_limit is null or p_limit <= 0
    or p_window_seconds is null or p_window_seconds <= 0 or p_window_seconds > 86400 then
    raise exception 'invalid rate limit arguments' using errcode='22023';
  end if;
  start_at := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  end_at := start_at + make_interval(secs => p_window_seconds);
  insert into public.api_rate_limits as r(user_id,bucket,window_start,used,reset_at)
    values(p_user,p_bucket,start_at,1,end_at)
  on conflict(user_id,bucket) do update set
    used = case when r.window_start < start_at then 1 else r.used + 1 end,
    window_start = greatest(r.window_start, start_at),
    reset_at = case when r.window_start < start_at then end_at else r.reset_at end, updated_at = now()
    where r.window_start < start_at or r.used < p_limit
  returning used, reset_at into consumed, actual_reset;
  -- An older transaction's now() must never move a newer window backwards.
  if consumed is null then
    select r.reset_at into actual_reset from public.api_rate_limits r where r.user_id=p_user and r.bucket=p_bucket;
  end if;
  return query select consumed is not null, greatest(0, p_limit - coalesce(consumed,p_limit)), actual_reset;
end $$;
create or replace function public.purge_rate_limits() returns integer
language plpgsql security definer set search_path = public
as $$
declare affected integer;
begin
  delete from public.api_rate_limits where ctid in (
    select ctid from public.api_rate_limits where reset_at < now() - interval '7 days'
    order by reset_at limit 1000 for update skip locked
  );
  get diagnostics affected = row_count;
  return affected;
end $$;
revoke all on function public.consume_rate_limit(uuid,text,integer,integer) from public,anon,authenticated;
revoke all on function public.purge_rate_limits() from public,anon,authenticated;
grant execute on function public.consume_rate_limit(uuid,text,integer,integer) to service_role;
grant execute on function public.purge_rate_limits() to service_role;


-- ===== 073_atomic_chunk_replacement.sql =====
-- Providers complete before these calls. DELETE + INSERT roll back together, and
-- parent row locks serialize concurrent replacements (including empty results).
create function public.replace_file_chunks(p_file uuid, p_chunks jsonb)
returns void language plpgsql security definer set search_path=public
as $$
begin
  set local lock_timeout='5s';
  if p_file is null or jsonb_typeof(p_chunks) is distinct from 'array' then
    raise invalid_parameter_value;
  end if;
  perform id from public.files where id=p_file for update;
  if not found then raise no_data_found; end if;
  delete from public.file_chunks where file_id=p_file;
  insert into public.file_chunks(file_id,content,chunk_index,embedding,token_count)
    select p_file,c.content,c.chunk_index,c.embedding::vector,c.token_count
    from jsonb_to_recordset(p_chunks) as c(content text,chunk_index integer,embedding text,token_count integer);
end $$;
revoke all on function public.replace_file_chunks(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.replace_file_chunks(uuid,jsonb) to service_role;

-- Invoker rights preserve local-file ownership RLS and the active-user policy.
create function public.replace_local_file_chunks(p_metadata jsonb, p_chunks jsonb)
returns uuid language plpgsql security invoker set search_path=public
as $$
declare index_id uuid;
begin
  set local lock_timeout='5s';
  if auth.uid() is null then raise insufficient_privilege; end if;
  if jsonb_typeof(p_metadata) is distinct from 'object'
    or jsonb_typeof(p_chunks) is distinct from 'array' then raise invalid_parameter_value; end if;
  insert into public.local_file_index(user_id,file_name,file_path,file_type,file_hash,file_size,last_modified,last_synced_at,chunk_count)
  values(auth.uid(),p_metadata->>'file_name',p_metadata->>'file_path',p_metadata->>'file_type',
    p_metadata->>'file_hash',(p_metadata->>'file_size')::bigint,(p_metadata->>'last_modified')::bigint,
    now(),jsonb_array_length(p_chunks))
  on conflict(user_id,file_path) do update set file_name=excluded.file_name,file_type=excluded.file_type,
    file_hash=excluded.file_hash,file_size=excluded.file_size,last_modified=excluded.last_modified,
    last_synced_at=excluded.last_synced_at,chunk_count=excluded.chunk_count returning id into index_id;
  delete from public.local_file_chunks where local_file_id=index_id;
  insert into public.local_file_chunks(local_file_id,chunk_index,content,embedding)
    select index_id,c.chunk_index,c.content,c.embedding::vector
    from jsonb_to_recordset(p_chunks) as c(chunk_index integer,content text,embedding text);
  return index_id;
end $$;
revoke all on function public.replace_local_file_chunks(jsonb,jsonb) from public,anon;
grant execute on function public.replace_local_file_chunks(jsonb,jsonb) to authenticated;

-- ===== 074_users_column_privileges.sql =====
-- 074: users 개인정보·잠금 해시 칼럼을 일반 사용자 권한에서 조회할 수 없게 한다(칼럼 단위 권한).
--
-- 배경(2026-11-30 운영 실측): 일반 직원 토큰으로 /rest/v1/users?select=phone,address,resident_no 를 부르면
-- 전 직원 7행이 나오고 전화·주소·주민번호(마스킹 저장분)가 읽혔다. users 조회 RLS 가 행만 거르고 칼럼은 거르지 않기 때문.
-- 같은 테이블의 account_lock_hash·memo_lock_hash(계정관리·메모 잠금 비밀번호 해시)도 같은 경로로 읽혀
-- 오프라인 대입 공격이 가능했다. 앱 서버는 이 칼럼들을 service role 로만 읽도록 함께 바꿨다(lib/users/user-columns.ts).
--
-- 방식: authenticated·anon 의 테이블 전체 SELECT 를 회수하고, 허용 칼럼만 칼럼 단위로 다시 준다.
--   - 새 칼럼은 기본적으로 조회 불가(허용 목록에 넣어야 열림) → 민감 칼럼이 실수로 열리지 않는다.
--   - INSERT·UPDATE·DELETE 권한과 RLS 정책은 건드리지 않는다.
--   - service_role(서버)은 영향 없음.
-- DROP 없음(SQL Editor 파괴적 작업 확인창 회피). 운영 칼럼 목록이 예상과 다르면 적용 전에 멈춘다.
--
-- 되돌리기(롤백 SQL):
--   begin; grant select on public.users to authenticated; commit;
--   (anon 은 원래 RLS 로 0행이었으므로 되돌릴 때도 부여하지 않는다)

set local lock_timeout = '3s';

do $preflight$
declare
  actual text[];
  expected text[] := array[
    'account_lock_hash','address','avatar_url','created_at','department_id','email','hire_date','id',
    'is_active','manager_user_id','memo_lock_hash','name','phone','position','rank_level','rank_title',
    'resident_no','role','sidebar_menus','signature_path'
  ];
begin
  select array_agg(column_name::text order by column_name::text) into actual
  from information_schema.columns where table_schema = 'public' and table_name = 'users';
  if actual is distinct from (select array_agg(c order by c) from unnest(expected) c) then
    raise exception 'users 칼럼 구성이 예상과 다릅니다 — 허용 목록을 다시 검토하세요. 실제: %', actual;
  end if;
end $preflight$;

revoke select on public.users from anon, authenticated;

-- 허용 칼럼(앱 화면·RLS 정책·트리거가 사용자 세션으로 읽는 칼럼). 개인정보·잠금 해시는 제외:
--   제외 = phone, address, resident_no, hire_date, account_lock_hash, memo_lock_hash
grant select (
  id, email, name, department_id, role, avatar_url, position, is_active, created_at,
  signature_path, sidebar_menus, manager_user_id, rank_level, rank_title
) on public.users to authenticated;


-- 적용 후 확인 SQL(SQL Editor, 결과만 보고 끝):
--   select c as column_name, has_column_privilege('authenticated', 'public.users', c, 'SELECT') as can_read
--     from unnest(array['phone','address','resident_no','hire_date','account_lock_hash','memo_lock_hash','id','name','role']) c;
--   → 개인정보·해시 6개 false, id·name·role true (grantor 와 무관한 판정)
--
-- 운영 실측(배포 후): 일반 직원 토큰으로 /rest/v1/users?select=phone → 403(permission denied for column),
--   /rest/v1/users?select=id,name → 200

-- ===== 075_bulk_transfer_ledger_restrict.sql =====
-- 075: 대량이체 공용 장부의 작성자 FK 를 ON DELETE CASCADE → RESTRICT.
--
-- 배경: 068 이후 대량이체 5개 테이블은 관리자·대표 공용 장부인데, 행 주인(created_by)이 admin@clio.kr 이고
-- users FK 가 ON DELETE CASCADE(034·041·043·044)라 그 계정을 지우면 장부 전체가 함께 사라진다.
-- SET NULL 은 불가 — fixed_expense_settings 는 created_by 가 기본키라 비울 수 없다.
-- 앱(사용자 영구 삭제 API)은 삭제 전 확인(countUserRetainedRecords)으로 409 를 먼저 주고, 이 마이그레이션은
-- 동시 요청·대시보드 직접 삭제까지 막는 최종 방어선이다.
--
-- 제약 이름은 운영에서 동적으로 찾는다(테이블마다 created_by → public.users(id) FK 가 정확히 1개여야 함).
-- ⚠️ 본문에 ALTER TABLE … DROP CONSTRAINT 가 있어 SQL Editor 가 '파괴적 작업' 확인창을 띄운다 — 확인 후 실행.
--   (제약을 같은 트랜잭션에서 곧바로 다시 만들므로 데이터는 바뀌지 않는다)
--
-- 되돌리기(롤백 SQL): 아래 본문에서 'on delete restrict' 를 'on delete cascade' 로 바꿔 같은 방식으로 실행.


do $restrict$
declare
  t text;
  fk record;
  fk_count integer;
begin
  foreach t in array array['transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses'] loop
    select count(*) into fk_count
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.contype = 'f' and c.conrelid = format('public.%I', t)::regclass
       and c.confrelid = 'public.users'::regclass and a.attname = 'created_by';
    if fk_count <> 1 then
      raise exception '%: created_by → users FK 가 % 개 — 예상(1개)과 달라 중단', t, fk_count;
    end if;

    select c.conname, c.confdeltype into fk
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.contype = 'f' and c.conrelid = format('public.%I', t)::regclass
       and c.confrelid = 'public.users'::regclass and a.attname = 'created_by';

    if fk.confdeltype = 'r' then
      raise notice '%: 이미 RESTRICT — 건너뜀', t;
      continue;
    end if;

    execute format('alter table public.%I drop constraint %I', t, fk.conname);
    execute format('alter table public.%I add constraint %I foreign key (created_by) references public.users(id) on delete restrict', t, fk.conname);
  end loop;
end $restrict$;


-- 적용 후 확인 SQL → 5행 모두 confdeltype = 'r'
--   select c.conrelid::regclass as table_name, c.conname, c.confdeltype
--     from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
--    where c.contype = 'f' and c.confrelid = 'public.users'::regclass and a.attname = 'created_by'
--      and c.conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses');

-- ===== 단정 확인 =====
do $verify$
declare n integer;
begin
  -- 1) 서버 전용 함수 4개는 일반 사용자 실행 불가, 로컬 동기화 청크 교체(073 replace_local_file_chunks)는 사용자 세션 실행 허용(설계)
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname in ('delete_document_chain','submit_document_approval','consume_rate_limit','replace_file_chunks')
     and not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute');
  if n <> 4 then raise exception '확인1 실패: 서버 전용 함수 권한 %/4', n; end if;
  if to_regprocedure('public.replace_local_file_chunks(jsonb,jsonb)') is null then raise exception '확인1 실패: replace_local_file_chunks 없음'; end if;
  -- 2) RLS 테이블 중 활성 사용자 정책 누락 0개(api_rate_limits 제외)
  select count(*) into n from pg_tables t
   where t.schemaname = 'public' and t.rowsecurity and t.tablename <> 'api_rate_limits'
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename
                      and p.policyname = 'active_user_required' and p.permissive = 'RESTRICTIVE');
  if n <> 0 then raise exception '확인2 실패: 활성 사용자 정책 누락 테이블 %개', n; end if;
  -- 3) users 개인정보·잠금 해시는 일반 사용자 조회 불가, 기본 칼럼은 가능(grantor 와 무관한 판정)
  select count(*) into n from unnest(array['phone','address','resident_no','hire_date','account_lock_hash','memo_lock_hash']) c
   where has_column_privilege('authenticated', 'public.users', c, 'SELECT');
  if n <> 0 then raise exception '확인3 실패: 막혀야 할 칼럼 %개가 열려 있음', n; end if;
  if not has_column_privilege('authenticated', 'public.users', 'name', 'SELECT') then raise exception '확인3 실패: name 조회 불가'; end if;
  -- 4) 대량이체 장부 FK 5개 모두 RESTRICT
  select count(*) into n from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
   where c.contype = 'f' and c.confrelid = 'public.users'::regclass and a.attname = 'created_by' and c.confdeltype = 'r'
     and c.conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses');
  if n <> 5 then raise exception '확인4 실패: RESTRICT FK %/5', n; end if;
  -- 5) 요청 한도 함수 실제 동작(카운터 행은 rollback 으로 사라짐)
  perform public.consume_rate_limit('00000000-0000-0000-0000-000000000001'::uuid, 'rehearsal', 2, 60);
  raise notice '리허설 확인 5개 모두 통과';
end $verify$;

rollback;
