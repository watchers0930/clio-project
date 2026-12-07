-- 085: 자동기록(클리오 커넥터) — 이번 주 주간업무의 '차주 할 일'(next_week_plan) 쓰기
--
-- 배경(2026-12-07 기능 피드백 2 · 대장 승인): 커넥터는 금주 업무 행만 쓸 수 있었다.
-- 079 autolog_apply_rows 와 같은 안전장치: 같은 주 잠금, 사용자 활성·자동기록 사용, 소유자, 이 주의 반영 대상 문서,
--   결재 승인·진행 중·새 버전이면 쓰지 않음, '읽을 때 본 값'과 같을 때만(동시 수정 덮어쓰기 방지).
-- next_week_plan 키만 바꾼다(input_values || …) — 금주 업무 등 다른 입력값은 그대로.
-- 본문(content)은 SET 하지 않는다: 059 트리거가 본문 주석으로 input_values 를 되돌린다(079 설계 R25).
-- edit_version 은 올리지 않는다(082 설계: 자동기록은 번호를 안 올림 — 올리면 열어 둔 편집창의 저장이 매번 막힌다).
--   대신 화면 저장(PATCH)이 '화면이 안 바꾼 차주 할 일은 DB 값 유지'(keepUnchangedWeekFields, WEEK_AUTO_FIELDS)로 지킨다.
-- 권한: service role(서버)만. DROP 없음.
--
-- 되돌리기: drop function if exists public.autolog_set_next_week_plan(uuid,uuid,date,text,text);

begin;
set local lock_timeout = '3s';

create or replace function public.autolog_set_next_week_plan(
  p_document uuid, p_user uuid, p_week_start date, p_expected text, p_plan text
) returns text language plpgsql security definer set search_path = public as $$
declare d public.documents; root uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start,0));
  if not exists(select 1 from users where id=p_user and is_active) then return 'forbidden'; end if;
  if exists(select 1 from autolog_settings where user_id=p_user and not enabled) then return 'forbidden'; end if;
  select * into d from documents where id=p_document for update;
  if not found then return 'missing'; end if;
  if d.created_by is distinct from p_user then return 'forbidden'; end if;
  if not exists(select 1 from autolog_weeks where user_id=p_user and week_start=p_week_start and document_id=p_document) then return 'conflict'; end if;
  if d.status='approved' or exists(select 1 from approval_requests where document_id=p_document and status='approved') then return 'approved'; end if;
  if d.status in ('in_approval','submitted') or exists(select 1 from approval_requests where document_id=p_document and status='pending') then return 'locked'; end if;
  root := coalesce(d.parent_id,d.id);
  if exists(select 1 from documents n where (n.id=root or n.parent_id=root) and n.id<>d.id
    and (n.version_number>d.version_number or (n.version_number=d.version_number and n.created_at>d.created_at))) then return 'new_version'; end if;
  if coalesce(d.input_values->>'next_week_plan','') is distinct from coalesce(p_expected,'') then return 'conflict'; end if;
  if char_length(p_plan)>5000 then return 'too_long'; end if;
  if coalesce(d.input_values->>'next_week_plan','') = p_plan then return 'unchanged'; end if;
  update documents set input_values=coalesce(input_values,'{}')||jsonb_build_object('next_week_plan',p_plan)
    where id=p_document;
  -- 검색 임베딩 등 '이 주 문서가 바뀜' 표시(079 apply_rows 와 같게)
  update autolog_weeks set changed_at=clock_timestamp() where user_id=p_user and week_start=p_week_start;
  -- 사후 확인: 트리거 등으로 실제로 들어가지 않았으면 '반영됨'으로 거짓 보고하지 않고 되돌린다
  if (select input_values->>'next_week_plan' from documents where id=p_document) is distinct from p_plan then
    raise exception 'autolog_next_week_not_persisted';
  end if;
  return 'applied';
end;
$$;

revoke all on function public.autolog_set_next_week_plan(uuid,uuid,date,text,text) from public, anon, authenticated;
grant execute on function public.autolog_set_next_week_plan(uuid,uuid,date,text,text) to service_role;

comment on function public.autolog_set_next_week_plan(uuid,uuid,date,text,text) is
  '자동기록: 이번 주 주간업무 차주 할 일 쓰기(잠금·예상값 확인). service role 전용 — 085';

commit;

-- 적용 후 확인(전부 기대값이어야 함):
--   select has_function_privilege('anon', 'public.autolog_set_next_week_plan(uuid,uuid,date,text,text)', 'EXECUTE');           -- false
--   select has_function_privilege('authenticated', 'public.autolog_set_next_week_plan(uuid,uuid,date,text,text)', 'EXECUTE');  -- false
--   select has_function_privilege('service_role', 'public.autolog_set_next_week_plan(uuid,uuid,date,text,text)', 'EXECUTE');   -- true
