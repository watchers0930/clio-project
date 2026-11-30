# 주간업무 작업 올리기(weekly-autolog) — 백엔드 교차검수

작성 2026-12-01 · 검수자: Claude(크로미) · 대상: Codex 백엔드 구현분(커밋 안 된 변경)
기준: `docs/02-design/features/deploy-worklog.design.md` v4 + 플랫폼 5대 원칙
범위: `src/app/api/{mcp,autolog/**,settings/api-tokens/**,cron/autolog-*}`, `src/lib/{autolog,mcp,tokens}/**`, `src/lib/http/{token-guard,bounded-body}.ts`, `src/types/autolog.ts`, `supabase/migrations/079_weekly_autolog.sql`, `supabase/tests/weekly-autolog.mjs`, 수정 파일(`create-notification.ts`, `user-activation.ts`)

---

## 0. 직접 실행한 검증 (✅ 직접확인 / ⚠️ 미검증)

| 항목 | 결과 |
|---|---|
| ✅ 단위 테스트(autolog·mcp·token-guard·user-activation) `tsx --test` | 13/13 통과 |
| ✅ PGlite 하네스 `supabase/tests/weekly-autolog.mjs`(다른 저장소의 pglite 경로 지정) | 전 단언 통과 |
| ✅ **CSRF 게이트 `node scripts/check-csrf-guard.mjs --strict`** | **exit 1 — `미보호 POST /api/mcp` 로 빌드 차단** |
| ✅ `vercel.json` cron | 새 cron 2개 **미등록**(기존 3개만) |
| ✅ 새 API 라우트의 프론트 호출 | 9개 경로 모두 hooks/components 에서 호출(dead endpoint 없음) |
| ✅ 인증 없는 변이 핸들러 | 없음(쿠키 변이 = `withMutation`, MCP = `withPersonalToken`, cron = GET+`CRON_SECRET`) |
| ✅ 문서 삭제 방식 | `delete_document_chain` 실삭제 → `autolog_weeks.document_id on delete set null` 이 실제로 동작함 |
| ⚠️ 운영 `documents` 칼럼·트리거(F11) | 하네스는 칼럼을 직접 만들어 씀 — 운영 칼럼 목록과 대조는 안 됨(079 헤더의 사전 확인 SQL 로 운영에서 확인 필요) |
| ⚠️ `tsc`·`next build` | 이번 검수에서 미실행(위 CSRF 게이트가 prebuild 에서 먼저 실패함) |

---

## 1. 지적 사항

### [HIGH] H1. `/api/mcp` 가 CSRF 게이트를 통과하지 못해 빌드가 막힘
- **파일**: `scripts/csrf-guard-scan.mjs:17-23`(미수정), `src/app/api/mcp/route.ts:6-8`
- **문제**: 설계 §4.1·D7 은 `GUARD_MODULES.withPersonalToken = "@/lib/http/token-guard"` 등록과 "토큰 가드는 `POST /api/mcp` 만 허용" 목록을 요구함. 스캐너가 수정되지 않아 `prebuild`(`check-csrf-guard.mjs --strict`)가 **exit 1** 로 끝남 → 배포 자체가 불가능. 079 헤더 7-9행에 "허용 경로 밖이라 못 고침"이라고 적혀 있지만 이 작업에 꼭 필요한 변경임.
- **수정 제안**: `GUARD_MODULES` 에 `withPersonalToken: "@/lib/http/token-guard"` 를 추가하고, `SAME_ORIGIN_ONLY_ROUTES` 와 같은 방식으로 `PERSONAL_TOKEN_ROUTES = new Set(["POST /api/mcp"])` 를 둠. 목록 밖에서 `withPersonalToken` 을 쓰면 `unprotected` 로 판정하게 하고, `csrf-guard-scan.test.mjs` 에 "허용 경로는 통과 / 다른 경로는 실패" 시험 2건 추가. 예외 JSON(`csrf-exempt-routes.json`)에 넣는 방식은 쓰지 말 것(모두 면제되는 우회로가 됨).

### [HIGH] H2. 매일 정리·17시 알림 cron 이 등록되지 않음 → 설계의 핵심 안전장치가 동작하지 않음
- **파일**: `vercel.json`(미수정), `src/app/api/cron/autolog-daily/route.ts`, `src/app/api/cron/autolog-reminder/route.ts`
- **문제**: 라우트는 있지만 cron 일정이 없음. 그 결과 ① 결재 중이라 대기한 항목이 반려 뒤에도 반영되지 않음(사용자가 다시 올리기 전까지) ② 열린 편집기 저장으로 덮여 빠진 행 감지(H3 리뷰 대응, D4)가 동작하지 않음 ③ 4주 넘은 대기 항목 마감·임베딩이 안 됨 ④ 17시 알림 없음. 설계 §10·§12 표의 `vercel.json` 행과 어긋남.
- **수정 제안**: `vercel.json` `crons` 에 `{ "path": "/api/cron/autolog-daily", "schedule": "10 15 * * *" }`, `{ "path": "/api/cron/autolog-reminder", "schedule": "0 8 * * 1-5" }` 추가(079 헤더 10-11행과 같은 값). 배포 후 Vercel Cron Jobs 화면에서 2개가 보이는지 확인하고, 운영 `CRON_SECRET` 이 production 에 있는지도 확인(없으면 `cron-auth.ts:5` 가 401 만 반환해 조용히 실패함).

### [MED] M1. 매일 정리 작업이 오류를 기록 없이 삼킴
- **파일**: `src/lib/autolog/daily-reconcile.ts:23-24`, `:40`
- **문제**: `catch { failed++; }` — 어떤 사용자·주가 왜 실패했는지 로그가 없음. 응답 JSON 의 `failed` 숫자는 cron 이라 아무도 보지 않음. 절대규칙 0-5 의 "실패를 빈 catch 로 은폐" 유형과 같음. 문서 반영이 매일 실패해도 알 길이 없음.
- **수정 제안**: `console.error('[autolog-daily] sync', { userId, start, message })`(토큰·본문 내용은 남기지 않음)를 남기고, `failed > 0` 이면 응답 상태 500 으로 돌려 Vercel cron 로그에 실패로 표시되게 함.

### [MED] M2. 다른 주의 자동 행을 "삭제된 항목"으로 오판해 지울 수 있음
- **파일**: `src/lib/autolog/rows.ts:17-21`
- **문제**: `known` 은 **이번 주 항목**의 id 앞 8자만 담음. 반영 대상 문서에 다른 주의 `[자동#…]` 표시가 붙은 행이 있으면(예: 사용자가 지난주 자동 문서 행을 복사해 이번 주 직접 쓴 주간업무에 붙이고 `/api/autolog/target` 으로 그 문서를 반영 대상으로 지정) 해시가 일치하는 한 **사람이 일부러 넣은 행이 조용히 삭제됨**. 설계 D4 "표시 있음·항목 없음(삭제됨) → 해시 일치면 행 제거"가 '다른 주 항목'을 고려하지 않은 빈틈. ⚠️ 복사·붙여넣기 외의 문서 복제 기능이 있는지는 확인 못 함 — 손으로 붙여넣는 경로만으로도 발생 가능.
- **수정 제안**: "삭제됨" 판정을 "이번 주 목록에 없음"이 아니라 "**이 사용자의 항목 테이블 어디에도 없음**"으로 바꿈. syncWeek 에서 표시 id 앞 8자 목록을 모아 `autolog_items` 에 `id::text like 'xxxxxxxx%'` 로 한 번에 조회(또는 RPC 에서 판정)해서 다른 주 항목이면 건드리지 않음. 단위 테스트에 "다른 주 표시 행은 남는다" 추가.

### [MED] M3. 새 버전 판정 쿼리가 인덱스를 못 타 반영 때마다 `documents` 전체를 훑음
- **파일**: `supabase/migrations/079_weekly_autolog.sql:105-106`
- **문제**: `coalesce(n.parent_id,n.id)=coalesce(d.parent_id,d.id)` 는 식(expression) 비교라 `idx_documents_parent_id`·PK 를 쓰지 못함 → `documents` 순차 스캔. 이 쿼리는 문서 행 잠금(`for update`)과 주 advisory lock 을 잡은 채 실행되므로 문서가 많아질수록 잠금 시간이 늘어남(규모 4문 1번).
- **수정 제안**: `root := coalesce(d.parent_id, d.id)` 를 변수로 받고 `where (n.id = root or n.parent_id = root) and n.id <> d.id and (...)` 로 바꿈(두 인덱스 사용). 하네스의 new_version 단언은 그대로 통과해야 함.

### [LOW] L1. 비활성화 시 토큰 폐기 실패가 사용자 수정 API 전체를 예외로 끝냄
- **파일**: `src/lib/users/user-activation.ts:25-28`, `src/lib/tokens/personal-tokens.ts:34-38`
- **문제**: `revokeUserTokens` 는 `dbCheck` 로 예외를 던짐. Auth 차단은 이미 성공한 뒤라 사용자는 비활성화됐는데, 호출부 `users/route.ts:238` 에서 예외가 올라가 관리자에게 실패로 보이고 그 뒤의 비밀번호·이메일 동기화(`:243-`)가 건너뛰어짐. 토큰 가드가 매 요청 `is_active` 를 확인하므로(`token-guard.ts:18-20`) 보안 영향은 없음.
- **수정 제안**: `syncAuthBanOrRevert` 안에서 `try { await revokeUserTokens(...) } catch (e) { console.error(...) }` 로 처리(1차 방어는 가드라는 설계 §12 설명과 일치). 단위 테스트에 "폐기 실패여도 true 반환" 추가.

### [LOW] L2. 4주 넘은 `deleting` 항목을 `dismissed` 로 바꿔 자동 행이 문서에 영원히 남음
- **파일**: `src/lib/autolog/daily-reconcile.ts:14-16`
- **문제**: 삭제 대기(`deleting`)를 마감하면 항목은 남고 문서 행도 남음 → 사용자가 지운 작업이 그 주 문서에 계속 보임. 이 갱신은 주 advisory lock 도 거치지 않음.
- **수정 제안**: 마감 대상을 `pending` 만으로 줄이거나, `deleting` 은 별도 상태(`pending_reason='week_dismissed'` 유지)로 두고 화면에 "문서에서 직접 지워 주세요" 안내. 갱신은 `autolog_defer_items` 같은 RPC 로 잠금 아래에서.

### [LOW] L3. MCP 쪽 `task_key` 가 `d-` 로 시작하면 대시보드 항목을 덮어씀
- **파일**: `src/lib/autolog/items-service.ts:22`, `src/lib/mcp/tools.ts:19`
- **문제**: 설계 D2 는 "대시보드 키는 `d-` 접두어로 AI 키와 섞이지 않음"인데, MCP 입력은 `d-` 접두어를 막지 않음 → AI 가 `d-회의` 같은 키를 지으면 같은 날 대시보드 항목이 갱신됨. 또 대시보드에서 기호만 있는 제목(`!!!`)은 `normalizeKey` 결과가 빈 문자열이라 키가 모두 `d-` 하나로 모여 서로 덮어씀.
- **수정 제안**: MCP 경로에서 `task_key.startsWith('d-')` 면 400. 대시보드 키 정규화 결과가 비면 `d-` + 짧은 무작위값(또는 제목 해시 8자) 사용.

### [LOW] L4. MCP 읽기(`autolog_list`)·토큰 발급에 요청 한도가 없음
- **파일**: `src/lib/mcp/tools.ts:15-17`, `src/lib/tokens/personal-tokens.ts:15-26`
- **문제**: 쓰기는 `autolog:write` 120/시간이지만 목록 조회는 토큰만 있으면 무제한 DB 조회(최대 620행 + RPC). 토큰 발급·폐기를 반복하면 감사·알림 행이 무제한 쌓임(활성 5개 상한만 있음).
- **수정 제안**: `autolog_list` 에 `consumeBudget(admin, userId, 'autolog:read', {limit: 600, windowSeconds: 3600})`, 토큰 발급에 `'pat:create'` 20/일 정도 한도.

### [LOW] L5. PGlite 하네스가 설계 위치·자동 실행에서 벗어남
- **파일**: `supabase/tests/weekly-autolog.mjs:1`
- **문제**: 설계 §3.6 은 `scripts/check-weekly-autolog-sql.mjs`. 현재 파일은 `npm test`(`scripts/**/*.test.mjs`)에도 안 잡히고 이 저장소에 `@electric-sql/pglite` 가 없어 `PGLITE_MODULE_PATH` 를 손으로 줘야만 돌아감(이번 검수도 다른 저장소의 pglite 로 실행). 회귀가 생겨도 아무도 모름. 또 `documents` 칼럼을 하네스가 직접 정의해 F11("운영 실제 칼럼으로 검증")을 충족하지 못함.
- **수정 제안**: 076 하네스와 같은 위치·실행 방식으로 옮기고 pglite 를 devDependency 로 고정. 운영 적용 전에 079 헤더 2-4행 사전 확인 SQL 결과로 하네스의 `create table documents` 칼럼을 맞춘 뒤 다시 실행.

### [LOW] L6. 설계 문서에 없는 DB 구조·함수가 추가됨(설계 갱신 필요)
- **파일**: `supabase/migrations/079_weekly_autolog.sql:45-46`, `:135-267`
- **문제**: `autolog_weeks.automatic_document_id`·`changed_at` 칼럼과 RPC 8개(`autolog_save_item`·`set_target`·`mutate_item`·`defer_items`·`list_weeks`·`pending_weeks`·`reminder_candidates`·`create_token`)가 설계 §3 에 없음. 방향은 타당함(앱에서 '세고 나서 넣기' 경합을 DB 잠금 안으로 옮김). 다만 설계가 단일 출처 역할을 못 하게 됨.
- **수정 제안**: 설계 §3.4·§3.5 에 추가 칼럼·RPC 와 이유를 반영(코드 수정 불필요).

### [LOW] L7. MCP 항목의 `client` 가 항상 `'mcp'`
- **파일**: `src/lib/mcp/tools.ts:20`
- **문제**: 설계 §3.3 `client 0~40` 은 어떤 AI 도구에서 올렸는지 구분하려는 칸인데 고정값이라 쓸모가 없음.
- **수정 제안**: MCP `initialize` 의 `clientInfo.name`(예: `claude-code`)을 넣거나, 이 기능이 필요 없으면 칼럼 설명을 설계에서 정리.

### [LOW] L8. 모듈 이름·의존 방향
- **파일**: `src/lib/autolog/item-request.ts:21-24`, `src/lib/http/token-guard.ts:2-3`, `src/lib/tokens/personal-tokens.ts:5-6`
- **문제**: `item-request.ts` 에 토큰·설정·대상 스키마까지 들어 있어 이름과 역할이 다름. 공용 `lib/http/token-guard`·`lib/tokens` 가 기능 모듈 `lib/autolog/db`·`item-request` 에 의존함(공용 → 기능 방향). 2차 OAuth 에서 토큰 가드를 다른 기능이 재사용하면 꼬임.
- **수정 제안**: 토큰 스키마는 `lib/tokens/token-schema.ts` 로, `dbCheck`·admin 생성은 공용 위치(`lib/http` 또는 `lib/supabase`)로 옮겨 의존 방향을 공용 ← 기능으로 맞춤.

---

## 2. 확인했고 문제없던 부분 (반증 시도 결과)

- **IDOR**: 모든 조회·변경이 `user_id = 인증 사용자` 로 묶임. 반영 대상 지정은 RPC 가 작성자·같은 주·주간업무 양식·결재 상태를 다시 확인(`079:174-178`).
- **토큰**: 평문은 발급 응답에서만, 저장은 sha256(`personal-tokens.ts:17-20`), 만료 필수·최대 365일(DB 체크 `079:22`), 활성 5개(사용자 행 잠금 후 셈 `079:260-263`), 401 형태·`WWW-Authenticate`(`token-guard.ts:6-8`), 비활성 사용자 403, 발급 시 진입 비밀번호 재확인(`api-tokens/route.ts:24`). 응답 `Cache-Control: no-store`.
- **CRON 인증**: `timingSafeEqual` + sha256 고정 길이 비교, 비밀값 없으면 거부(`cron-auth.ts`).
- **본문 상한**: `Content-Length` 없이 보내도 64KB 에서 끊김(`bounded-body.ts:10-14`, 테스트 있음). UTF-8 위조는 400.
- **동시성**: 저장·반영·대상 변경·삭제가 같은 `(사용자, 주)` advisory lock 을 씀. 반영 RPC 는 항목 `updated_at` 스냅샷을 비교해 낡은 상태로 덮지 않음(`079:111-116`). 항목 상한도 잠금 안에서 셈(`079:151-152`).
- **XSS**: 검색용 본문은 `rowsMarkdown` 이 `& < > |` 와 줄바꿈을 이스케이프, 화면 표는 기존 렌더러가 `escapeHtml`(F7).
- **SQL Injection**: 모든 값이 PostgREST 매개변수 또는 plpgsql 변수. `token-guard.ts:23` 의 `.or()` 문자열은 서버가 만든 ISO 시각뿐.
- **N+1**: 정리 작업은 사용자 50명 단위로 대기 주를 RPC 한 번(`autolog_pending_weeks`)으로 묶고, 알림 대상도 RPC 한 번(`autolog_reminder_candidates`). 목록은 모두 상한(`limit`) 있음.
- **사람 편집 보존**: 해시 불일치 → `user_edited`, 날짜 칸 보존, 비고 사람 글 보존, 사라진 행 자동 복구 안 함 — 단위 테스트로 확인(`autolog.test.ts:34-62`).
- **파일 길이**: 새 백엔드 파일 최대 280줄(마이그레이션), TS 최대 73줄 — 500줄 제한 준수.

---

## 3. 설계 일치 요약

| 설계 항목 | 상태 |
|---|---|
| §3 DB(테이블·RLS·RPC·소유자 점검) | ✅ 일치(+설계 밖 RPC·칼럼 → L6) |
| §3.6 하네스 | ⚠️ 동작은 하나 위치·자동 실행·운영 칼럼 미충족(L5) |
| §4.1 개인 토큰·가드 | ✅ 일치 / ❌ CSRF 게이트 등록 누락(H1) |
| §5 날짜·주 규칙 | ✅ 일치 |
| §6 공용 서비스(한도·unchanged·가벼운 사용자 로더) | ✅ 일치 |
| §7 주 반영(D4·D5·재시도·RPC 생략) | ✅ 일치 / ⚠️ 다른 주 표시 행 오삭제(M2) |
| §8 MCP | ✅ 일치(POST 직접 정의·클로저로 사용자 바인딩) / L3·L7 |
| §9 대시보드·설정 API | ✅ 일치 |
| §10 cron | ❌ 일정 미등록(H2), 오류 은폐(M1) |
| §12 기존 파일 수정 | ✅ 알림 타입·`actorId null`, 비활성화 시 폐기(L1 조건 준수) / ❌ `csrf-guard-scan.mjs`·`vercel.json` 미수정 |

---

## 4. 처리 권고 순서

1. **H1·H2** — 이것 없이는 빌드·핵심 기능이 안 됨. 배포 전 필수.
2. **M1·M2·M3** — 배포 전 수정 권장(데이터 손실 가능성·조용한 실패·규모).
3. LOW 는 1차 배포 후 묶어서 처리 가능. L5(하네스 자동 실행)는 M2·M3 수정의 회귀 시험을 위해 함께 하는 것이 효율적.

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검 (백엔드 검수 결과)
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (최대 079 SQL 280줄, TS 73줄)
2. 단일 책임           : ✅ 대체로 준수 / ⚠️ item-request.ts 에 토큰·설정 스키마 혼재(L8)
3. 서버 검증·보안      : ❌ /api/mcp CSRF 게이트 미등록으로 빌드 차단(H1) — 그 밖의 입력 검증·IDOR·토큰 처리는 준수
4. 성능 (중복·N+1)     : ⚠️ 새 버전 판정 순차 스캔(M3), 읽기 한도 없음(L4)
5. 폴더 구조           : ⚠️ 공용 모듈 → 기능 모듈 의존(L8), 하네스 위치(L5)
─────────────────────────────────────────────────
위반 항목: 있음 → HIGH 2 · MED 3 · LOW 8
─────────────────────────────────────────────────
```
