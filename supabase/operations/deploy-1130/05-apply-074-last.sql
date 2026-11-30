-- 05 적용(앱 배포·로그인 확인 뒤, 마지막) — 074 users 개인정보 칼럼 권한. 먼저 넣으면 옛 앱 로그인이 깨진다
-- 되돌리기: begin; grant select on public.users to authenticated; commit;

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

begin;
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

commit;

-- 적용 후 확인 SQL(SQL Editor, 결과만 보고 끝):
--   select c as column_name, has_column_privilege('authenticated', 'public.users', c, 'SELECT') as can_read
--     from unnest(array['phone','address','resident_no','hire_date','account_lock_hash','memo_lock_hash','id','name','role']) c;
--   → 개인정보·해시 6개 false, id·name·role true (grantor 와 무관한 판정)
--
-- 운영 실측(배포 후): 일반 직원 토큰으로 /rest/v1/users?select=phone → 403(permission denied for column),
--   /rest/v1/users?select=id,name → 200
