begin;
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
commit;

