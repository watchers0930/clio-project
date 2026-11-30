# CLIO 보안 강화 묶음 기획서

- 작업 식별자: `security-hardening-1130`
- 기준일: 2026-11-30 / 브랜치: `feat/1130-backlog`
- 운영: Supabase 서울 리전, 기존 마이그레이션 최신 069 → 신규 070~072 예약.
- 단계: 기획. 이번 변경물은 이 문서뿐이며 기능 코드·마이그레이션 작성·운영 DDL·배포는 수행하지 않는다.
- 기존 메모 고도화 기획은 이번 보안 강화 기획으로 교체한다. 과거 내용은 Git 이력으로 보존한다.

## 1. 기능 개요와 우선순위

문서 삭제의 권한·동시성·부분 삭제 문제를 먼저 해결한다. 이어 비활성 JWT의 DB 직접 접근을 막고 AI 비용에 사용자별 상한을 두며 업무 선택 목록에서 비활성 사용자를 제외한다.

| 우선순위 | 기능 | 기대 결과 | 마이그레이션 |
| --- | --- | --- | --- |
| P0·최우선 | 문서 삭제 원자화 | 삭제 불가 시 연결 데이터까지 보존, 결재 증적 보호 | 070 |
| P1 | 비활성 사용자 DB 접근 차단 | 비활성화 후 새 DB 요청에서 기존 토큰 접근 차단 | 071 |
| P1 | AI 요청 한도 | 한도 초과 시 유료 호출 중단·재시도 시간 안내 | 072 |
| P2 | 사용자 목록 정비 | 선택은 활성만, 관리자 설정은 비활성 포함 | 없음 |

후속 구현 범위는 검증·커밋까지다. 운영 DDL은 대장이 SQL Editor로 직접 실행한다. 운영 DB에 접속하지 않았으므로 실제 PG 버전·정책 수·ACL은 적용 전 점검 대상으로 남긴다.

## 2. 사용자 스토리

1. 작성자로서, 다른 결재 문서가 참조하는 원본을 실수로 삭제하지 않고 싶다.
2. 작성자로서, 동시 상신 중에도 문서와 추출 할 일이 함께 남거나 함께 삭제되기를 원한다.
3. 관리자로서, 잠긴 문서 자체의 삭제 권한을 유지하면서 다른 문서의 원본·휴가 증적은 보존하고 싶다.
4. 관리자로서, 비활성화한 계정의 기존 토큰을 통한 DB 직접 접근도 차단하고 싶다.
5. 사용자로서, AI 한도 초과와 장애를 구분하고 재시도 가능 시간을 알고 싶다.
6. 관리자로서, 설정에서 퇴사자를 조회·재활성화하고 업무 선택에는 활성 사용자만 제공하고 싶다.

## 3. 기존 코드 분석

| 근거 | 확인한 동작과 문제 |
| --- | --- |
| src/app/api/documents/route.ts:302 DELETE | 루트·체인 조회 → 소유권·결재·휴가 사전 검사 → service role로 todo_extractions 삭제 → 별도 요청으로 documents 삭제. 원자성 없음 |
| src/lib/documents/locked-references.ts | 잠금 참조 helper는 있으나 문서 DELETE에서 미호출. 관리자 예외·체인 내부 제외 조건 없음 |
| src/lib/documents/document-status.ts | 잠금 상태 in_approval/submitted/approved, 보호 결재 건 pending/approved. 관리자는 문서 자체의 잠금 삭제 제한 우회 |
| src/lib/permissions.ts:332 | 관리자 또는 루트 created_by만 삭제 가능. 공유 편집자는 불가 |
| 008·025·052·069 | parent/origin FK는 SET NULL. 052·069는 auth.uid() null인 서버 경로 통과 |
| src/app/api/approvals/route.ts | 결재 INSERT → 단계 INSERT → 상태 UPDATE가 각각 별도 요청. 마지막 UPDATE 오류 미확인 |
| 040·045·048 | 결재 건의 문서 FK는 CASCADE, 휴가 연결은 RESTRICT. 휴가 상신은 leave_submit 단일 트랜잭션 |
| src/lib/auth-helper.ts·http/mutation-guard.ts | getUser 인증, 변이는 출처·CSRF·활성 여부 검사. 11-30 ban/PostgREST 실측은 요청자 제공 운영 관측으로 채택 |
| src/app/api/users/route.ts | 406줄. GET은 부서·역할 필터만 적용하고 비활성 포함 |
| src/lib/messages/channel-members.ts | 서버에서 is_active=true를 검증하므로 선택 목록과 불일치 |
| AI 호출 | SDK 직접 호출·lib/ai·generation·OCR fallback·응답 후 embedding 존재. src/package.json에서 AI limiter·Redis/KV 의존성 미발견. 비밀 환경 파일은 조회하지 않음 |

기존 표준은 withMutation, csrfFetch, filesBucket, ApiError/errorResponse다. 표준 오류 본문은 `{ success:false, error:string }`, 알 수 없는 오류는 503이다. Next.js 16.2.1 로컬 `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md`도 확인했다. 후속 구현은 해당 버전 문서를 기준으로 삼는다.

## 4. 문서 삭제 원자화 / 070

### 4.1 함수 계약과 규칙

`public.delete_document_chain(p_root uuid, p_actor uuid, p_actor_is_admin boolean)`를 PL/pgSQL 단일 트랜잭션으로 제공한다. 반환은 삭제 행별 `id uuid, storage_path text` 목록이다. OUT 타입은 CREATE OR REPLACE로 변경할 수 없으므로 최초 적용 전에 확정한다.

- API는 withMutation 사용자 ID와 서버 확인 관리자 여부를 전달한다. 브라우저의 actor/admin 값은 사용하지 않는다.
- 함수에서도 users 존재·활성·현재 역할을 확인한다. boolean과 실제 관리자 여부가 불일치하면 403이다.
- 루트 소유권도 함수에서 재검사한다. 관리자 또는 루트 작성자만 허용한다.
- API의 버전 ID 입력은 기존대로 루트로 정규화하고 RPC가 루트 유효성을 다시 확인한다. UUID 형식 오류 400, 없는 대상 404다.
- 체인은 기존 `id=root OR parent_id=root`다. 008·063의 1단계 버전 구조를 유지하고 origin 후속 문서는 삭제 체인에 넣지 않는다.
- 비관리자는 체인 중 잠금 상태 또는 pending/approved 결재 건이 하나라도 있으면 403이다.
- 관리자도 체인을 parent_id/origin_document_id로 참조하는 잠금 문서가 있으면 409다. 타인의 RLS 비가시 문서도 검사한다.
- 기존 helper에 내부 제외 조건이 없으므로 **체인 안의 잠긴 버전이 루트를 참조하는 경우도 409**로 정한다. 관리자의 잠긴 루트 단독 삭제 허용과 별개다. 내부 참조 제외는 별도 규칙 변경이며 임의로 완화하지 않는다.
- leave_requests.document_id가 체인에 연결되면 휴가 상태·관리자 여부와 무관하게 409다.

### 4.2 잠금·재검사·삭제 순서

1. 활성 actor 확인 후 루트를 FOR UPDATE로 잠그고 현재 역할·소유권을 확인한다.
2. 체인 행을 안정적인 ID 순서로 FOR UPDATE 잠근 뒤 ID·storage 경로를 확정한다. 잠금 대기 전후 집합 차이도 재확인한다.
3. parent/origin으로 체인을 참조하는 **기존 문서 전부를 상태와 무관하게** 정렬하여 FOR UPDATE 잠근다. draft 참조를 제외하면 검사 직후 결재 상태가 되는 경쟁이 남는다.
4. 기존 연결 approval_requests도 상태와 무관하게 FOR UPDATE 잠근다. rejected 건의 상태 변경도 보호한다. 신규 삽입은 체인 FK 잠금과 충돌한다.
5. 잠금 획득과 **별도 SQL 문장**으로 체인 상태·결재·잠금 참조·휴가 연결을 재검사한다. READ COMMITTED 기준, 쓰기 함수 기본 VOLATILE 유지. 잠금 전 조회·한 문장 CTE snapshot은 재사용하지 않는다.
6. 모든 검사가 통과하면 todo_extractions와 documents를 삭제하고 실제 삭제 행을 반환한다. 자식·루트 순서와 SET NULL 트리거 영향을 시험한다. 예외를 삼키거나 부분 성공을 반환하지 않는다.

새 parent/origin 연결은 FK 잠금과 충돌하고, 기존 참조의 상태 변경은 3번으로 보호한다. 교차 참조 교착에 대비하여 획득 순서를 통일하고 40P01/40001/55P03은 전체 롤백 후 재시도 가능한 409로 처리한다. 트랜잭션 로컬 lock_timeout 초기안은 5초이며 부하 시험에서 확정한다.

### 4.3 상신 경쟁의 근거와 보완

040의 approval_requests.document_id FK 검사는 대상 문서에 FOR KEY SHARE를 취득한다. 이는 삭제의 FOR UPDATE와 충돌하고 트랜잭션 종료까지 유지된다. 근거: [PostgreSQL FK 구현](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/adt/ri_triggers.c), [잠금 충돌표](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS). 운영 버전·FK 검증/지연 여부·실제 대기는 사전 확인한다.

| 순서 | 기대 결과 |
| --- | --- |
| 결재 INSERT 선행 커밋 | 삭제가 잠금 후 새 문장으로 pending을 보고 비관리자에게 403 |
| 삭제 선행 잠금·커밋 | 결재 INSERT는 대기 후 FK 위반, 상신 409·단계/알림 미생성 |
| 결재 INSERT 미커밋 | 삭제 대기 후 커밋이면 pending 재검사, 롤백이면 삭제 가능 |
| 참조 초안 상신과 원본 삭제 | 참조 문서 잠금으로 상태 변경·신규 결재 INSERT를 직렬화 |

핵심 신규 INSERT 경쟁에는 FK가 충분하다. 별도 Supabase 요청의 SELECT FOR UPDATE와 UPDATE를 조합하여 잠금을 유지하려 해서는 안 된다.

일반 상신에는 FK 위반 409 매핑·상태 조건부 UPDATE·영향 행 1개 확인을 추가한다. 실패 시 성공 응답·알림을 보내지 않고 자신이 만든 결재 건만 보상 정리한다. 관리자 동시 삭제·중복 상신 시험에서 보상이 불충분하면 070에 service role 전용 상신 RPC를 추가해 문서 잠금·결재/단계 INSERT·상태 갱신을 한 트랜잭션으로 묶는다. 허위 성공이 남은 상태로 완료 처리하지 않는다.

### 4.4 API·오류·권한

DELETE의 최종 판정·DB 삭제는 이 RPC만 사용한다. 사전 조회는 루트 정규화·UX 용도다. 성공 후 반환 ID로 기존 응답·감사 로그, 반환 경로로 removeUnreferencedBlobs/filesBucket 정리를 유지한다. Storage는 DB 트랜잭션 밖에서 처리한다. 후처리 실패가 이미 성공한 삭제를 실패로 위장하지 않도록 확인한다.

| SQLSTATE / DETAIL | HTTP | 의미 |
| --- | --- | --- |
| 42501 / actor_inactive, not_owner, workflow_locked | 403 | 사용자·소유권·비관리자 결재 제한 |
| P0002 / document_not_found | 404 | 대상 없음 |
| 23001 / locked_reference, leave_linked | 409 | 관리자 포함 참조 보호 |
| 23503, 40P01, 40001, 55P03 | 409 | FK·경쟁 충돌, 전체 롤백 |
| 22023 | 400 | 인자 오류 |
| 기타 DB/RPC 오류 | 503 | 검사 불능 시 삭제 금지 |

RAISE ERRCODE·DETAIL로 구분하고 자연어 메시지 파싱에 의존하지 않는다. SECURITY DEFINER·고정 search_path·완전 수식 테이블명을 사용한다. 065·067 패턴대로 PUBLIC/anon/authenticated EXECUTE 회수, service_role만 부여한다. 기존 052·069 방어선은 유지한다.

## 5. 비활성 사용자 DB 직접 접근 차단 / 071

### 5.1 함수·정책

- `public.current_user_is_active() returns boolean`: SECURITY DEFINER STABLE·고정 search_path. auth.uid()의 users 행이 있고 is_active IS TRUE일 때만 true, 없는 행·null은 false다.
- 인자가 없어 타인 ID를 넣어 조회할 수 없다. PUBLIC/anon EXECUTE 회수, authenticated/service_role에 필요한 실행 권한 부여.
- users RLS 우회가 가능한 신뢰된 소유자로 고정하고 FORCE RLS·BYPASSRLS를 확인하여 자기 조회 재귀를 방지한다.
- public/RLS ON 전 테이블에 `active_user_required AS RESTRICTIVE FOR ALL TO authenticated USING ((select public.current_user_is_active()))` 추가. 동일 WITH CHECK도 명시해 새 행 쓰기를 막는다.
- 기존 permissive OR 결과에 restrictive AND가 결합된다. 기존 쓰기 정책 없는 표에 사용자 쓰기를 열지 않는다. [PostgreSQL CREATE POLICY](https://www.postgresql.org/docs/17/sql-createpolicy.html)
- select 래핑은 행별 호출 대신 문장 단위 initPlan 평가를 유도한다. 복수 참조의 InitPlan별 평가 가능성을 EXPLAIN으로 확인하며 요청 전체에서 정확히 1회라고 보장하지 않는다. [Supabase RLS 권고](https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select)

### 5.2 대상 결정과 누락 방지

명시 목록 대신 **운영 pg_tables·pg_policies 기반 DO 블록**을 선택한다. public/RLS ON 전체를 대상으로 식별자는 format의 %I로 처리한다. 정책이 없으면 CREATE POLICY, 있으면 restrictive/ALL/authenticated 속성을 검증하고 ALTER POLICY로 조건을 복구한다. CREATE OR REPLACE POLICY는 없으며 동명 정책 속성이 틀리면 중단한다. DROP으로 덮지 않는다.

071 시점 서버 전용 표에도 restrictive 정책을 추가한다. 이후 072의 api_rate_limits만 요구대로 **정책 0개**를 유지한다. 이 표만 누락 검사에서 이름으로 제외하고 RLS ON·정책 0·사용자 테이블 권한 없음·service role RPC 전용을 함께 확인한다.

새 public 표 생성 마이그레이션은 RLS·활성 정책을 같은 트랜잭션에서 적용한다. 누락 탐지 SQL을 후속 CI/DB 검증에 연결하고 위 예외만 허용한다. DO 1회 실행이 미래 표를 자동 보호하지는 않는다. 운영 권한·DDL 영향 때문에 event trigger는 도입하지 않는다.

### 5.3 영향 범위

authenticated의 public RLS 접근을 제한한다. auth 스키마 로그인·토큰 발급, anon, service_role 우회는 유지한다. 조회자의 활성 상태를 보므로 활성 관리자는 비활성 사용자 행도 조회할 수 있다.

비활성 JWT의 SELECT는 보통 200과 빈 배열이므로 403만 성공 기준으로 삼지 않는다. UPDATE/DELETE 영향 행 0·INSERT 정책 거부도 확인한다. 이미 시작한 문장은 snapshot을 따르며 내려받은 데이터는 회수하지 않는다. SECURITY DEFINER RPC·소유자 view·RLS OFF public 표 등의 우회 노출도 점검하고 해소 전 전체 차단 완료로 판정하지 않는다.

## 6. AI 요청 한도 / 072

### 6.1 DB 계약

- api_rate_limits: user_id uuid, bucket text, window_start timestamptz, used integer, reset_at timestamptz, updated_at timestamptz. PK (user_id,bucket), 현재 창만 보존.
- RLS ON·정책 0개. PUBLIC/anon/authenticated 테이블 권한 회수. 내부 공용 작업 예약 UUID를 지원하도록 users FK는 두지 않는다.
- `consume_rate_limit(p_user uuid,p_bucket text,p_limit int,p_window_seconds int)`는 allowed boolean, remaining int, reset timestamptz 한 행 반환. reset은 UTC 절대 시각.
- DB 시간·UTC epoch 정렬 고정 창. INSERT ON CONFLICT DO UPDATE의 행 잠금·조건으로 원자 소비한다. 초과 시 used 증가 없이 false/0, 창 변경 시 초기화.
- null·빈 bucket·비양수 limit/window는 22023. window 최대 86400초·bucket 길이 제한. user/bucket/limit는 서버에서만 결정한다.
- 동일 bucket은 단일 서버 설정 사용. 창 도중 설정 변경은 bucket 버전 변경 또는 다음 창부터 반영한다.
- SECURITY DEFINER·고정 search_path, PUBLIC/anon/authenticated EXECUTE 회수·service_role만 부여. 만료 7일 후 제한 배치 DELETE로 오래 쓰지 않은 행 정리.

### 6.2 공용 가드·실패 정책

`src/lib/http/rate-limit.ts`와 설정 모듈을 분리한다. 브라우저 변이는 withMutation → 기존 권한·입력 검사 → limiter → 첫 유료 호출/스트림 시작 순서다. wrapper는 인증 context를 전달한다.

초과 시 errorResponse(ApiError(...,429))에 Retry-After: max(1,ceil(reset-now)) 초 헤더를 붙인다. 표준 오류 본문 유지. DB/함수 장애는 **fail-closed 503**으로 provider·fallback 호출을 차단한다. 장애 때 무제한 우회를 허용하면 비용 방어 목적을 잃기 때문이다. 429 자동 재시도는 하지 않는다.

사용자당 ai:all 120회/시간과 기능 bucket 모두를 통과해야 한다. 순차 차감 중 뒤 bucket 거부·provider 실패에도 환불하지 않아 실패 요청 남용을 막는다. helper는 기능 요청을 중복 차감하지 않으며 실제 provider 호출은 별도 예산을 쓴다.

### 6.3 전수 호출 목록과 초기 한도

SDK 직접 호출과 lib/ai·generation·Gmail·laws 역참조를 추적한 목록이다. 한도는 측정치가 아닌 초기 제안이며 사용자/고정 창 기준이다. 모든 경로는 /api 아래다.

| bucket / 한도 | 경로·메서드 | 유료 호출 근거 |
| --- | --- | --- |
| ai:chat 20/10분 | POST /chat | SDK·질의 embedding |
| ai:summary 30/시간 | POST /search/summary | summarizeText |
| ai:generate 20/시간 | POST /generate, POST /documents AI 분기 | generation → generateForFormat·문서 생성·OCR |
| ai:fields 30/시간 | POST /generate/extract-fields | SDK 필드 추출 |
| ai:autofill 20/시간 | POST /autofill/analyze | SDK 분석 |
| ai:contract 10/시간 | POST /contract-risk/analyze, /contract-risk/[id]/suggest | SDK·OCR·embedding |
| ai:revision 20/시간 | POST /documents/[id]/apply-comments, /documents/[id]/diff/analyze | 댓글 반영·차이 분석 SDK |
| ai:translation 60/시간 | POST /meetings/translate, /gmail/translate | 번역 SDK |
| ai:memos 20/시간 | POST /memos/idea, /memos/proposal-report, /memos/graph/clusters | SDK·문서 생성·그룹명 생성 |
| ai:quality 20/시간 | POST /quality-check | 품질 검사 SDK |
| ai:todos 30/시간 | POST /todos/extract, /todos/from-idea | 할 일 추출 |
| ai:transcribe 6/시간 | POST /transcribe | STT·요약·문서 생성·할 일·후속 embedding |
| ai:ingest 30/시간 | POST /local-files/process, /files/process | OCR·embedding. files/process는 내부 인증 |
| ai:search 120/시간 | POST /search, /local-files/search | 질의 embedding. 키워드 전용 분기는 가드 생략 가능 |
| ai:embedding 120/시간 | POST /memos/[id]/embed, PATCH /documents/[id] 후속 작업 | generateEmbedding·scheduleDocumentEmbedding |
| ai:ocr 20/시간 | GET /files/[id]/preview, POST /templates/analyze | extractText의 스캔 PDF OCR |
| ai:expiry 30/시간 | POST /files/[id]/extract-expiry | extractExpiryFromText |
| ai:accounts 10/시간 | POST /bulk-transfer/extract | bulk-transfer/extract-accounts SDK/Vision |
| ai:gmail-sync 12/시간 | POST /gmail/sync, GET /cron/gmail-sync 사용자별 작업 | google/gmail-sync → OCR·embedding. 수동/cron 공유 |
| ai:reembed 2/시간 | POST /documents/embed-all | embedDocument 반복. 관리자·내부 모두 제한 |
| ai:law-seed 1/시간 | POST /laws/seed | laws/law-embedder. 서비스 키 인증 유지 |

자동 embedding 발생점: documents POST/PATCH, apply-comments, transcribe, memos/proposal-report, generation/save-markdown.ts, generation/context.ts. 예약 시 actor·예산 context를 전달하고 after 실행 직전 소비한다. 같은 요청에서 이미 통과한 ai:all·기능 quota는 context로 중복 차감하지 않고 후속 embedding/provider 예산만 확인한다. 한도/장애 시 후속 embedding만 건너뛰며 저장 응답은 유지한다.

GET preview는 인증·활성·파일 권한 후 OCR 직전 제한하고 mutation CSRF는 강제하지 않는다. cron/files/process/laws/seed/embed-all 내부 모드는 기존 비밀값 검증 후 DB에서 확인한 소유자·사용자를 사용한다. files/process는 소유자 필드 추가 조회가 필요하다. body의 userId는 믿지 않는다. 소유자 없는 공용 작업은 코드 상수 예약 UUID를 사용하며 요청마다 새 ID를 만들지 않는다.

유료 호출 없는 meetings/rooms, meetings/guest-room, autofill/generate, contract-risk/[id]/download는 제외한다. autofill/generate는 ZIP/XML 치환, contract-risk-report*는 보고서 렌더링이다. templates/analyze의 순수 구조 분석·cache hit·정적 변환도 quota를 쓰지 않는다.

### 6.4 반복 호출·입출력 상한

요청 수만 제한하면 청크·OCR·클러스터·seed 비용이 남는다. 실제 provider 호출 전 ai:provider 300회/사용자/시간을 소비하고 내부 예약 주체는 1000회/시간을 적용한다. ai:all·기능 bucket은 요청당 1회, provider bucket은 실제 시도당 1회다. SDK 내부 자동 재시도는 끄고 공용 wrapper에서 최대 1회만 재시도하며 매회 provider 예산을 소비한다.

초기 상한: source 파일 10개, cluster 이름 20개, embed-all 100문서/페이지, 일반 요청 provider 호출 20회(재시도 포함). ingestion 파일 20MB·텍스트 200000자·chunk 100개·embedding 배치 20개, STT 25MB·30분 이내로 제한하고 실제 포맷·provider 제약과 맞춰 검증한다. 초과는 413/422 또는 명시적 페이지 분할로 처리하고 조용히 잘라 성공시키지 않는다.

출력 token 상한·timeout도 적용한다. fallback은 provider 예산이 남을 때만 실행한다. 금액 보장이 아닌 호출 수·입출력 상한이며 거부율·사용량으로 초기 quota를 조정한다.

## 7. 사용자 목록

- GET /api/users 기본 is_active=true. 기존 부서·역할 필터·응답 구조 유지.
- includeInactive=1에서만 서버가 호출자의 활성·role=admin을 확인하고 필터 생략. 일반 사용자/manager 플래그는 403, 잘못된 값은 400. 관리자도 플래그 없으면 활성 목록.
- settings-page-shell의 loadUsers만 관리자 세션일 때 플래그를 붙인다. use-user-management는 별도 GET 대신 전달받은 loadUsers를 재호출하므로 토글·재활성화 후 목록 유지 확인.
- messages/page, AdminAttendancePanel, ShareLinkModal은 기본 URL 유지. 추가 소비처 src/hooks/use-work-ledger.ts도 기본 활성 목록을 쓰되 퇴사자의 과거 작성자 이름이 기록/join으로 유지되는지 확인한다.
- 캐시·열린 모달 갱신, 기존 채널 멤버·과거 작성자·근태 이력 보존. 최종 메시지 검증은 channel-members 활성 규칙 유지.
- users route가 500줄을 넘기 전에 query/map/플래그 검사를 src/lib/users로 분리한다. 개인정보 필드 전면 개편은 범위 밖.

## 8. 마이그레이션 운영 문서

후속 산출물은 `docs/02-design/features/security-hardening-1130.design.md`, `docs/operations/security-hardening-1130.md`와 070_delete_document_chain.sql, 071_active_user_rls.sql, 072_ai_rate_limits.sql이다. 각 migration에 사전·사후·롤백 절차를 연결한다. 아래 SQL은 **실행하지 않은 운영자용 시험 템플릿**이다.

함수·트리거는 CREATE OR REPLACE, 테이블·인덱스는 CREATE IF NOT EXISTS, 정책은 검증 후 CREATE/ALTER 사용. 신규 migration/runbook에 DROP 문을 넣지 않는다. 기존 정의·타입·소유자·ACL이 틀리면 IF NOT EXISTS로 지나가지 않고 중단한다.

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

## 9. 검증·완료 기준

새 테스트는 해당 수정을 제거하면 실패해야 한다. 문자열 검사만으로 완료 판정하지 않고 권한·원자성·경쟁은 PostgreSQL 통합 시험으로 검증한다.

| 영역 | 필수 회귀·실패 주입 |
| --- | --- |
| 삭제 권한 | 본인/타인/공유 편집자/관리자, 버전 ID·없는 ID, 각 잠금/결재 상태별 오류 |
| 참조·휴가 | 타인의 잠긴 parent/origin, 관리자 차단, 내부 잠긴 버전, draft 참조 상태 변경 경쟁, 휴가 상태별 차단 |
| 원자성 | todo 삭제 후 문서 삭제 실패 주입 시 둘 다 보존, 실패 시 Storage·감사 후처리 미호출 |
| 동시성 | 두 세션의 상신 선행/삭제 선행/미커밋 INSERT/버전 생성/참조 상태 변경/휴가 연결, 대기 후 재검사·교착 롤백 |
| RLS | 활성 자기 users 조회·기존 읽기/쓰기, 비활성 JWT 직접 접근 차단, 재귀 없음·InitPlan, service role·auth 정상 |
| 한도 DB | 동시 N요청에 정확히 limit개 허용, remaining 음수 없음, 창 경계·인자·ACL·정책 0 |
| AI 가드 | 429 헤더·표준 오류, RPC 장애 503·SDK 0호출, 공유 bucket, GET/internal/cron/after·반복 예산 |
| 사용자 목록 | 기본 활성, admin 플래그 전체, non-admin 403, 부서/역할 조합, 재활성화·선택·과거 작성자 |

후속 구현 필수 게이트: `node scripts/check-file-length.mjs`, `node scripts/check-csrf-guard.mjs --strict`, `npm test`(tsx --test), 관련 TypeScript 검사. src 파일은 500줄 이하로 분리한다. CSRF 예외를 우회 수단으로 추가하지 않고 기존 예외와 GET/internal 설계를 대조한다.

JWT·두 세션 재현은 unit test로 대체하지 않는다. 이번 문서 작성에서는 기능 테스트·운영 검증을 수행했다고 보고하지 않는다.

## 10. 실행 순서와 후속 산출물

1. P0/070: 삭제 RPC·오류·상신 실패 처리, 참조 잠금·원자성·경쟁 테스트, 운영 runbook.
2. P1/071: helper·동적 정책, 자기 조회·service role 회귀, 신규 표 누락 탐지.
3. P1/072: 원자 함수·가드·모든 호출 경로·provider 예산, 071의 정책 0개 예외 연결.
4. P2: 사용자 목록 플래그 권한·재조회·선택 회귀, users route 길이 유지/분리.
5. 구현·SQL별 운영 문서 검토, 자동 검사 통과, 커밋. 배포·운영 DDL은 실행하지 않음.

후속 산출물은 마이그레이션 070~072, 설계/운영 문서, API·공용 helper 변경, 실제 결함을 검출하는 테스트다. 초기 AI quota는 사용량에 따라 조정하되 검사 실패 시 우회하지 않는 정책과 문서 삭제 원자성은 유지한다.
