begin;
-- Refuse drifted pre-existing objects; preserve their definitions for operator review.
do $preflight$
declare expected record; existing record;
begin
  for expected in select * from (values
    ('public.delete_document_chain(uuid,uuid,boolean)','record','v','31e8de36a9c16f44b048286e8df7108a'),
    ('public.submit_document_approval(uuid,uuid,jsonb,text)','uuid','v','27b36526e8d809439db900e864c58ef6')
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
commit;
