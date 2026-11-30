begin;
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
commit;

