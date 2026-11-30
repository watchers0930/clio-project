-- 04 적용(앱 배포·로그인 확인 뒤) — 076 양식 판정 DB 규칙. ⚠️ drop trigger if exists 가 있어 확인창이 뜬다 → 확인 후 실행

-- =============================================================================
-- 076: 문서 양식 판정 단일화(DB 쪽) — 제목이 아니라 저장된 양식명으로 휴가원을 판정하고, 양식명을 서버 소유값으로 보호
--
-- 배경(설계서 docs/02-design/features/template-engine-1130.design.md §2.4):
--   상신(submit_document_approval)·휴가 연결(leave_write)·결재 생성 트리거(leave_approval_sync)가 제목 '휴가원'으로 판정해,
--   직접 작성 문서 제목에 '휴가원'이 있으면 막히고, 반대로 양식명(__template_name)은 사용자 세션이 REST 로 바꿀 수 있었다.
-- 조치:
--   1) public.document_inputs_of / public.document_builtin_template_name — 앱 resolve-document-template.ts 와 같은 판정(R1~R6)
--   2) 세 함수의 휴가원 판정식만 교체(나머지 본문·권한은 070·066 그대로)
--   3) trg_protect_template_name — 사용자 세션 UPDATE 가 양식명을 바꾸거나 지우거나 새로 넣으면 이전 값으로 되돌린다(거부하지 않음)
-- 판정 규칙을 바꿀 때는 src/lib/templates/resolve-document-template.ts·builtin-registry.ts 와 함께 바꾼다.
-- 일치 확인 사례표: src/lib/templates/__fixtures__/template-resolution-cases.json (sqlName 열)
--
-- 적용 전(운영): §6 SQL-4 로 세 함수 본문 해시가 아래 preflight 기대값과 같은지 먼저 확인한다. 다르면 실행하지 않는다.
-- 되돌리기: 070 의 submit_document_approval, 066 의 leave_write·leave_approval_sync 정의를 다시 실행하고
--           drop trigger if exists trg_protect_template_name on public.documents;
--           drop function if exists public.protect_document_template_name(), public.document_builtin_template_name(uuid,text,jsonb), public.document_inputs_of(jsonb,text);
-- =============================================================================

begin;

-- 드리프트 거부: 교체 대상 본문이 070·066(또는 이 파일 재실행) 그대로일 때만 진행한다. 해시 = md5(공백 제거 본문) — 070 preflight 와 같은 방식
-- security definer 여부도 본다 — 아래 create or replace 는 SD 를 070·066 대로 다시 정하므로, 운영에서 누가 바꿔 놨다면 조용히 되돌리지 않고 멈춘다
do $preflight$
declare expected record; existing record;
begin
  for expected in select * from (values
    ('public.submit_document_approval(uuid,uuid,jsonb,text)', array['be08fa9db819989c2fc2468db301e506','a768c06a97c6dd1f97a094c5ff244546'], true),
    ('public.leave_write(uuid,uuid,jsonb)', array['72900265890a7942d5320b07f6150995','4dc28a1d7a72dae01b638f28bd163d80'], false),
    ('public.leave_approval_sync()', array['24f6bb13ebffad095b66ed19b93b9089','0bd87f4a0e5297150e9564bbfc52d7bd'], false)
  ) as x(signature, body_hashes, security_definer) loop
    select p.* into existing from pg_proc p where p.oid=to_regprocedure(expected.signature);
    if not found then raise exception 'expected function missing: %', expected.signature; end if;
    if md5(regexp_replace(existing.prosrc, '\s+', '', 'g')) <> all(expected.body_hashes)
      or existing.prosecdef is distinct from expected.security_definer
      or existing.proconfig is distinct from array['search_path=public']
    then raise exception 'pre-existing function contract mismatch: %', expected.signature; end if;
  end loop;
end $preflight$;

-- 앱 readDocumentInputs 와 같은 입력값 읽기: 칸이 문자열 값만 가진 객체면 칸, 아니면 본문 첫 줄 주석(parse_document_inputs)
create or replace function public.document_inputs_of(p_input_values jsonb, p_content text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when jsonb_typeof(p_input_values) = 'object'
      and not exists (select 1 from jsonb_each(p_input_values) e where jsonb_typeof(e.value) <> 'string')
    then p_input_values
    else public.parse_document_inputs(p_content)
  end
$$;

-- 빌트인 양식 정식 이름 7종 중 하나 또는 null — resolve-document-template.ts R1~R6 과 같은 규칙.
-- p_template_id 가 있으면 null(DB 템플릿 판정은 호출부가 templates.name 으로 한다. 빌트인 id 는 FK 때문에 저장되지 않음)
create or replace function public.document_builtin_template_name(p_template_id uuid, p_title text, p_inputs jsonb)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  stored text;
  matches text[];
begin
  if p_template_id is not null then return null; end if;
  -- R2: 저장된 양식명이 있으면 정식 이름 정확 일치만(제목 폴백 금지)
  -- 앞뒤 ASCII 공백만 제거(TS asciiTrim 과 같음 — 유니코드 공백은 남겨 정식 이름과 다르게 본다)
  stored := regexp_replace(coalesce(p_inputs->>'__template_name', ''), '^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$', '', 'g');
  if stored <> '' then
    if stored = any(array['재직증명서','휴가원','품의서','표준근로계약서','주간업무','업무일지','주식양수도계약서']) then return stored; end if;
    return null;
  end if;
  -- R3: 입력값 없는 문서는 양식 문서가 아니다
  if p_inputs is null then return null; end if;
  -- R4: 양식명 없는 옛 문서 — 제목(builtin-registry matchesLegacyName 과 같은 정규식), 두 종 이상이면 null
  matches := array_remove(array[
    case when p_title ~ '재직\s*증명서' then '재직증명서' end,
    case when p_title ~ '휴가원' then '휴가원' end,
    case when p_title ~ '품의서' then '품의서' end,
    case when p_title ~ '근로계약서' then '표준근로계약서' end,
    case when p_title ~ '주간\s*업무' then '주간업무' end,
    case when p_title ~* '(업무일지|업무\s*일지|work\s*log)' then '업무일지' end,
    case when p_title ~ '주식\s*양수도\s*계약서' then '주식양수도계약서' end
  ]::text[], null);
  if cardinality(matches) > 1 then return null; end if;
  if cardinality(matches) = 1 then return matches[1]; end if;
  -- R5: 제목이 바뀐 옛 주간업무 — 고유 입력값 키
  if p_inputs ? 'work_rows' and p_inputs ? 'report_period' then return '주간업무'; end if;
  return null;
end;
$$;

-- 데이터를 읽지 않는 순수 함수 — 서버(service role)가 부르는 휴가 함수·트리거가 쓴다. anon 은 막는다
revoke all on function public.document_inputs_of(jsonb, text) from public, anon;
revoke all on function public.document_builtin_template_name(uuid, text, jsonb) from public, anon;
grant execute on function public.document_inputs_of(jsonb, text) to authenticated, service_role;
grant execute on function public.document_builtin_template_name(uuid, text, jsonb) to authenticated, service_role;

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
  -- 076: 휴가원 판정은 단일 판정 함수(저장 양식명 우선) + 이름에 '휴가원'이 든 DB 템플릿(066 규칙) — 제목만으로 판정하지 않는다
  if exists(select 1 from public.leave_requests where document_id=p_document)
    or coalesce(public.document_builtin_template_name(doc.template_id, doc.title, public.document_inputs_of(doc.input_values, doc.content)), '') = '휴가원'
    or exists(select 1 from public.templates t where t.id=doc.template_id and t.name ~ '휴가원')
  then raise exception 'leave linkage required' using errcode='23001', detail='leave_linkage_required'; end if;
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

create or replace function public.leave_write(p_user uuid,p_id uuid,p_body jsonb)
returns public.leave_requests language plpgsql set search_path=public as $$
declare r leave_requests; b jsonb; snapshot jsonb; doc documents; tmpl text; did uuid; inputs jsonb;
begin
  perform 1 from users where id=p_user and is_active for update;
  if not found then raise insufficient_privilege; end if;
  if p_id is null then
    if coalesce(length(p_body->>'idempotencyKey'),0) not between 1 and 128 then raise invalid_parameter_value; end if;
    select * into r from leave_requests where user_id=p_user and idempotency_key=p_body->>'idempotencyKey';
    if found then return r; end if;
    b:=p_body;
  else
    select * into r from leave_requests where id=p_id and user_id=p_user for update;
    if not found then raise no_data_found; end if;
    if r.status<>'draft' then raise exception 'leave locked'; end if;
    b:=jsonb_build_object('leaveType',r.leave_type,'startDate',r.start_date,'endDate',r.end_date,'halfDaySlot',r.half_day_slot,'reason',r.reason)||p_body;
    if p_body ? 'leaveType' and p_body->>'leaveType'<>'half_day' then b:=b||jsonb_build_object('halfDaySlot',null); end if;
    -- Once linked, request data must remain identical to its source document.
    if r.document_id is not null and p_body->>'action'='update' then raise exception 'linked document locked'; end if;
  end if;
  did:=coalesce((p_body->>'documentId')::uuid,r.document_id);
  if did is not null then
    select * into doc from documents where id=did and created_by=p_user for update;
    if not found then raise no_data_found; end if;
    -- 066: 입력값은 칸(input_values) 우선, 없으면 본문 첫 줄 주석(060 이전 문서)
    inputs:=coalesce(doc.input_values,public.parse_document_inputs(doc.content));
    select name into tmpl from templates where id=doc.template_id;
    -- 076: 빌트인 휴가원 판정은 단일 판정 함수(저장 양식명 우선, 옛 문서만 제목). DB 템플릿 이름 판정은 066 그대로
    --      판정 함수는 빌트인이 아니면 null — coalesce 없이 'not (… or null)'이면 null 이 되어 거부가 빠진다(휴가원 아닌 문서 연결)
    if not (coalesce(tmpl,'') ~ '휴가원' or (doc.template_id is null and coalesce(public.document_builtin_template_name(null, doc.title, public.document_inputs_of(doc.input_values, doc.content)), '') = '휴가원')) then raise invalid_parameter_value; end if;
    if inputs is null then raise exception 'missing document inputs'; end if;
    begin
      if inputs->>'leave_start_date' is distinct from b->>'startDate'
        or inputs->>'leave_end_date' is distinct from b->>'endDate'
        or coalesce(inputs->>'leave_type','annual') is distinct from b->>'leaveType'
        or inputs->>'half_day_slot' is distinct from b->>'halfDaySlot'
        or coalesce(inputs->>'leave_reason','') is distinct from coalesce(b->>'reason','') then raise exception 'document mismatch'; end if;
    end;
    if r.document_id is not null and r.document_id<>did then raise exception 'document already linked'; end if;
  end if;
  snapshot:=leave_assert(p_user,b,p_id);
  if p_id is null then
    insert into leave_requests(user_id,document_id,leave_type,start_date,end_date,half_day_slot,requested_days,deduct_days,reason,policy_version,calculation_snapshot,idempotency_key)
    values(p_user,did,b->>'leaveType',(b->>'startDate')::date,(b->>'endDate')::date,b->>'halfDaySlot',
      (snapshot->>'requestedDays')::numeric,(snapshot->>'deductDays')::numeric,b->>'reason','anniversary-v1',snapshot,b->>'idempotencyKey') returning * into r;
  else
    update leave_requests set document_id=did,leave_type=b->>'leaveType',start_date=(b->>'startDate')::date,end_date=(b->>'endDate')::date,
      half_day_slot=b->>'halfDaySlot',requested_days=(snapshot->>'requestedDays')::numeric,deduct_days=(snapshot->>'deductDays')::numeric,
      reason=b->>'reason',calculation_snapshot=snapshot where id=r.id returning * into r;
  end if;
  return r;
end; $$;

create or replace function public.leave_approval_sync() returns trigger language plpgsql set search_path=public as $$
declare r leave_requests; b jsonb; snapshot jsonb; doc documents; inputs jsonb;
begin
  select * into r from leave_requests where document_id=new.document_id;
  if r.id is null then
    -- 076: 빌트인 휴가원 판정은 단일 판정 함수. DB 템플릿 이름 판정은 066 그대로
    if exists(select 1 from documents d left join templates t on t.id=d.template_id where d.id=new.document_id and (t.name ~ '휴가원' or (d.template_id is null and coalesce(public.document_builtin_template_name(null, d.title, public.document_inputs_of(d.input_values, d.content)), '') = '휴가원'))) then raise exception 'leave linkage required'; end if;
    return new;
  end if;
  perform 1 from users where id=r.user_id and is_active for update;
  if not found then raise insufficient_privilege; end if;
  select * into r from leave_requests where id=r.id for update;
  if new.requester_id<>r.user_id then raise insufficient_privilege; end if;
  if tg_op='INSERT' then
    if r.status not in ('draft','rejected') then raise exception 'leave locked'; end if;
  elsif new.id<>r.approval_request_id then return new;
  elsif old.status<>new.status and old.status<>'pending' then raise exception 'approval terminal';
  elsif old.status=new.status then return new;
  end if;
  if new.status in ('pending','approved') then
    select * into doc from documents where id=r.document_id and created_by=r.user_id for update;
    if not found then raise exception 'document mismatch'; end if;
    -- 066: 입력값은 칸(input_values) 우선, 없으면 본문 첫 줄 주석(060 이전 문서)
    inputs:=coalesce(doc.input_values,public.parse_document_inputs(doc.content));
    if inputs is null or inputs->>'leave_start_date' is distinct from r.start_date::text
      or inputs->>'leave_end_date' is distinct from r.end_date::text
      or coalesce(inputs->>'leave_type','annual') is distinct from r.leave_type
      or inputs->>'half_day_slot' is distinct from r.half_day_slot
      or coalesce(inputs->>'leave_reason','') is distinct from coalesce(r.reason,'') then raise exception 'document mismatch'; end if;
    b:=jsonb_build_object('leaveType',r.leave_type,'startDate',r.start_date,'endDate',r.end_date,'halfDaySlot',r.half_day_slot,'reason',r.reason);
    snapshot:=leave_assert(r.user_id,b,r.id);
  end if;
  update leave_requests set status=new.status,approval_request_id=new.id,
    calculation_snapshot=coalesce(snapshot,calculation_snapshot) where id=r.id;
  insert into leave_approval_history values(r.id,new.id) on conflict do nothing;
  return new;
end; $$;

-- 067 과 같은 권한(함수를 다시 만들어도 권한은 유지되지만 재확인)
revoke all on function public.leave_write(uuid,uuid,jsonb), public.leave_approval_sync() from public, anon, authenticated;
grant execute on function public.leave_write(uuid,uuid,jsonb) to service_role;

-- 양식명(__template_name)은 서버 소유값 — 사용자 세션 UPDATE 의 변경·삭제·추가를 이전 값으로 되돌린다.
-- 'update of content' 가 아니라 모든 UPDATE 에 건다(칸 input_values 만 직접 바꾸는 우회 — 059 동기화 트리거는 본문 변경 때만 돈다).
-- 실행 순서(같은 시점 트리거는 이름순): documents_sync_input_values(본문 주석 → 칸) → trg_leave_document_lock → … → 이 트리거.
create or replace function public.protect_document_template_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  had_name boolean;
  old_name jsonb;
begin
  if auth.uid() is null then
    return new;
  end if;
  -- 칸은 문자열 값만 — 숫자·객체를 하나 섞으면 앱·DB 판정이 칸 전체를 '입력값 없음'으로 보아 양식(휴가 연결 요구)을 벗어난다.
  -- 새로 넣거나 바꾼 비문자열 값만 거부한다: 이미 비문자열 값이 있던 옛 문서는 그 값을 그대로 두면 제목·상태·다른 칸 수정이 된다
  -- (판정 상태가 이전과 같아 새 우회가 아님 — 전부 거부하면 그런 문서는 어떤 UPDATE 도 못 한다)
  if new.input_values is not null and (jsonb_typeof(new.input_values) <> 'object'
    or exists (select 1 from jsonb_each(new.input_values) e
      where jsonb_typeof(e.value) <> 'string'
        and (jsonb_typeof(old.input_values) is distinct from 'object' or (old.input_values -> e.key) is distinct from e.value))) then
    raise exception '입력값은 문자열만 저장할 수 있습니다.' using errcode = '22023';
  end if;
  -- 칸을 쓰지 않는 옛 문서(주석만)에서 칸도 계속 비어 있으면 손대지 않는다(본문 주석 경로는 동기화 트리거가 칸으로 옮긴 뒤 여기로 온다)
  if old.input_values is null and new.input_values is null then
    return new;
  end if;
  -- 이전 양식명은 칸에서 직접(칸 값이 망가져 있어도 키는 지킨다), 칸이 없으면 본문 주석
  if jsonb_typeof(old.input_values) = 'object' then
    had_name := old.input_values ? '__template_name';
    old_name := old.input_values -> '__template_name';
  else
    had_name := coalesce(public.parse_document_inputs(old.content) ? '__template_name', false);
    old_name := public.parse_document_inputs(old.content) -> '__template_name';
  end if;
  if had_name then
    new.input_values := coalesce(new.input_values, '{}'::jsonb) || jsonb_build_object('__template_name', old_name);
  elsif new.input_values is not null then
    new.input_values := new.input_values - '__template_name';
  end if;
  return new;
end;
$$;

revoke all on function public.protect_document_template_name() from public, anon, authenticated;

drop trigger if exists trg_protect_template_name on public.documents;
create trigger trg_protect_template_name
  before update on public.documents
  for each row execute function public.protect_document_template_name();

comment on function public.document_builtin_template_name(uuid, text, jsonb) is
  '판정 규칙 = src/lib/templates/resolve-document-template.ts 와 동일(R1~R6). 바꿀 때 함께 바꾼다.';
comment on function public.protect_document_template_name() is
  '양식명(__template_name) 서버 소유 — 앱 preserveServerOwnedInputs(embedded-inputs.ts)와 같은 규칙.';

commit;
