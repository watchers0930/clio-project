-- 080: 관리자 비밀번호 재설정 때 대상 사용자의 로그인 세션을 모두 끝내는 서버 전용 함수
--
-- 배경(2026-12-03 확인):
--   관리자 재설정(PUT /api/users → auth.admin.updateUserById)은 Supabase Auth(v2.199.0 adminUserUpdate)에서 세션을 지우지 않는다.
--   Auth 관리자 API 에는 '사용자 id 로 로그아웃' 경로가 없다(admin.signOut 은 그 사용자의 JWT 가 필요).
--   → 비밀번호가 새어 관리자가 재설정해도, 공격자의 브라우저 세션·OAuth MCP 연결이 갱신 토큰으로 계속 살아 있었다.
--   세션 행을 지우면: refresh_tokens 는 FK on delete cascade 로 함께 지워져 갱신 불가,
--   남은 접근 토큰은 Auth 서버가 session_id 조회에서 거부(getUser → 403 session_not_found) — 앱 API 는 즉시 차단.
--   OAuth 접근 토큰은 앱이 서명·만료만 보므로 남은 수명(최대 1시간) 뒤 끊긴다.
--
-- 권한: service role(서버)만 실행. 사용자 세션(anon·authenticated)은 실행 불가.
-- DROP 없음 — SQL Editor 확인창 없음.
--
-- 되돌리기: drop function if exists public.revoke_user_sessions(uuid);
--   (앱은 함수가 없으면 세션 종료만 실패하고 로그를 남긴다 — 재설정 자체는 유지)

begin;
set local lock_timeout = '3s';

-- 사전 점검: 이 함수를 만드는 역할(= SECURITY DEFINER 실행 주체)이 auth.sessions 를 지울 수 있어야 한다.
-- 권한이 없으면 아무것도 만들지 않고 멈춘다(함수는 만들어지는데 실행 때마다 실패하는 상태를 막음).
do $preflight$
begin
  if to_regclass('auth.sessions') is null then
    raise exception '080 중단: auth.sessions 테이블이 없습니다';
  end if;
  if not has_table_privilege(current_user, 'auth.sessions', 'DELETE') then
    raise exception '080 중단: 현재 역할(%)에 auth.sessions DELETE 권한이 없습니다', current_user;
  end if;
end $preflight$;

create or replace function public.revoke_user_sessions(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare removed integer;
begin
  if p_user is null then
    raise exception 'invalid user' using errcode = '22023';
  end if;
  delete from auth.sessions where user_id = p_user;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

comment on function public.revoke_user_sessions(uuid) is
  '관리자 비밀번호 재설정 시 대상 사용자의 모든 로그인 세션 삭제(갱신 토큰 연쇄 삭제). service role 전용 — 080';

commit;

-- 적용 후 확인 SQL(전부 기대값이어야 함):
--   select has_function_privilege('anon', 'public.revoke_user_sessions(uuid)', 'EXECUTE');          -- false
--   select has_function_privilege('authenticated', 'public.revoke_user_sessions(uuid)', 'EXECUTE'); -- false
--   select has_function_privilege('service_role', 'public.revoke_user_sessions(uuid)', 'EXECUTE');  -- true
--   select p.prosecdef, pg_get_userbyid(p.proowner) from pg_proc p where p.oid = 'public.revoke_user_sessions(uuid)'::regprocedure; -- true, postgres
