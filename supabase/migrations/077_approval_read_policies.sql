-- 077: 결재 조회 정책(040) 바로잡기 — 이름 해석 오류와 상호 참조 재귀 제거.
--
-- 배경(2026-11-30 운영 확인):
--   040 원문 approval_requests_read 의 `EXISTS (SELECT 1 FROM approval_steps s WHERE s.request_id = id ...)` 에서
--   이름 없는 `id` 가 바깥 approval_requests.id 가 아니라 하위 쿼리 테이블 approval_steps 의 id 로 해석돼,
--   운영 정책이 `s.request_id = s.id`(항상 거짓)로 저장돼 있다 → 결재자가 세션으로 결재 건을 볼 수 없다.
--   또 approval_requests_read 는 approval_steps 를, approval_steps_read 는 approval_requests 를 조회해
--   사용자 세션으로 조회하면 정책이 서로를 부르며 무한 재귀(42P17) 위험이 있다.
--   지금 앱은 결재 테이블을 모두 서버 권한(service role)으로 읽어 영향이 없지만, 세션 조회가 생기는 순간 깨지는 자리다.
--
-- 방식: 상대 테이블 확인을 SECURITY DEFINER 도우미 함수로 옮겨(정책 평가 없이 조회) 재귀를 끊고, 칼럼을 모두 테이블명으로 명시.
--   정책은 ALTER POLICY 로 교체(DROP 없음 — SQL Editor 확인창 없음). 071 의 RESTRICTIVE(활성 사용자) 정책과 AND 로 함께 걸린다.
--
-- 되돌리기(롤백 SQL): 040 의 두 정책 USING 식으로 ALTER POLICY 를 다시 실행하고
--   drop function public.approval_is_approver(uuid), public.approval_is_requester(uuid);
--   ⚠️ 이는 깨진 원래 상태(s.request_id = s.id · 상호 참조 재귀 위험)로 돌아가는 것이다 — 077 자체가 문제일 때만.

begin;
set local lock_timeout = '3s';

-- 결재 건의 결재자인가(approval_steps 를 정책 없이 조회)
create or replace function public.approval_is_approver(p_request uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from public.approval_steps s where s.request_id = p_request and s.approver_id = auth.uid()
) $$;

-- 결재 건의 요청자인가(approval_requests 를 정책 없이 조회)
create or replace function public.approval_is_requester(p_request uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from public.approval_requests r where r.id = p_request and r.requester_id = auth.uid()
) $$;

revoke all on function public.approval_is_approver(uuid) from public, anon;
revoke all on function public.approval_is_requester(uuid) from public, anon;
grant execute on function public.approval_is_approver(uuid) to authenticated, service_role;
grant execute on function public.approval_is_requester(uuid) to authenticated, service_role;

-- 도우미 함수 소유자가 상대 테이블 RLS 를 우회하지 못하면 정책이 오류 없이 결과만 틀린다(결재자 0건 등) → 적용 중단.
-- 071 의 current_user_is_active 점검과 같은 기준.
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_roles r on r.oid = p.proowner
    join pg_class c on c.oid = 'public.approval_steps'::regclass
    where p.oid = 'public.approval_is_approver(uuid)'::regprocedure
      and (r.rolsuper or r.rolbypassrls or (c.relowner = r.oid and not c.relforcerowsecurity))
  ) then raise exception 'approval_is_approver owner must bypass approval_steps RLS'; end if;
  if not exists (
    select 1 from pg_proc p join pg_roles r on r.oid = p.proowner
    join pg_class c on c.oid = 'public.approval_requests'::regclass
    where p.oid = 'public.approval_is_requester(uuid)'::regprocedure
      and (r.rolsuper or r.rolbypassrls or (c.relowner = r.oid and not c.relforcerowsecurity))
  ) then raise exception 'approval_is_requester owner must bypass approval_requests RLS'; end if;
end $$;

alter policy "approval_requests_read" on public.approval_requests
  using (
    approval_requests.requester_id = auth.uid()
    or public.approval_is_approver(approval_requests.id)
    or exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
  );

alter policy "approval_steps_read" on public.approval_steps
  using (
    approval_steps.approver_id = auth.uid()
    or public.approval_is_requester(approval_steps.request_id)
    or exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
  );

commit;

-- 적용 후 확인 SQL(결과만 보고 끝):
--   select tablename, policyname, qual from pg_policies
--    where schemaname = 'public' and tablename in ('approval_requests','approval_steps') and policyname like '%_read';
--   → approval_requests_read 에 approval_is_approver(approval_requests.id), approval_steps_read 에 approval_is_requester(...) 가 보여야 함
