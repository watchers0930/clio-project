-- 01 사전 점검(읽기 전용) — SQL Editor 에 통째로 붙여 실행. 결과 표 한 개(check, value, expect)를 크로미에게 전달.
-- 아무것도 바꾸지 않는다.
select 'pg_version' as check, current_setting('server_version') as value, '15 이상' as expect
union all select '070 함수 이미 있음(delete_document_chain)', coalesce(to_regprocedure('public.delete_document_chain(uuid,uuid,boolean)')::text,'없음'), '없음'
union all select '070 함수 이미 있음(submit_document_approval)', coalesce(to_regprocedure('public.submit_document_approval(uuid,uuid,jsonb,text)')::text,'없음'), '없음'
union all select '072 테이블 이미 있음(api_rate_limits)', coalesce(to_regclass('public.api_rate_limits')::text,'없음'), '없음'
union all select '073 함수 이미 있음(replace_file_chunks)', coalesce(to_regprocedure('public.replace_file_chunks(uuid,jsonb)')::text,'없음'), '없음'
union all select '076 대상 함수 해시: ' || p.oid::regprocedure::text, md5(regexp_replace(p.prosrc, '\s+', '', 'g')),
    case when p.proname = 'leave_write' then '72900265890a7942d5320b07f6150995 또는 4dc28a1d7a72dae01b638f28bd163d80'
         else '24f6bb13ebffad095b66ed19b93b9089 또는 0bd87f4a0e5297150e9564bbfc52d7bd' end
  from pg_proc p where p.oid in (
    to_regprocedure('public.leave_write(uuid,uuid,jsonb)')::oid,
    to_regprocedure('public.leave_approval_sync()')::oid)
union all select 'users 칼럼', string_agg(column_name::text, ',' order by column_name), '20개(074 preflight 와 같아야 함)'
  from information_schema.columns where table_schema='public' and table_name='users'
union all select 'users 칼럼 수', count(*)::text, '20' from information_schema.columns where table_schema='public' and table_name='users'
union all select 'documents FK(parent/origin)', string_agg(conname || '=' || pg_get_constraintdef(oid) || ' valid=' || convalidated || ' defer=' || condeferrable, ' | '), '즉시·검증됨(070 preflight 조건)'
  from pg_constraint where contype='f' and conrelid='public.documents'::regclass and confrelid='public.documents'::regclass
union all select '중첩 버전(버전의 버전) 수', count(*)::text, '0'
  from public.documents d join public.documents p on p.id = d.parent_id where p.parent_id is not null
union all select '결재 조회 정책(040 무한 재귀 여부 확인용)', string_agg(tablename || '.' || policyname || ': ' || coalesce(qual,''), ' || '), '서로를 참조하면 크로미에게 알림'
  from pg_policies where schemaname='public' and tablename in ('approval_requests','approval_steps') and cmd in ('SELECT','ALL')
union all select '대량이체 장부 FK 삭제 동작', string_agg(conrelid::regclass::text || '=' || confdeltype::text, ', '), '현재 c(cascade) → 075 후 r'
  from pg_constraint c where contype='f' and confrelid='public.users'::regclass
   and conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses');
