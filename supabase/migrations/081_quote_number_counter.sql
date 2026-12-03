-- 081: 견적번호 자동채번 — 연도별 카운터 + 원자적 증가 함수(서버 전용)
--
-- 배경(2026-12-03 대장 결정):
--   견적서 '견적번호' 칸을 비워 두면 문서 생성 때 서버가 Q-연도-001 형식으로 붙인다(해마다 001부터).
--   '올해 견적서 수 + 1' 은 동시 생성·삭제 때 번호가 겹치므로, 연도별 행 하나를 insert … on conflict update 로
--   한 문장 안에서 올려 받는다(동시 호출도 행 잠금으로 순서대로 서로 다른 번호).
--
-- 권한: 테이블은 RLS 켜고 정책 없음 + 일반 역할 권한 회수(직접 읽기·쓰기 불가), 함수는 service role(서버)만.
-- DROP 없음 — SQL Editor 확인창 없음.
--
-- 되돌리기:
--   drop function if exists public.next_quote_number(integer);
--   drop table if exists public.quote_number_counters;
--   (앱은 함수가 없으면 번호 칸을 비운 채 생성한다 — 생성 자체는 막지 않음)

begin;
set local lock_timeout = '3s';

create table if not exists public.quote_number_counters (
  year integer primary key check (year between 2000 and 2999),
  last_no integer not null default 0 check (last_no >= 0),
  updated_at timestamptz not null default now()
);

alter table public.quote_number_counters enable row level security;
revoke all on table public.quote_number_counters from public, anon, authenticated;

create or replace function public.next_quote_number(p_year integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare next_no integer;
begin
  if p_year is null or p_year < 2000 or p_year > 2999 then
    raise exception 'invalid year' using errcode = '22023';
  end if;
  insert into public.quote_number_counters as c (year, last_no)
  values (p_year, 1)
  on conflict (year) do update set last_no = c.last_no + 1, updated_at = now()
  returning c.last_no into next_no;
  return next_no;
end;
$$;

revoke all on function public.next_quote_number(integer) from public, anon, authenticated;
grant execute on function public.next_quote_number(integer) to service_role;

comment on function public.next_quote_number(integer) is
  '견적번호 연도별 다음 순번(원자적 증가). service role 전용 — 081';

commit;

-- 적용 후 확인 SQL(전부 기대값이어야 함):
--   select has_function_privilege('anon', 'public.next_quote_number(integer)', 'EXECUTE');           -- false
--   select has_function_privilege('authenticated', 'public.next_quote_number(integer)', 'EXECUTE');  -- false
--   select has_function_privilege('service_role', 'public.next_quote_number(integer)', 'EXECUTE');   -- true
--   select has_table_privilege('authenticated', 'public.quote_number_counters', 'SELECT');            -- false
--   select relrowsecurity from pg_class where oid = 'public.quote_number_counters'::regclass;         -- true
