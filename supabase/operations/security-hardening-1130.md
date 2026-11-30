# Security hardening 1130 적용·회귀·롤백 runbook

## 0. 적용 순서와 중단 조건 (반드시 이 순서 — 갭분석 N1)

클리오는 테스트 DB·스테이징이 없고 운영 DB 를 공유한다. 앱 코드는 새 DB 함수 5개(`consume_rate_limit`·`delete_document_chain`·`submit_document_approval`·`replace_file_chunks`·`replace_local_file_chunks`)와 074 칼럼 권한을 전제로 하므로 **DB 를 먼저, 앱을 나중에** 올린다. 앱이 먼저 나가면 AI 기능·문서 삭제·결재 상신이 503, 신규 업로드·로컬 동기화 색인이 전부 실패(`status='error'`)한다.

| 단계 | 하는 일 | 확인 | 중단 조건 |
| --- | --- | --- | --- |
| ① 리허설 | SQL Editor 에서 `begin;` + 070~075 본문 + 아래 '리허설 확인 SQL' + `rollback;` 을 한 번에 실행 | 오류 없이 끝나고 확인 SQL 결과가 기대값 | 어떤 오류든 → 원인 수정 전 적용 금지 |
| ② 적용 | 070 → 071 → 072 → 073 순서로 하나씩 실행(각 파일 자체가 `begin…commit`) | 각 파일 뒤 §8.x '적용 후 확인 SQL' | 한 파일이라도 실패 → 다음 파일·앱 배포 중단, 그 파일의 롤백 SQL |
| ③ 앱 배포 | `deploy clio` | 빌드 로그·`/login` 200·로그인 | 빌드 실패 → 070~073 은 그대로 둬도 기존 앱 영향 거의 없음(새 함수 추가 위주, 071 RESTRICTIVE 는 활성 사용자에게 영향 없음) |
| ③-1 074 적용 | 새 앱이 운영에서 도는 것을 확인한 **뒤** 074 실행 | 074 '적용 후 확인 SQL' 15행 | 실패 → 롤백 SQL(`grant select on public.users to authenticated`) |
| ②-1 075 적용 | 대량이체 장부 FK RESTRICT — 앱과 무관해 ② 와 같이 적용해도 됨(DROP CONSTRAINT 확인창) | 075 '적용 후 확인 SQL' 5행 'r' | 실패 → 트랜잭션이라 자동 원복, 원인 확인 |
| ④ 운영 실화면 | 문서 삭제(본인 초안)·결재 상신·AI 요약 1회·파일 업로드 색인·일반 직원 토큰 REST 로 `users?select=phone` 403 확인 | 화면·응답 | 하나라도 실패 → **① 074 먼저 되돌리기**(`begin; grant select on public.users to authenticated; commit;`) → ② 앱 이전 배포로 되돌리기. 순서를 바꾸면 이전 앱 로그인(`select('*')`)이 074 에 막혀 전 직원 로그인 불가. 원인 확인 |

주의:
- 074(칼럼 권한)는 적용 즉시 **기존 앱에도** 걸린다. 기존 앱의 로그인은 사용자 세션으로 `users` 를 `select('*')` 해서 074 가 먼저 들어가면 **로그인이 깨진다**. 새 앱은 칼럼을 명시해 074 유무와 무관하게 동작하므로 **074 는 반드시 앱 배포 뒤**(③-1).
- 074 는 운영 `users` 칼럼 구성이 예상(20개)과 다르면 스스로 멈춘다. 멈추면 허용 목록을 다시 검토한다.


### 8.1 공통 적용 전 점검 SQL

```sql
select version(), current_setting('transaction_isolation');
select schemaname,tablename,rowsecurity from pg_tables
where schemaname='public' order by tablename;
select tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where schemaname='public' order by tablename,policyname;
select conrelid::regclass,conname,pg_get_constraintdef(oid),convalidated,
       condeferrable,condeferred
from pg_constraint where contype='f' and confrelid='public.documents'::regclass;
select p.oid::regprocedure,p.proowner::regrole,p.prosecdef,p.provolatile,
       p.proconfig,p.proacl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public';
```

069는 pg_get_functiondef·documents 트리거 정의로 확인한다. 직접 실행 이력이 migration history와 같다고 가정하지 않는다. 기존 정의·ACL·정책을 복구 자료로 저장하고 사용자·관리자·문서·결재·휴가 fixture ID를 지정한다.

### 8.2 070 전·후·롤백 SQL

```sql
-- 전: 깨진 버전 구조 조사. 자동 정정하지 않는다.
select c.id,c.parent_id from public.documents c
join public.documents r on r.id=c.parent_id where r.parent_id is not null;
-- 후: false/false/true. PUBLIC ACL도 공통 조회로 확인.
select
 has_function_privilege('anon','public.delete_document_chain(uuid,uuid,boolean)','EXECUTE'),
 has_function_privilege('authenticated','public.delete_document_chain(uuid,uuid,boolean)','EXECUTE'),
 has_function_privilege('service_role','public.delete_document_chain(uuid,uuid,boolean)','EXECUTE');
-- 후: fixture UUID 교체. 삭제 결과와 관련 데이터 0건을 같은 트랜잭션에서 확인.
begin;
select set_config('clio.test_chain_ids',coalesce(jsonb_agg(id),'[]'::jsonb)::text,true)
from public.documents where id='00000000-0000-0000-0000-000000000001'
or parent_id='00000000-0000-0000-0000-000000000001';
select * from public.delete_document_chain(
 '00000000-0000-0000-0000-000000000001',
 '00000000-0000-0000-0000-000000000002',false);
select count(*) from public.documents where id in (
 select value::uuid from jsonb_array_elements_text(
 current_setting('clio.test_chain_ids')::jsonb)); -- 0
select count(*) from public.todo_extractions where document_id in (
 select value::uuid from jsonb_array_elements_text(
 current_setting('clio.test_chain_ids')::jsonb)); -- 0
rollback;
-- 롤백 시험: 취약한 분리 삭제로 복귀하지 않고 삭제 안전 중지.
begin;
revoke execute on function public.delete_document_chain(uuid,uuid,boolean) from service_role;
select has_function_privilege('service_role',
 'public.delete_document_chain(uuid,uuid,boolean)','EXECUTE'); -- false
rollback;
```

실제 rollback은 권한 회수와 삭제 점검 안내를 함께 반영한다. 함수·데이터 보존, 재개는 함수 복구·GRANT다. 예외 시험은 케이스별 BEGIN/SAVEPOINT 또는 DO 예외 검증을 사용하고 aborted transaction을 성공으로 오판하지 않는다.

### 8.3 071 전·후·회귀·롤백 SQL

```sql
-- 전: users 소유자와 FORCE RLS 확인. helper 소유자도 동일 기준 검증.
select c.relowner::regrole,c.relrowsecurity,c.relforcerowsecurity,r.rolbypassrls
from pg_class c join pg_roles r on r.oid=c.relowner
where c.oid='public.users'::regclass;
-- 후: 누락 0건. 072 후에도 실행.
select t.tablename from pg_tables t
where t.schemaname='public' and t.rowsecurity and t.tablename<>'api_rate_limits'
and not exists (
 select 1 from pg_policies p where p.schemaname=t.schemaname
 and p.tablename=t.tablename and p.policyname='active_user_required'
 and p.permissive='RESTRICTIVE' and p.cmd='ALL'
 and p.roles=array['authenticated']::name[]);
select tablename,qual,with_check from pg_policies
where schemaname='public' and policyname='active_user_required';
-- 회귀: UUID를 활성/비활성/없는 사용자/활성 관리자로 교체하여 반복.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select public.current_user_is_active(); -- 활성 true, 비활성/없는 ID false
select id from public.users where id=auth.uid(); -- 활성 자기 조회 정상·재귀 없음
select id from public.documents limit 5; -- 기존 권한 내 결과 유지
rollback;
-- 롤백 시험: 정책은 남기고 활성 검사 중립화.
begin;
create or replace function public.current_user_is_active()
returns boolean language sql stable security definer set search_path=public
as $$ select true $$;
-- 같은 claim 시험으로 기존 permissive 접근 복원 확인.
rollback;
```

쓰기 허용 fixture INSERT/UPDATE/DELETE도 claim별로 시험하고 rollback한다. users 자기 조회·departments·공유 문서·메시지 전후 결과를 비교한다. service role, 실제 로그인/refresh/getUser, ban JWT의 PostgREST 재현은 스테이징에서 별도 확인한다. 정책의 select 래핑·InitPlan도 검증한다.

실제 071 rollback은 비활성 토큰 접근을 다시 여는 선택이다. 운영자가 원인 확인 후 COMMIT 여부를 결정한다. 재적용은 원래 helper 본문으로 CREATE OR REPLACE한다. 시험 마지막 ROLLBACK을 임의로 COMMIT하지 않는다.

### 8.4 072 전·후·롤백 SQL

```sql
-- 전: 동일 객체가 있으면 정의 확인.
select to_regclass('public.api_rate_limits'),
 to_regprocedure('public.consume_rate_limit(uuid,text,integer,integer)');
-- 후: RLS true, 정책 0, EXECUTE false/false/true.
select relrowsecurity from pg_class where oid='public.api_rate_limits'::regclass;
select count(*) from pg_policies
where schemaname='public' and tablename='api_rate_limits';
select
 has_function_privilege('anon','public.consume_rate_limit(uuid,text,integer,integer)','EXECUTE'),
 has_function_privilege('authenticated','public.consume_rate_limit(uuid,text,integer,integer)','EXECUTE'),
 has_function_privilege('service_role','public.consume_rate_limit(uuid,text,integer,integer)','EXECUTE');
-- 후: 신규 예약 fixture/bucket에서 true/true/false, remaining 1/0/0.
begin;
select * from public.consume_rate_limit('00000000-0000-0000-0000-000000000003','test:limit',2,3600);
select * from public.consume_rate_limit('00000000-0000-0000-0000-000000000003','test:limit',2,3600);
select * from public.consume_rate_limit('00000000-0000-0000-0000-000000000003','test:limit',2,3600);
rollback;
-- 롤백 시험: AI 안전 중지. 카운터·함수 보존.
begin;
revoke execute on function public.consume_rate_limit(uuid,text,integer,integer) from service_role;
select has_function_privilege('service_role',
 'public.consume_rate_limit(uuid,text,integer,integer)','EXECUTE'); -- false
rollback;
```

사용자 테이블 SELECT/INSERT/UPDATE/DELETE 권한도 has_table_privilege로 false 확인한다. 실제 rollback은 RPC 중지로 가드를 503으로 닫는다. limiter 없는 앱 버전으로 복귀할 때도 유료 호출을 함께 중지한다. 재개는 함수 복구·GRANT이며 카운터를 삭제하지 않는다.


## 구현·적용 주의사항

- 수정 허용 경로 제약에 따라 운영 문서는 docs 대신 supabase/operations에 둔다.
- 적용 순서: 070 → 071 → 072 → 073. 미적용 상태를 전제로 수정했으며 이미 적용한 환경에서는 별도 전진 마이그레이션이 필요하다. 운영 DDL·배포는 이 작업에서 실행하지 않았다.
- 기존 객체의 본문(공백 제외 MD5), 반환 타입, 소유자, volatility, search_path, 추가 역할 ACL이 다르면 마이그레이션은 중단한다. 정의를 보존하고 운영자가 차이를 확인해야 한다. 검증 블록을 삭제하고 강제 실행하지 않는다.
- 072는 기존 테이블 열/PK/검사 제약/RLS/정책 0/ACL도 확인한다. 오래된 트랜잭션의 now()가 새 창을 과거로 되돌리지 않도록 실제 행의 window_start/reset_at을 보존한다.
- 070의 service_role 전용 submit_document_approval(uuid,uuid,jsonb,text)는 문서 잠금 후 활성 사용자·소유권·상태·결재선을 재검증하고 요청 INSERT → 단계 INSERT → 문서 UPDATE를 한 트랜잭션으로 처리한다. 단계 실패는 모두 롤백되며 보상 RPC는 제거했다. 통신 오류 때는 전체 커밋 또는 전체 롤백이므로 문서 상태를 조회하고 자동 삭제하지 않는다.
- 이전 구현의 단계 없는 pending은 아래 탐지·복구 절차를 따른다.
- files/process 내부 재처리는 검증된 X-Internal-Secret에 한해서 X-AI-Reprocess=1 / X-AI-Actor를 신뢰한다. 외부 요청은 이 헤더로 한도를 우회할 수 없다. 최초 업로드는 uploaded_by, 재처리는 요청자 예산을 사용한다.
- embedding after()는 호출자 ID를 명시적으로 전달하고 별도 ai:embedding scope로 수행한다. 거부 시 저장 성공을 유지하며 서버 로그에 기록한다.
- 법령 seed는 모든 벡터를 먼저 배치 생성하고 난 뒤 기존 법령을 변경한다. embed-all은 100개 후보 페이지와 배치 임베딩을 사용한다. cursor가 있는 후속 페이지는 provider 예산만 사용하고 작업 시작에만 ai:reembed를 차감한다.
- 072 purge_rate_limits는 1000개씩 삭제한다. service_role로 반환값이 1000 미만이 될 때까지 정기 실행을 운영 스케줄에 등록한다. 자동 cron 등록은 하지 않았다.

## 미실행 DB 검증

로컬 PostgreSQL initdb는 샌드박스의 공유 메모리(shmget EPERM) 제한으로 실행하지 못했다. 아래 항목은 운영 적용 전 스테이징에서 반드시 수행한다. 단위 테스트 성공은 이 검증의 대체가 아니다.

1. 활성 작성자·타인·공유 편집자·관리자 fixture, 각 상태 문서·parent/origin 참조·연결 휴가를 준비하고 케이스별 BEGIN/ROLLBACK한다.
2. 정상 삭제 후 반환 ID와 삭제한 행 일치, todo/문서 0행을 확인한다. 삭제 트리거 실패를 주입하여 todo까지 함께 롤백됨을 확인한다.
3. 세션 A에서 문서/참조 문서/결재 행을 미커밋 변경하고 세션 B에서 삭제한다. A COMMIT 후 B가 새로운 상태를 다시 검사해 거부해야 한다. 역순·교착·lock_timeout도 확인한다.
4. 상신 두 요청이 동시에 진행될 때 1건만 커밋되고 패자는 409여야 한다. 단계 INSERT 실패를 주입해 요청·단계·상태 전체 롤백을 확인한다. 단계 생성 전 decide 호출은 거부돼야 한다. 승인 완료 이후 알림 실패가 상신 보상을 유발하지 않아야 한다.
5. FK 제약이 validated이고 immediate인지 확인한다. documents.parent_id, origin_document_id, approval_requests.document_id, leave_requests.document_id의 실제 운영 정의를 저장한다.
6. claim별 users 자기 조회와 읽기/쓰기/공유/메시지/근태를 회귀한다. 비활성·없는 사용자의 JWT는 스테이징 PostgREST 직접 호출에서도 차단되고, 활성 admin·service_role는 기존 권한을 유지해야 한다. EXPLAIN에서 helper InitPlan을 확인한다.
7. 고유 test bucket으로 독립 DB 세션 50개를 동시에 호출해 정확히 limit개 허용되는지 확인한다. 창 경계를 넘긴 오래된 트랜잭션이 새 창 카운터를 초기화하지 않아야 한다.
8. service_role consume_rate_limit 권한을 트랜잭션 안에서 회수하여 API 503·provider/fallback 0회, 429 Retry-After·문구·초 단위 필드 일치를 확인한다.
9. 예약 UUID는 00000000-0000-4000-8000-000000000072다. 사용자 UUID를 요청 body/header에서 임의 지정해 외부 세션 예산을 바꾸지 못하는지 확인한다.

## 오디오 길이 검증 지원 범위

WAV는 PCM/IEEE float의 샘플레이트·채널·비트·blockAlign·byteRate 일치를 검증한다. MP3는 프레임 헤더로 합산한다. WebM/Ogg는 Opus 패킷 TOC에서 실제 길이를 합산하고 컨테이너 시간보다 짧게 잡지 않는다. MP4/M4A는 AAC LC core(명시적 HE-AAC/SBR 포함)의 esds AudioSpecificConfig와 컨테이너 주파수를 대조하고 stts/stsz 및 패킷 수에서 길이를 계산한다. 960샘플 AAC는1024로 보수적으로 계산한다. 검증할 수 없는 코덱·fragmented MP4·WebM lacing은422로 거부하며 유료 STT는 호출하지 않는다.

## 로컬 검증 결과

- 전체 테스트250개 통과: node --import tsx --test 'src/**/*.test.ts' 'scripts/**/*.test.mjs'
- npm test의 tsx CLI는 샌드박스 IPC listen EPERM으로 실행되지 않아 같은 테스트 파일을 Node loader로 실행했다.
- tsc --noEmit --incremental false, 500줄 제한, CSRF --strict, git diff --check 통과.
- 실제 DB 동시성/RLS/JWT 통합 검증은 위 미실행 항목을 따른다.


## 백엔드 리뷰 수정 계약 (HIGH / MED)

| 항목 | 정책과 실패 시 동작 |
| --- | --- |
| provider 입력·출력·timeout | 전역 200k자·12k토큰·60초 제한 제거. 호출부 모델 설정·SDK timeout·요청 취소 신호 유지. 제안서의 16k 출력 설정도 보존한다. |
| provider 호출·참조 파일 | 요청당 20회·10파일 제한 제거. 참조 파일 UUID 검증과 아래 시간당 예산은 유지한다. |
| 색인 | 20MB·200k자·100청크 거부 제거. 전체 임베딩 생성 성공 후 DB 트랜잭션으로 교체한다. provider 오류·예산 초과·INSERT 오류 때 기존 청크를 보존한다. |
| 비용 | 기존 ai:all·기능별 한도 유지. ai:provider 300/h와 ai:provider:internal 1000/h는 사용자별 별도 행이며 재시도도 차감한다. |
| 재임베딩 | 시작만 ai:reembed 2/h·ai:all 차감. cursor 페이지는 provider 예산만 사용하며 100문서/페이지는 유지한다. |
| apply OCR | ai:ocr scope 추가. 현재 apply는 DOCX/HWPX만 허용하고 extractTextFromAnalysis는 실제 호출하지 않으므로 리뷰의 스캔 PDF 경로는 재현되지 않는다. |
| 명시 상한 | transcribe 25MB·30분, clusters 이름 20개, bulk 50파일 유지. |
| 073 저장 RPC | replace_file_chunks는 service_role 전용으로 파일 잠금 뒤 청크 DELETE/INSERT. replace_local_file_chunks는 authenticated invoker로 auth.uid()·소유권·활성 사용자 RLS를 적용하며 메타데이터·청크를 함께 교체한다. |
| 휴가 이력 | 현재 leave_requests 외에 leave_approval_history의 예전 결재 문서도 leave_linked로 거부. 기타 FK 23503은 linked_resource, 교착·동시 갱신·잠금 대기는 conflict로 구분한다. |

### 추가 함수 적용 전·후·롤백 점검

적용 전 공통 SQL로 함수 존재·정의·소유자·search_path·ACL을 보관한다. 아래 service_role 함수는 anon=false, authenticated=false, service_role=true여야 한다. PUBLIC·다른 역할의 EXECUTE도 없어야 한다.

```sql
select f,
 has_function_privilege('anon',f,'EXECUTE'),
 has_function_privilege('authenticated',f,'EXECUTE'),
 has_function_privilege('service_role',f,'EXECUTE')
from (values
 ('public.submit_document_approval(uuid,uuid,jsonb,text)'),
 ('public.replace_file_chunks(uuid,jsonb)')
) as x(f);
-- 로컬 파일 함수: anon=false, authenticated=true, security invoker.
select has_function_privilege('anon','public.replace_local_file_chunks(jsonb,jsonb)','EXECUTE'),
 has_function_privilege('authenticated','public.replace_local_file_chunks(jsonb,jsonb)','EXECUTE');

-- 안전 중지 연습: 함수·데이터 보존, 분리 쓰기로 복귀하지 않는다.
begin;
revoke execute on function public.submit_document_approval(uuid,uuid,jsonb,text) from service_role;
revoke execute on function public.replace_file_chunks(uuid,jsonb) from service_role;
revoke execute on function public.replace_local_file_chunks(jsonb,jsonb) from authenticated;
rollback;
```

실제 중지는 운영자가 위 권한 회수를 검토·커밋하며 복구 후 GRANT한다.

### 이전 구현의 반쯤 상신된 요청 탐지·복구

```sql
select r.id,r.document_id,r.requester_id,r.created_at,d.status
from public.approval_requests r join public.documents d on d.id=r.document_id
where r.status='pending'
 and not exists(select 1 from public.approval_steps s where s.request_id=r.id);
```

신규 RPC는 중간 상태를 커밋하지 않는다. 기존 건은 작업 중단 여부·이전 문서 상태를 확인한다. 아래는 한 건 복구 연습이며 fixture UUID와 확인한 이전 상태로 바꾸고 운영자가 검토한 뒤 실제 커밋한다. 단계가 있거나 휴가 연결·이력이 있는 요청은 정리하지 않는다.

```sql
begin;
do $repair$
declare
 doc_id uuid := '00000000-0000-0000-0000-000000000001';
 req_id uuid := '00000000-0000-0000-0000-000000000002';
 previous_status text := 'draft'; -- 실제 이전 상태를 확인해 입력
begin
 if previous_status not in ('draft','completed','rejected') then raise exception 'invalid previous status'; end if;
 perform 1 from public.documents where id=doc_id and status='in_approval' for update;
 if not found then raise exception 'document changed'; end if;
 perform 1 from public.approval_requests where id=req_id and document_id=doc_id and status='pending' for update;
 if not found then raise exception 'request changed'; end if;
 if exists(select 1 from public.approval_steps where request_id=req_id)
   or exists(select 1 from public.leave_requests where document_id=doc_id or approval_request_id=req_id)
   or exists(select 1 from public.leave_approval_history where request_id=req_id)
   or exists(select 1 from public.approval_requests where document_id=doc_id and id<>req_id and status in ('pending','approved'))
 then raise exception 'manual review required'; end if;
 delete from public.approval_requests where id=req_id;
 update public.documents set status=previous_status where id=doc_id;
end $repair$;
rollback;
```

추가 스테이징 시험: 073 INSERT 제약 오류 후 기존 청크·로컬 메타데이터 보존, 같은 파일 동시 교체의 원자성, 타인/비활성 JWT의 로컬 파일 쓰기 거부를 확인한다. unknown-size 다중 Cluster WebM은 합성 파일로 회귀 시험했으며 실제 Chrome·Safari 녹음 파일은 별도 검증이 필요하다.

이번 수정 후 전체 단위 테스트 256개·TypeScript·파일 길이 검사·CSRF strict 검사가 통과했다. 로컬 PostgreSQL 초기화는 shmget EPERM으로 실패하여 DB 동시성·실제 DDL 통합 시험 및 운영 적용은 수행하지 않았다.
