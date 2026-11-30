# CLIO 보안 강화 묶음 설계서 (security-hardening-1130)

> **역할**: 백엔드(Codex)와 프론트엔드(Claude)가 각자 구현할 때 따르는 **공용 계약서**.
> **기획서**: [security-hardening-1130.plan.md](../../01-plan/features/security-hardening-1130.plan.md) (2026-11-30, 브랜치 `feat/1130-backlog`)
> **작성일**: 2026-11-30 / **작성자**: 크로미 / **상태**: Draft
> **범위**: 설계·스펙만 담는다. 구현 코드·마이그레이션 실행·운영 DDL·배포는 이 문서의 범위가 아니다.
> **이전 내용**: 이 파일의 메모 고도화 설계(v7.4.0)는 기획서 교체 방침에 따라 대체한다. 원문은 Git `f75155e` 이력에 남아 있다.

---

## 0. 설계 전제 검증 (2026-11-30, 로컬 코드 기준)

기획서의 근거를 코드에서 다시 확인했다. ✅ = 이번에 코드로 직접 확인. ⚠️ = 운영 DB 접속이 필요해 아직 확인하지 못함(적용 전 점검 SQL로 확인).

| 전제 | 판정 | 근거 |
| --- | --- | --- |
| 문서 DELETE가 todo 삭제와 documents 삭제를 별도 요청으로 실행함 | ✅ | `src/app/api/documents/route.ts:368-379` |
| DELETE의 오류 응답이 `{ error }` 형태로 `success:false`를 빠뜨림 | ✅ | `src/app/api/documents/route.ts:308-397` |
| `documents/route.ts`가 400줄이라 RPC 로직을 더 넣으면 500줄 위험 | ✅ | `wc -l` 결과 400 |
| 잠금 참조 helper가 있으나 DELETE에서 호출하지 않음 | ✅ | `src/lib/documents/locked-references.ts:18`, DELETE 본문에 호출 없음 |
| todo_extractions.document_id에 FK가 없어 CASCADE가 작동하지 않음 | ✅ | `supabase/migrations/013_meeting_todos.sql:9` |
| 상신이 결재 INSERT → 단계 INSERT → 문서 UPDATE 순서이고, 마지막 UPDATE의 오류를 확인하지 않음 | ✅ | `src/app/api/approvals/route.ts:98-133` (`:120` UPDATE 결과 미확인) |
| `ApiError`에 응답 헤더를 붙일 수단이 없음(Retry-After 불가) | ✅ | `src/lib/http/api-error.ts:2-14` |
| `databaseError`가 SQLSTATE만 보고 DETAIL은 보지 않음 | ✅ | `src/lib/http/api-error.ts:15-50` |
| 기존 `54000 → 429` 매핑과 근태 전용 rate limit 테이블이 있음 | ✅ | `api-error.ts:42`, `045_attendance_leave.sql:120` (PK가 user_id 하나뿐이고 heartbeat 함수에 묶여 있음) |
| GET /api/users가 비활성 사용자를 걸러내지 않음 | ✅ | `src/app/api/users/route.ts:29-35` |
| 설정의 사용자 탭은 관리자만 볼 수 있음(includeInactive를 관리자 전용으로 해도 됨) | ✅ | `src/components/settings/settings-page-shell.tsx:163,211` |
| /api/users의 기본 목록을 쓰는 곳: messages, AdminAttendancePanel, ShareLinkModal, use-work-ledger, settings | ✅ | grep 결과 |
| files/process를 내부 비밀값으로 부르는 곳이 5곳 | ✅ | `files/route.ts:234`, `files/scrape:143`, `files/bulk-reprocess:101`, `files/[id]/reprocess:43`, `templates/route-helpers.ts:177` |
| files/process가 파일 소유자(uploaded_by)를 조회하지 않음 | ✅ | `src/app/api/files/process/route.ts:45` |
| 운영 PG 버전, FK 검증·지연 여부, RLS ON 테이블 목록, 정책 수, ACL, users 소유자·BYPASSRLS | ⚠️ | 기획서 §8.1 점검 SQL로 대장이 SQL Editor에서 확인 |
| 069·052 트리거가 마이그레이션 파일과 운영 정의에서 같음 | ⚠️ | 운영 `pg_get_functiondef`로 확인 |

**기획서 대비 보완 사항** (설계 중에 발견한 것. §7에 자세히 적음):
1. 재처리 경로(`files/[id]/reprocess`, `files/bulk-reprocess`)가 기획서 §6.3 목록에 없다. 이 경로들은 내부 호출로 files/process를 부르기 때문에, 관리자가 대량 재처리를 돌리면 **다른 파일 소유자의 ai:ingest 한도가 소진된다**.
2. 429 응답에 Retry-After를 붙이려면 `ApiError`에 헤더 확장이 필요하다.
3. 070의 SQLSTATE 23001은 DETAIL에 따라 메시지가 달라야 하는데, 지금의 `databaseError`로는 구분할 수 없다. 전용 매퍼를 둔다.

---

## 1. 아키텍처 및 파일 분리 계획

### 1.1 계층 구조

```
브라우저(components·hooks)
  └─ csrfFetch / fetch ─▶ app/api/** (route: 가드·입력 파싱·응답 조립만 담당)
                            ├─ lib/http/mutation-guard   (인증·출처·CSRF·활성 사용자)  ← 기존
                            ├─ lib/http/rate-limit        (AI 한도 가드)              ← 신규
                            ├─ lib/documents/delete-chain (삭제 RPC 호출·오류 매핑)    ← 신규
                            ├─ lib/approval/submit        (상신 결과 검증·보상)        ← 신규
                            └─ lib/users/list-users       (목록 쿼리·필터·매핑)        ← 신규
                                  └─ Supabase service role RPC
                                       ├─ delete_document_chain (070)
                                       ├─ current_user_is_active + RESTRICTIVE 정책 (071)
                                       └─ consume_rate_limit (072)
```

원칙은 다음과 같다.
- route 파일은 **가드 → 입력 검증 → lib 호출 → 응답**만 맡는다. 판정 로직은 lib와 DB 함수에 둔다.
- 권한의 최종 판정은 DB 함수가 한다. API의 사전 검사는 UX(빠른 안내)와 입력 정규화 용도로만 쓴다.
- 신규 모듈은 기존 표준을 따른다: `withMutation` / `withMutationOrInternal`, `ApiError`·`errorResponse`, `csrfFetch`, `filesBucket`·`removeUnreferencedBlobs`.

### 1.2 신규 파일 (담당 표기: **BE** = Codex, **FE** = Claude)

| 파일 | 담당 | 책임 | 예상 줄 수 |
| --- | --- | --- | --- |
| `supabase/migrations/070_delete_document_chain.sql` | BE | 삭제 RPC. 필요하면 상신 RPC 포함(§3.2 조건) | ~180 |
| `supabase/migrations/071_active_user_rls.sql` | BE | 활성 helper와 동적 RESTRICTIVE 정책 DO 블록 | ~120 |
| `supabase/migrations/072_ai_rate_limits.sql` | BE | 한도 테이블과 원자 소비 함수, 정리 함수 | ~90 |
| `src/lib/documents/delete-chain.ts` | BE | RPC 호출, SQLSTATE·DETAIL → ApiError 매핑, 결과 타입 | ~90 |
| `src/lib/documents/delete-chain.test.ts` | BE | 오류 매핑 단위 시험 | ~80 |
| `src/lib/approval/submit-guard.ts` | BE | 상신 FK 위반 409 매핑, 조건부 UPDATE 영향 행 검증, 보상 정리 | ~80 |
| `src/lib/http/rate-limit.ts` | BE | `enforceAiLimit()`, provider 예산 wrapper, 429/503 변환 | ~150 |
| `src/lib/http/rate-limit-config.ts` | BE | bucket·한도 상수(단일 출처), 예약 UUID, 입출력 상한 | ~80 |
| `src/lib/http/rate-limit.test.ts` | BE | Retry-After 계산, fail-closed, 중복 차감 방지 | ~120 |
| `src/lib/users/list-users.ts` | BE | 목록 쿼리·필터·includeInactive 권한 판정·행 매핑 | ~90 |
| `src/lib/users/list-users.test.ts` | BE | 플래그 파싱(400), 권한(403), 기본 활성 | ~60 |
| `docs/operations/security-hardening-1130.md` | BE | 070~072 적용 전·후·롤백 runbook (기획서 §8 SQL 이관) | — |

### 1.3 수정 파일

| 파일 | 현재 줄 수 | 담당 | 변경 | 변경 후 목표 |
| --- | --- | --- | --- | --- |
| `src/app/api/documents/route.ts` | 400 | BE | DELETE 본문을 `delete-chain.ts`로 옮기고 route에는 가드·파싱·후처리만 남김. AI 분기 POST에 한도 가드 | ≤ 380 (줄어야 함) |
| `src/app/api/approvals/route.ts` | 135 | BE | INSERT FK 위반 → 409, 조건부 UPDATE와 영향 행 1 확인, 실패 시 보상 | ≤ 170 |
| `src/lib/http/api-error.ts` | 61 | BE | `ApiError`에 선택 인자 `headers`·`code`를 추가하고 `errorResponse`가 반영 | ≤ 80 |
| `src/app/api/users/route.ts` | 406 | BE | GET 본문을 `list-users.ts`로 이동 | ≤ 380 |
| AI 경로 route 약 30개(§3.4) | 각각 | BE | `enforceAiLimit()` 한 줄 삽입(권한·입력 검사 뒤, 첫 유료 호출 전) | 각 파일 +2~5줄 |
| `src/app/api/files/process/route.ts` | 151 | BE | 내부 모드에서 `uploaded_by` 조회 → 소유자 예산 사용. 한도 초과 시 `status='error'` | ≤ 180 |
| `src/components/settings/settings-page-shell.tsx` | 313 | FE | 관리자일 때만 `loadUsers`가 `?includeInactive=1` 사용 | ≤ 320 |
| `src/components/documents/use-document-deletion.ts` | — | FE | 403/404/409/503 서버 메시지를 그대로 안내. 409에 "잠시 후 다시" 문구 | 소폭 |
| `src/components/files/use-file-bulk-actions.ts` | — | FE | 위와 같은 오류 안내(일괄 삭제는 건별 실패 집계) | 소폭 |

**500줄 규칙**: 400줄이 넘는 두 route(`documents` 400, `users` 406)는 이번 변경으로 **줄어야 한다**. 구현 후 `node scripts/check-file-length.mjs`가 통과해야 한다.

### 1.4 프론트엔드 영향 최소화 원칙

429 응답의 `error` 문자열에 **재시도 가능 시각을 사람이 읽을 수 있는 문장으로 넣는다**(예: "AI 요청 한도를 초과했습니다. 약 12분 후 다시 시도해 주세요."). 기존 클라이언트(`readJsonOk`, 각 컴포넌트의 `body.error` 표시)는 고치지 않아도 자동으로 올바른 안내를 보여준다. 30여 개 AI 화면을 하나씩 고치는 중복 작업을 피하려는 것이다. 클라이언트에서 따로 분기가 필요한 화면만 `code:'rate_limited'`와 `retryAfterSeconds`를 쓴다.

---

## 2. 데이터 모델

### 2.1 070 — `public.delete_document_chain`

```sql
-- 시그니처(최초 적용 전 확정 — OUT 타입은 CREATE OR REPLACE로 바꿀 수 없음)
create or replace function public.delete_document_chain(
  p_root uuid, p_actor uuid, p_actor_is_admin boolean
) returns table (id uuid, storage_path text)
language plpgsql security definer set search_path = public
-- VOLATILE(기본) 유지. 함수 안에서 set local lock_timeout = '5s'
```

| 항목 | 계약 |
| --- | --- |
| 체인 정의 | `id = p_root OR parent_id = p_root` (1단계 버전 구조). origin 후속 문서는 체인에 넣지 않는다 |
| 권한 | actor의 users 행이 있고 활성이어야 함. `p_actor_is_admin`이 실제 `role='admin'`과 다르면 42501. 관리자이거나 루트의 `created_by`여야 함 |
| 비관리자 차단 | 체인에 `in_approval/submitted/approved` 문서가 있거나 `pending/approved` 결재 건이 있으면 42501 `workflow_locked` |
| 관리자 포함 차단 | 체인을 parent_id/origin_document_id로 참조하는 잠금 문서가 있으면 23001 `locked_reference`. **체인 안의 잠긴 버전이 루트를 참조해도 409** |
| 휴가 | `leave_requests.document_id ∈ 체인`이면 상태와 무관하게 23001 `leave_linked` |
| 잠금 순서 | ① 루트 FOR UPDATE → ② 체인 행을 id 순서로 FOR UPDATE → ③ 체인을 참조하는 문서 전부(상태 무관)를 id 순서로 FOR UPDATE → ④ 체인의 approval_requests 전부(상태 무관)를 id 순서로 FOR UPDATE |
| 재검사 | 잠금을 잡은 뒤 **별도 SQL 문장**으로 상태·결재·잠금 참조·휴가 연결을 다시 검사. 잠금 전 조회나 CTE snapshot을 재사용하지 않는다 |
| 삭제 | `todo_extractions where document_id = any(chain)` → documents 자식 → 루트 순서. 실제 삭제한 행만 반환 |
| 예외 | 삼키지 않는다. 부분 성공을 반환하지 않는다 |
| 권한(ACL) | PUBLIC/anon/authenticated의 EXECUTE 회수. service_role에만 GRANT (065·067 패턴) |

**SQLSTATE·DETAIL 계약** (DETAIL 문자열은 그대로 고정. 메시지 본문을 파싱하지 않는다):

| SQLSTATE | DETAIL | HTTP | 사용자 메시지(초안) |
| --- | --- | --- | --- |
| 22023 | `invalid_argument` | 400 | 입력값을 확인해 주세요. |
| 42501 | `actor_inactive` | 403 | 활성 사용자만 요청할 수 있습니다. |
| 42501 | `not_owner` | 403 | 삭제 권한이 없습니다. |
| 42501 | `workflow_locked` | 403 | 결재 중이거나 승인된 문서는 관리자만 삭제할 수 있습니다. |
| P0002 | `document_not_found` | 404 | 문서를 찾을 수 없습니다. |
| 23001 | `locked_reference` | 409 | 결재 중이거나 승인된 다른 문서가 이 문서를 참조하고 있어 삭제할 수 없습니다. |
| 23001 | `leave_linked` | 409 | 휴가 신청에 연결된 문서는 삭제할 수 없습니다. |
| 23503 / 40P01 / 40001 / 55P03 | — | 409 | 다른 작업과 충돌했습니다. 잠시 후 다시 시도해 주세요. |
| 그 밖 | — | 503 | 일시적인 오류입니다. 잠시 후 다시 시도해 주세요. |

> ⚠️ supabase-js RPC 오류 객체에 `details` 필드가 오는지는 구현 첫 단계에서 실제 응답으로 확인한다. 오지 않으면 `RAISE ... USING DETAIL` 대신 `HINT`에 같은 키를 넣는 방식으로 바꾸고, 이 표의 키는 유지한다.

### 2.2 070 (조건부) — 상신 RPC

§3.2의 보상 방식이 동시 삭제·중복 상신 시험에서 **허위 성공을 남기면** `public.submit_document_approval(p_document uuid, p_actor uuid, p_steps jsonb)`를 070에 추가한다. 문서 FOR UPDATE, 결재·단계 INSERT, 상태 갱신을 한 트랜잭션으로 묶고 service_role 전용으로 둔다. 추가 여부는 BE가 시험 결과와 함께 보고하고, 대장 승인 후 확정한다.

### 2.3 071 — 활성 사용자 RLS

```sql
create or replace function public.current_user_is_active() returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select is_active from public.users where id = auth.uid()), false) is true $$;
-- PUBLIC/anon EXECUTE 회수, authenticated·service_role에 GRANT
```

- 대상: 운영 `pg_tables`에서 `schemaname='public' and rowsecurity` 인 **전체 테이블**. DO 블록이 `format('%I')`로 처리한다.
- 정책: `active_user_required AS RESTRICTIVE FOR ALL TO authenticated USING ((select public.current_user_is_active())) WITH CHECK ((select public.current_user_is_active()))`
- 같은 이름의 정책이 있으면 restrictive·ALL·authenticated 속성을 검증한다. 속성이 맞으면 ALTER POLICY로 조건만 복구하고, 다르면 **중단(RAISE)**한다. DROP은 쓰지 않는다.
- 예외: 072의 `api_rate_limits`만 정책 0개를 유지한다(누락 검사에서 이름으로 제외).
- 근태의 `attendance_rate_limits`(RLS ON, 정책 0)도 대상에 포함된다. 서버는 service role로 접근하므로 영향이 없다(시험으로 확인).
- users 테이블 소유자의 BYPASSRLS / FORCE RLS 여부는 ⚠️ 운영에서 확인한다. 자기 조회 재귀가 생기지 않는지도 확인한다.

### 2.4 072 — AI 요청 한도

```sql
create table if not exists public.api_rate_limits (
  user_id      uuid        not null,          -- users FK 없음(내부 예약 UUID 지원)
  bucket       text        not null check (char_length(bucket) between 1 and 64),
  window_start timestamptz not null,
  used         integer     not null check (used >= 0),
  reset_at     timestamptz not null,
  updated_at   timestamptz not null default now(),
  primary key (user_id, bucket)
);
-- RLS ON, 정책 0개, PUBLIC/anon/authenticated 테이블 권한 전부 회수

create or replace function public.consume_rate_limit(
  p_user uuid, p_bucket text, p_limit integer, p_window_seconds integer
) returns table (allowed boolean, remaining integer, reset timestamptz)
language plpgsql security definer set search_path = public;
-- 인자 오류(null, 빈 bucket, limit<=0, window<=0, window>86400) → 22023
-- 고정 창: window_start = to_timestamp(floor(epoch(now())/w)*w)  (UTC epoch 정렬, DB 시간)
-- INSERT ... ON CONFLICT DO UPDATE 한 문장으로 원자 소비. 초과 시 used를 늘리지 않고 (false, 0, reset)
-- service_role에만 EXECUTE

create or replace function public.purge_rate_limits() returns integer ...;
-- reset_at < now() - interval '7 days' 인 행을 1000건 단위로 삭제. service_role 전용
```

> 근태용 `attendance_rate_limits`(045)를 넓혀 쓰지 않는 이유: PK가 `user_id` 하나라 bucket을 표현할 수 없고, `attendance_heartbeat` 함수 안에 고정돼 있다. 바꾸면 근태 함수 재정의가 필요해 회귀 위험이 생긴다. 이번에는 범용 테이블을 새로 만들고 근태 쪽은 손대지 않는다. 두 테이블을 하나로 합치는 일은 별도 과제로 남긴다.

### 2.5 TypeScript 타입 (계약)

```ts
// src/lib/documents/delete-chain.ts
export type DeletedDocumentRow = { id: string; storage_path: string | null };
export type DeleteChainResult = { rootId: string; deletedIds: string[]; storagePaths: string[] };
export type DeleteChainDenyCode =
  | 'invalid_argument' | 'actor_inactive' | 'not_owner' | 'workflow_locked'
  | 'document_not_found' | 'locked_reference' | 'leave_linked' | 'conflict';

// src/lib/http/rate-limit-config.ts
export type AiBucket =
  | 'ai:chat' | 'ai:summary' | 'ai:generate' | 'ai:fields' | 'ai:autofill' | 'ai:contract'
  | 'ai:revision' | 'ai:translation' | 'ai:memos' | 'ai:quality' | 'ai:todos' | 'ai:transcribe'
  | 'ai:ingest' | 'ai:search' | 'ai:embedding' | 'ai:ocr' | 'ai:expiry' | 'ai:accounts'
  | 'ai:gmail-sync' | 'ai:reembed' | 'ai:law-seed' | 'ai:reprocess';
export type BucketLimit = { limit: number; windowSeconds: number };
export const AI_ALL: BucketLimit;            // 120 / 3600
export const AI_PROVIDER_USER: BucketLimit;  // 300 / 3600
export const AI_PROVIDER_INTERNAL: BucketLimit; // 1000 / 3600
export const AI_BUCKETS: Record<AiBucket, BucketLimit>;
export const INTERNAL_ACTOR_ID: string;      // 코드 상수 예약 UUID(요청마다 새로 만들지 않음)

// src/lib/http/rate-limit.ts
export type AiBudgetContext = { actorId: string; internal: boolean; featureCharged: boolean };
export function enforceAiLimit(admin: SupabaseClient, actorId: string, bucket: AiBucket,
  opts?: { internal?: boolean }): Promise<AiBudgetContext>;   // 초과 → throw ApiError(429), 장애 → throw ApiError(503)
export function withProviderBudget<T>(admin: SupabaseClient, ctx: AiBudgetContext,
  call: () => Promise<T>): Promise<T>;                         // 실제 provider 호출 1회마다 소비, 최대 1회 재시도

// src/lib/http/api-error.ts (확장)
export class ApiError extends Error {
  constructor(message: string, status?: number, extra?: { code?: string; headers?: Record<string, string>; data?: Record<string, unknown> });
}

// src/lib/users/list-users.ts
export type ListUsersQuery = { departmentId?: string; role?: string; includeInactive: boolean };
export function parseListUsersQuery(sp: URLSearchParams): ListUsersQuery; // 잘못된 플래그 → ApiError(400)
```

---

## 3. API 스펙

공통 규칙:
- 실패 응답 본문은 `{ success: false, error: string, code?: string }`. 알 수 없는 오류는 **503**(`errorResponse` 표준).
- 변이(POST/PUT/PATCH/DELETE)는 `withMutation`(인증·출처·CSRF·활성)을 거친다. 클라이언트는 `csrfFetch`를 쓴다.
- 브라우저가 보낸 actor·admin·userId 값은 쓰지 않는다. 서버가 세션과 DB에서 결정한다.

### 3.1 DELETE /api/documents

| 항목 | 내용 |
| --- | --- |
| 인증 | 필요 — `withMutation`(CSRF 포함) |
| Query | `id` (uuid, 필수). 버전 ID를 넣으면 서버가 루트로 정규화한다 |
| Body | 없음 |
| 처리 | ① UUID 형식 검사(400) → ② `getUserRoleInfo`로 관리자 여부 확인 → ③ 루트 정규화(service role로 `id, parent_id` 조회. 없으면 404) → ④ `deleteDocumentChain(admin, rootId, userId, isAdmin)` RPC → ⑤ 반환 경로로 `removeUnreferencedBlobs` → ⑥ 감사 로그 |
| 성공 200 | `{ success: true, deletedIds: string[], rootId: string }` (기존 형태 유지) |
| 실패 | 400 입력 / 401 미인증 / 403 `workflow_locked`·`not_owner`·`actor_inactive`·CSRF / 404 / 409 `locked_reference`·`leave_linked`·`conflict` / 503 — 본문에 `code` 키(§2.1 DETAIL) 포함 |
| 불변식 | 최종 판정과 DB 삭제는 RPC만 한다. 기존 `checkDocumentDeletion`·휴가 사전 조회·분리 DELETE는 route에서 **제거**한다(이중 판정이 서로 어긋나는 것 방지). Storage·감사 로그 후처리가 실패해도 이미 성공한 삭제는 200을 유지하고, 실패는 서버 로그로만 남긴다 |

### 3.2 POST /api/approvals (보완)

| 항목 | 내용 |
| --- | --- |
| 인증 | 필요 — `withMutation` |
| Body | `{ documentId: uuid }` (기존과 같음) |
| 변경 | ① 결재 INSERT에서 23503(문서가 동시에 삭제됨) → **409** "문서가 삭제되어 상신할 수 없습니다." ② 문서 UPDATE를 `.update({status:'in_approval'}).eq('id',documentId).not('status','in',(잠금 상태))`로 조건부 실행하고 `select('id')`로 **영향 행이 1인지 확인** ③ ②가 실패하거나 0행이면 자신이 만든 approval_steps·approval_requests를 보상 삭제하고 409. 알림은 보내지 않는다 |
| 성공 200 | `{ success: true, requestId: string, line: ApprovalLineStep[] }` (기존 형태 유지) |
| 실패 | 400 / 401 / 403 / 404 / 409(중복·잠금·삭제 경쟁) / 503 |
| 휴가 상신 | `submitLeaveApproval`(leave_submit 단일 트랜잭션)은 그대로 둔다 |

### 3.3 GET /api/users

| 항목 | 내용 |
| --- | --- |
| 인증 | 필요 — 세션(`getAuthUserId`). GET이라 CSRF는 받지 않는다 |
| Query | `department_id?` (기존), `role?` (기존), `includeInactive?` — 허용 값은 `1`만. 그 밖의 값(`true`, `0`, 빈 문자열 등)은 **400** |
| 처리 | 플래그가 없으면 `is_active = true` 필터. 플래그가 `1`이면 호출자의 활성·`role='admin'`을 서버에서 확인한 뒤 필터를 생략. manager와 일반 사용자는 **403** |
| 성공 200 | 기존 응답 구조를 그대로 유지(행 매핑 필드 변경 없음) |
| 실패 | 400 플래그 / 401 / 403 / 503(조회 실패. 기존 500을 표준 503으로 바꿈) |
| 소비처 | settings(관리자)만 플래그를 붙인다. messages, AdminAttendancePanel, ShareLinkModal, use-work-ledger는 기본 URL을 유지한다 |

### 3.4 AI 경로 공통 한도 계약

**적용 순서(모든 AI 경로 공통)**: 가드(`withMutation` / 세션 / 내부 비밀값) → 기존 권한·입력 검사 → `enforceAiLimit(ai:all → 기능 bucket)` → 첫 유료 호출(또는 스트림 시작).

| 응답 | 조건 | 본문 | 헤더 |
| --- | --- | --- | --- |
| 429 | ai:all, 기능 bucket, provider 예산 중 하나라도 초과 | `{ success:false, error:"AI 요청 한도를 초과했습니다. 약 N분 후 다시 시도해 주세요.", code:"rate_limited", retryAfterSeconds:number }` | `Retry-After: max(1, ceil(reset - now))` |
| 503 | `consume_rate_limit` RPC 실패(DB 장애·권한 회수) | `{ success:false, error:"AI 기능을 일시적으로 사용할 수 없습니다." }` | — |

- **fail-closed**: 한도를 확인할 수 없으면 provider와 fallback을 호출하지 않는다.
- 이미 쓴 한도는 돌려주지 않는다. 뒤 bucket에서 거부되거나 provider가 실패해도 마찬가지다. 서버가 429를 자동으로 재시도하지도 않는다.
- SSE 경로(`/chat`, `/memos/idea` 등)는 **스트림을 열기 전에** 한도를 검사해 일반 JSON 429를 돌려준다.
- provider 예산(`ai:provider`)은 실제 SDK 호출 1회마다 소비한다. SDK 내부 자동 재시도는 끄고(`maxRetries: 0`), wrapper에서 최대 1회만 재시도하며 재시도도 예산을 쓴다.

| bucket / 한도 | 메서드 경로 | 인증 | 비고 |
| --- | --- | --- | --- |
| ai:chat 20/10분 | POST /api/chat | withMutation | SSE 열기 전 검사 |
| ai:summary 30/h | POST /api/search/summary | withMutation | |
| ai:generate 20/h | POST /api/generate, POST /api/documents(AI 분기) | withMutation | AI가 없는 단순 생성 분기에는 적용하지 않음 |
| ai:fields 30/h | POST /api/generate/extract-fields | withMutation | |
| ai:autofill 20/h | POST /api/autofill/analyze | withMutation | autofill/generate는 제외(ZIP 치환) |
| ai:contract 10/h | POST /api/contract-risk/analyze, POST /api/contract-risk/[id]/suggest | withMutation | |
| ai:revision 20/h | POST /api/documents/[id]/apply-comments, POST /api/documents/[id]/diff/analyze | withMutation | |
| ai:translation 60/h | POST /api/meetings/translate, POST /api/gmail/translate | withMutation | |
| ai:memos 20/h | POST /api/memos/idea, /memos/proposal-report, /memos/graph/clusters | withMutation | clusters는 이름 20개 상한 |
| ai:quality 20/h | POST /api/quality-check | withMutation | |
| ai:todos 30/h | POST /api/todos/extract, /todos/from-idea | withMutation | |
| ai:transcribe 6/h | POST /api/transcribe | withMutation | 25MB·30분 상한 |
| ai:ingest 30/h | POST /api/local-files/process, POST /api/files/process | withMutation / 내부 비밀값 | 내부 모드는 `files.uploaded_by`를 actor로 사용 |
| ai:search 120/h | POST /api/search, /local-files/search | withMutation | 키워드 전용 분기는 검사하지 않음 |
| ai:embedding 120/h | POST /api/memos/[id]/embed, PATCH /api/documents/[id] 후속 | withMutation | 후속 embedding이 한도에 걸리면 건너뛰고 저장 응답은 유지 |
| ai:ocr 20/h | GET /api/files/[id]/preview, POST /api/templates/analyze | 세션 / withMutation | 스캔 PDF OCR 직전에만 검사. cache hit·구조 분석은 제외 |
| ai:expiry 30/h | POST /api/files/[id]/extract-expiry | withMutationOrInternal | |
| ai:accounts 10/h | POST /api/bulk-transfer/extract | withMutation | |
| ai:gmail-sync 12/h | POST /api/gmail/sync, GET /api/cron/gmail-sync(사용자별) | withMutation / cron 비밀값 | 수동과 cron이 같은 bucket 사용 |
| ai:reembed 2/h | POST /api/documents/embed-all | 관리자 / 내부 | 100문서/페이지 |
| ai:law-seed 1/h | POST /api/laws/seed | service key | actor = INTERNAL_ACTOR_ID |
| **ai:reprocess 5/h** (보완) | POST /api/files/[id]/reprocess, POST /api/files/bulk-reprocess | withMutation | **요청자에게 차감**. bulk는 요청당 50파일 상한. 하위 files/process 내부 호출은 provider 예산만 소비(§7-1) |

---

## 4. 구현 순서 (백엔드 → UI)

기획서 §10의 우선순위를 그대로 따른다. **P0가 끝나기 전에 P1을 시작하지 않는다.**

| 단계 | 담당 | 작업 | 완료 조건 |
| --- | --- | --- | --- |
| B0 | BE | `api-error.ts`에 `code`·`headers` 확장. 기존 호출부는 바뀌지 않음(선택 인자) | 기존 테스트 통과 |
| B1 (P0) | BE | 070 SQL, `delete-chain.ts`, DELETE route 교체, 상신 보완(`submit-guard.ts`) | 단위 시험과 PG 통합 시험(권한·원자성·두 세션 경쟁) 통과. route 400줄 이하 |
| B2 (P1) | BE | 071 SQL(DO 블록과 누락 탐지 SQL) | claim별 활성·비활성·없음·관리자 회귀, service role 정상 |
| B3 (P1) | BE | 072 SQL, `rate-limit-config.ts`, `rate-limit.ts`, 그다음 §3.4 전 경로에 가드 삽입, files/process 소유자 조회, after() embedding 예산 전달 | 동시 N요청에서 정확히 limit개 허용. RPC 장애 시 SDK 0회 호출 |
| B4 (P2) | BE | `list-users.ts`, users GET 교체 | 플래그 400/403, 기본 활성 |
| B5 | BE | runbook `docs/operations/security-hardening-1130.md` | 기획서 §8 SQL 이관과 fixture 안내 |
| F1 | FE | 문서 삭제 훅 2곳의 오류 안내(서버 `error` 표시, 409 재시도 안내, 일괄 삭제 실패 건수 집계) | B1의 응답 계약에 맞춰 동작 |
| F2 | FE | settings `loadUsers`에서 관리자만 `?includeInactive=1`. 토글·재활성화 후 목록 유지 확인 | B4 이후 |
| F3 | FE | 429 문구 노출 점검: 서버 메시지를 그대로 보여주는지 SSE 화면(chat, memos/idea)과 업로드 상태 표시에서 확인. 버리는 화면만 수정 | B3 이후 |
| G | 공통 | `node scripts/check-file-length.mjs`, `node scripts/check-csrf-guard.mjs --strict`, `npm test`, `tsc --noEmit` | 모두 통과 후 커밋. **배포·운영 DDL은 실행하지 않음**(대장이 SQL Editor로 실행) |

FE는 B 단계의 응답 계약(§3)만 의존한다. 같은 계약이면 BE 구현과 병렬로 진행해도 된다.

---

## 5. 절대규칙 준수 체크리스트

| # | 원칙 | 이 설계의 준수 방법 | 검증 |
| --- | --- | --- | --- |
| 1 | 500줄 제한 | 400줄 이상인 route 2개는 로직을 lib로 빼서 줄인다. 신규 파일은 각각 200줄 이하 | `check-file-length.mjs` |
| 2 | 단일 책임 | route = 가드·파싱·응답 / lib = 판정·매핑 / DB 함수 = 최종 권한·원자성 / 컴포넌트 훅 = 표시. 한도 상수는 config 한 곳에 | 리뷰 |
| 3 | 서버 검증·보안 | actor·admin을 서버가 결정. DB 함수가 권한을 재검사. SECURITY DEFINER에 고정 search_path. service_role 전용 GRANT. CSRF 예외를 새로 추가하지 않음. fail-closed. 비활성 JWT를 RLS로 차단. 비밀값은 env에서만 읽음 | `check-csrf-guard --strict`, ACL 점검 SQL |
| 4 | 성능 | 삭제는 RPC 1회(기존 5회 이상 왕복 → 1회). 한도 검사는 요청당 bucket 2회와 provider 호출당 1회. RLS helper는 `(select ...)`로 감싸 InitPlan 평가. 한도 테이블은 PK 조회만. 7일 경과 행 배치 정리 | EXPLAIN, 부하 시험 |
| 5 | 폴더 분리 | `lib/documents`, `lib/approval`, `lib/http`, `lib/users`, `supabase/migrations`, `components/*/use-*.ts` | 리뷰 |

**견고성 4문 (구현 완료 전 자문)**

| 관점 | 확인 항목 |
| --- | --- |
| 규모 | 버전 100개 체인 삭제 시 잠금 시간. 동시 요청 50개에서 한도 정확성. bulk-reprocess 50파일 상한. 한도 테이블 행 수 증가와 정리 |
| 수명주기 | 삭제된 문서의 Storage blob 정리(기존 `removeUnreferencedBlobs` 유지). 한도 행 정리 함수. 상신 실패 시 결재·단계 보상 정리 |
| 비정상 경로 | 동시 상신과 삭제, 교착(40P01), 한도 RPC 장애, 비활성 토큰 재사용, 버전 ID·없는 ID 입력, 일괄 삭제 중 일부 실패, 내부 호출의 userId 위조 |
| 적대적 검토 | 070~072와 rate-limit 가드는 구현 후 **병렬 코드리뷰 에이전트로 반증 검토**(필수: 보안·데이터·마이그레이션) |

**운영 검증 (로컬 ≠ 운영)**: 070~072는 운영 DB에서 기획서 §8의 전·후 SQL 결과로 확인한다. 비활성 계정 차단은 실제 계정으로 스테이징 PostgREST에서 재현한다. 로컬 테스트 통과만으로 완료를 선언하지 않는다.

---

## 6. 범위 밖

- 개인정보 필드 전면 개편, users 응답 필드 축소
- 근태 `attendance_rate_limits`를 범용 한도 테이블로 통합하는 일
- 금액 기반 AI 예산(이번 범위는 호출 수와 입출력 상한)
- event trigger를 이용한 신규 테이블 자동 RLS 보호

## 7. 기획서 보완 사항 (대장 확인 필요)

1. **재처리 경로의 한도 주체** — ✅ `files/[id]/reprocess`와 `files/bulk-reprocess`는 내부 비밀값으로 files/process를 호출한다. 기획서대로 files/process 내부 모드가 파일 소유자의 ai:ingest를 차감하면, 관리자의 대량 재처리가 **다른 사용자의 업로드 한도를 소진**한다. 설계안: 재처리 진입점에서 요청자의 `ai:reprocess`(5/h, bulk는 요청당 50파일)를 차감한다. 이 재처리에서 비롯된 내부 호출은 ai:ingest를 건너뛰고 provider 예산만 쓴다. 내부 호출에 재처리 표시를 전달하는 방법(예: 내부 헤더)은 내부 비밀값 검증을 통과한 요청에서만 신뢰한다. 탈락안: (a) 소유자에게 차감 — 다른 사용자의 한도를 소진시키므로 탈락. (b) 한도 없음 — 대량 비용 방어 목적에 어긋나므로 탈락.
2. **업로드 처리 중 한도 초과** — files/process는 `after()`로 비동기 실행되므로 429를 사용자가 직접 받지 못한다. 한도 초과 시 기존 `files.status='error'`로 표시하고 사유를 서버 로그에 남긴다. 사용자는 재처리로 복구한다(조용히 성공 처리 금지).
3. **070 오류 구분 키 전달** — supabase-js가 `details`를 넘겨주는지 ⚠️ 미확인. B1 첫 단계에서 확인하고, 안 되면 HINT로 대체한다(§2.1).

---

## 부록 — 구현 반영 사항 (2026-11-30, 갭분석 G-1 및 후속 수정)

교차수정·독립 리뷰 반영으로 생기거나 바뀐 계약. 구현과 운영 절차서(`supabase/operations/security-hardening-1130.md`)가 기준이다.

- **073** `replace_file_chunks`·`replace_local_file_chunks` — 청크 교체 원자화(선삭제 후 실패 시 색인 소실 방지). `replace_local_file_chunks` 는 사용자 세션 실행 허용(SECURITY INVOKER, 설계)
- **070 `submit_document_approval`** — 상신을 한 트랜잭션(문서 잠금·결재 건·단계·상태). 보상 RPC 제거. 거부 사유 DETAIL(`workflow_locked`·`leave_linkage_required`·`not_owner`·`actor_inactive`·`document_not_found`·`invalid_approval_line`·`invalid_argument`) → `lib/approval/submit-guard.ts` 문구 매핑. 076 이 같은 함수를 양식명 판정 규칙으로 다시 정의
- **AI 한도** — bucket `ai:provider:internal` 추가, 삭제 오류 code `linked_resource`(23503)·`unavailable`, `contract-risk/[id]/apply` 는 예비 scope `ai:ocr`, 전역 입력·출력·timeout 상한 제거. Gmail 동기화는 새 메일이 있을 때만 차감, 재인덱싱은 색인 삭제 전 차감, 청크 실패 시 색인 행 되돌림
- **074 users 칼럼 권한** — 일반 사용자 조회 불가: phone·address·resident_no·hire_date·account_lock_hash·memo_lock_hash. 앱 노출 규칙 단일 출처 `lib/users/user-columns.ts`(로그인·내 정보 같은 필드, 개인정보는 관리자 응답·본인 프로필만, 잠금 해시는 어떤 응답에도 없음)
- **잠금 fail-closed** — 계정관리 잠금 해시는 서버 권한 조회, 조회 실패·행 없음은 423. 메모 잠금 검증 실패는 503
- **075** 대량이체 장부 FK RESTRICT + 영구 삭제 전 확인에 장부 5개 테이블
- **적용 순서** 070~073(+075) → 앱 배포 → 074, 롤백은 074 먼저. 리허설 SQL 은 단정(assert)형
- **알려진 잔여** — 071 은 적용 시점의 RLS 테이블에만 정책을 붙인다. 이후 새로 RLS 를 켜는 테이블 마이그레이션에는 `active_user_required` 정책을 함께 넣어야 한다(누락 점검 SQL: 절차서·리허설 확인 2)
