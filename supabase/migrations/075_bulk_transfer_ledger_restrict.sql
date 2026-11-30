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

begin;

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

commit;

-- 적용 후 확인 SQL → 5행 모두 confdeltype = 'r'
--   select c.conrelid::regclass as table_name, c.conname, c.confdeltype
--     from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
--    where c.contype = 'f' and c.confrelid = 'public.users'::regclass and a.attname = 'created_by'
--      and c.conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses');
