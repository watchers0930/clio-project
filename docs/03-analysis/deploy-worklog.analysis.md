# 주간업무 작업 올리기(weekly-autolog) — 설계·구현 갭 분석

작성 2026-12-01 · 분석자: Claude(크로미)
기준: `docs/02-design/features/deploy-worklog.design.md` v4 · 플랫폼 5대 원칙 · 교차검수 `deploy-worklog.review-backend.md` / `deploy-worklog.review-frontend.md`
대상: 브랜치 `feat/weekly-autolog`의 커밋 안 된 변경(교차수정 반영 후) — 기존 파일 9개 수정, 신규 파일 49개
방법: 설계 항목별로 코드를 직접 읽고 file:line으로 판정. 검증 명령은 종료 코드로 판정. 커밋 메시지·리뷰 문서의 서술은 근거로 쓰지 않음.

---

## 0. 직접 실행한 검증 (✅ 직접확인 / ⚠️ 미검증)

| 항목 | 결과 |
|---|---|
| ✅ CSRF 게이트 `node scripts/check-csrf-guard.mjs --strict` | **종료 코드 0** — 변이 핸들러 142개, 보호 138, 예외 4, 미보호 0 |
| ✅ 파일 길이 게이트 `scripts/check-file-length.mjs` | 종료 코드 0 — 500줄 초과 파일 없음 |
| ✅ `tsc --noEmit --incremental false` | 종료 코드 0 |
| ✅ 관련 단위 테스트(autolog·mcp·token-guard·user-activation·cron·csrf-scan) | 34/34 통과 |
| ✅ PGlite 하네스 `supabase/tests/weekly-autolog.mjs`(외부 pglite 경로 지정) | 종료 코드 0, 전 단언 통과 — 052·054·059·062·063·076 트리거를 마이그레이션 원문에서 추출해 적용함 |
| ✅ ESLint(변경·신규 파일만) | 종료 코드 0. 디렉터리 전체 대상 오류 6건은 모두 이번 변경 밖 기존 파일(`useLocalFileSync.ts`, `gmail-auto-delete-panel.tsx`) |
| ✅ `notifications.type` 제약 | 저장소 마이그레이션 기준 CHECK 없음(`037_notifications.sql:19`), `actor_id` null 허용(`:18`) → 새 알림 타입 3종 저장 가능 |
| ⚠️ `next build` 전체 | 미실행(prebuild 게이트 3종과 tsc는 통과) |
| ⚠️ 운영 `documents` 칼럼·트리거(F11) | 하네스는 `documents` 칼럼을 직접 정의함(`weekly-autolog.mjs:25-28`). 운영 대조는 079 헤더 2-4행의 사전 확인 SQL을 운영에서 실행해야 확정 |
| ⚠️ 운영 `CRON_SECRET`(production) 존재 | 미확인 — 없으면 두 cron 모두 401만 반환함(`cron-auth.ts:5`) |
| ⚠️ 로그인 상태 실화면·실제 Claude Code 왕복 | 미실행(운영 반영 전 단계) |

---

## 1. Match Rate(일치율): **92%**

설계 항목 42개를 판정했습니다(완전 일치 1점, 부분 일치 0.5점, 누락 0점). 완전 일치 36, 부분 일치 6, 누락 0 → (36 + 3) / 42 = **92.9%**

| 설계 영역 | 항목 수 | ✅ | ⚠️ 부분 | ❌ | 비고 |
|---|---|---|---|---|---|
| §3 DB·RPC·하네스 | 11 | 10 | 1 | 0 | 하네스 위치·운영 칼럼(G5) |
| §4 인증·토큰 | 7 | 6 | 1 | 0 | 발급 재확인이 일반 직원에게 무효(G1) |
| §5 날짜·주 규칙 | 1 | 1 | 0 | 0 | |
| §6 공용 서비스 | 4 | 4 | 0 | 0 | |
| §7 주 반영(D4·D5) | 5 | 5 | 0 | 0 | |
| §8 MCP | 4 | 3 | 1 | 0 | 응답 요약이 고정 문구(G7) |
| §9 API | 1 | 1 | 0 | 0 | |
| §10 예약 작업 | 2 | 1 | 1 | 0 | 알림 반복·deleting 마감(G3·G4) |
| §11·§12.1 화면 | 4 | 4 | 0 | 0 | |
| §12 기존 파일 수정 | 1 | 1 | 0 | 0 | 8개 파일 모두 반영 |
| D2 작업키 분리·§3.3 client | 2 | 0 | 2 | 0 | G6·G8 |

### 설계대로 구현된 핵심(근거)
- **D4 행 판정**: 표시 정규식·비고 보존·날짜 칸 보존·해시 불일치 시 `user_edited`·사라진 행을 되살리지 않음·표시 다시 찍기·끼워 넣기 위치 — `rows.ts:15-54`. 다른 주 표시 행은 `autolog_existing_markers`로 전체 항목에서 확인한 뒤에만 삭제 — `sync-week.ts:54-60`, `079:257-266`.
- **D5 잠금·승인·새 버전·직접 쓴 문서**: `079:101-108`(apply), `079:71-76`(manual_report). 새 버전 판정은 `root` 변수로 인덱스를 탐 — `079:103-105`.
- **D6 created_at**: `least(now(), p_created_at)` — `079:77`, `week.ts:15-17`.
- **원자성**: 같은 (사용자, 주) advisory lock을 모든 진입점이 공유하고, 항목 `updated_at` 스냅샷이 다르면 conflict — `079:64,94,111-115,140,165,196,209`.
- **토큰**: sha256 저장, 평문은 발급 응답에서만, 만료 필수·최대 365일 DB 체크, 활성 5개는 사용자 행 잠금 후 셈 — `personal-tokens.ts:17-25`, `079:20,272-275`. 401 형태·`WWW-Authenticate` — `token-guard.ts:7-9`.
- **MCP**: `export async function POST` 직접 정의 + 가드 첫 문장 + 요청마다 서버를 만들어 사용자 id를 클로저로 묶음 — `api/mcp/route.ts:6-13`, `mcp/server.ts:4-7`. 본문 64KB 상한(Content-Length 없이 보내도 끊김) — `bounded-body.ts:2-22`.
- **화면**: 설정 탭(shell 타입·페이지 캐스트 둘 다), 대시보드 켜기 카드·실패 시 숨김·되돌리기·다시 넣기·빠진 행 안내, §12.1 연결 안내 문구 원문 반영 — `settings-page-shell.tsx:25,194,286`, `settings/page.tsx:9`, `today-autolog-widget.tsx:31,46-56,85-101`, `autolog-connect-guide.tsx:42-69`.

---

## 2. Gap 목록 (설계 대비 누락·불일치)

### [MED] G1. 토큰 발급 '진입 비밀번호 재확인'이 일반 직원에게는 동작하지 않음 — 설계 전제 F21 오류
- **근거(✅ 코드 확인)**: 발급 라우트는 `requireAccountUnlock`만 호출함(`api/settings/api-tokens/route.ts:24`). 이 함수는 `account_lock_hash`가 없으면 **그냥 통과**함(`account-unlock.ts` "진입 비밀번호 미설정 → 잠금 없음"). 그런데 진입 비밀번호를 설정하는 `/api/account-credentials/lock`과 확인하는 `/verify`는 둘 다 `requireAdminOrCeo`로 막혀 있음(`lock/route.ts:21,43`, `verify/route.ts:22`). 일반 직원은 진입 비밀번호를 만들 수 없으므로 **비밀번호를 다시 묻지 않고 바로 365일짜리 토큰이 발급됨**.
- **영향**: 설계 D8·리뷰 M9가 막으려던 경우(자리 비운 PC의 열린 세션 하나로 외부에서 쓸 수 있는 장기 토큰 발급)가 일반 직원 계정에서는 그대로 열려 있음. 남는 방어는 발급 알림과 감사 기록뿐임.
- **수정 제안(근본)**: 이미 있는 `verifyCurrentPassword`(`src/lib/auth/password-change.ts:9` — 쿠키를 건드리지 않는 일회용 클라이언트로 **로그인 비밀번호**를 다시 확인하고 그 세션만 끝냄. 본인 비밀번호 변경에서 같은 목적으로 쓰는 중)를 발급 POST에 적용. 모든 사용자에게 동작하고 새 모듈을 만들지 않음. 화면은 423 분기 대신 발급 폼에 "로그인 비밀번호" 입력 1칸. 탈락시킨 대안: ① 진입 비밀번호를 일반 직원에게도 열기 — 계정관리 기능의 권한 모델까지 바꿔야 해 범위·위험이 큼 ② 현 상태 유지(알림·감사만) — 설계 의도에 미달. ⚠️ 보안 정책 결정이라 대장 승인 필요.

### [MED] G2. 설계 문서가 구현을 따라가지 못함(단일 출처 상실) — 백엔드 L6 미해소
- `autolog_weeks.automatic_document_id`·`changed_at`(`079:43-44`), 설계에 없는 RPC 9개(`autolog_save_item`·`set_target`·`mutate_item`·`defer_items`·`list_weeks`·`pending_weeks`·`reminder_candidates`·`existing_markers`·`create_token`)가 §3.4·§3.5에 반영되지 않음. 방향은 타당함(셈→삽입 경합을 DB 잠금 안으로 옮김).
- 설계 §12 표는 `@modelcontextprotocol/sdk`인데 D7과 실제 설치는 `@modelcontextprotocol/server@2.4.0`(`package.json:42`) — 설계 안에서 서로 다름.
- **수정 제안**: 코드 수정 없이 설계 §3.4·§3.5·§12 갱신.

### [LOW] G3. '문서에서 빠진 자동 행' 알림이 1회가 아니라 매일 반복됨
- 설계 D4·§10: "새로 생기면 알림 1회". 구현은 같은 날 이미 알렸는지만 봄(`notifications.ts:10`). 매일 00:10 정리가 이번 주·지난주를 다시 반영할 때(`daily-reconcile.ts:26-29` → `sync-week.ts:74`) 빠진 행이 남아 있으면 **매일 다시 알림**. 사용자가 일부러 지운 행이면 2주 동안 매일 알림을 받음.
- **수정 제안**: `missing_in_doc`로 **바뀐** 항목(이전 상태가 `missing_in_doc`가 아니었던 것)이 있을 때만 알림. `mergeWeekRows` 결과와 기존 `items` 상태를 비교하면 추가 조회 없이 판정할 수 있음.

### [LOW] G4. 승인된 주를 마감할 때 이미 반영된 항목까지 '마감(반영 안 함)'으로 바뀜
- 설계 D5: "승인 → 그 주 **대기 항목** dismissed". 구현은 그 주 전체 항목을 넘기고(`sync-week.ts:73` → `defer(..., items)`), SQL은 상태를 가리지 않고 `dismissed`로 바꿈(`079:210`). `applied` 항목도 바뀌어 화면 배지가 "마감(반영 안 함)"(`autolog-status-badge.tsx:23`)으로 보임 — 실제로는 승인 문서에 들어가 있는 행임.
- **수정 제안**: `autolog_defer_items`에서 `p_state='approved'`일 때 `sync_status in ('pending','deleting')`만 `dismissed`로 바꿈.

### [LOW] G5. PGlite 하네스 위치·운영 칼럼 대조 (백엔드 L5 부분 해소)
- 설계 §3.6 위치는 `scripts/check-weekly-autolog-sql.mjs`인데 실제는 `supabase/tests/weekly-autolog.mjs`. 다만 외부 pglite를 쓰는 방식은 저장소 표준과 같음(`scripts/check-template-resolution-sql.mjs:7-8`, `supabase/tests/attendance-leave.mjs`) → 리뷰가 제안한 "pglite devDependency 고정"은 기존 표준과 어긋나므로 **채택하지 않는 것이 맞음**.
- 남은 것: `documents` 칼럼을 손으로 정의함(F11). 079 적용 전 운영 사전 확인 SQL 결과와 대조 필요.

### [LOW] G6. MCP가 `d-` 작업키를 쓸 수 있고, 기호만 있는 대시보드 제목은 키가 하나로 모임 (백엔드 L3 미해소)
- `items-service.ts:22` — MCP 경로는 `d-`를 막지 않음. 대시보드에서 `!!!` 같은 제목은 `normalizeKey` 결과가 빈 문자열이라 키가 모두 `d-`가 됨(DB 정규식 `079:29` 통과) → 같은 날 서로 덮어씀.

### [LOW] G7. MCP 응답의 '한국어 요약'이 고정 안내문 + JSON
- 설계 §8: "한국어 요약 + 구조 데이터(대기·사람 수정·문서에서 빠짐 안내 포함)". 구현은 모든 결과에 같은 범례 문장을 붙이고 JSON을 덧붙임(`mcp/tools.ts:9`). AI가 JSON을 해석하면 동작은 하지만, "이번 항목은 결재 중이라 대기" 같은 건별 요약은 없음.

### [LOW] G8. `client` 칼럼이 항상 `'mcp'` (백엔드 L7 미해소)
- `mcp/tools.ts:20`. 설계 §3.3의 어떤 AI 도구에서 올렸는지 구분하는 목적을 못 함. 쓰지 않을 거면 설계에서 정리.

---

## 3. 플랫폼 절대규칙 위반 점검

| 원칙 | 판정 | 근거 |
|---|---|---|
| 1. 500줄 제한 | ✅ 준수 | 게이트 종료 코드 0. 최대: `079` SQL 292줄, `settings-page-shell.tsx` 341줄(기존 338 → +3), 신규 TS/TSX 최대 159줄(`autolog-contract.ts`) |
| 2. 단일 책임 | ⚠️ 경미 | `lib/autolog/item-request.ts`에 토큰·설정·대상 스키마가 섞임(`:21-24`). UI 컴포넌트에 fetch 없음 — 네트워크 호출은 모두 훅에 있음 |
| 3. 서버 검증·보안 | ⚠️ 1건 | 모든 새 라우트가 zod 서버 검증 + `withMutation`/`withPersonalToken`/`CRON_SECRET`. IDOR 없음(모든 쿼리 `user_id=인증 사용자`, RPC가 작성자 재확인). SQL은 매개변수·plpgsql 변수만. 비밀값 하드코딩 없음. **예외: G1(일반 직원 발급 재확인 무효)** |
| 4. 성능 | ⚠️ 경미 | N+1 없음(정리·알림 대상 RPC 일괄), 모든 목록 `limit`, 새 버전 판정 인덱스 사용. 남은 것: `autolog_list` 읽기·토큰 발급에 요청 한도 없음(백엔드 L4) |
| 5. 폴더 구조 | ⚠️ 경미 | `hooks/autolog-contract.ts`에 타입·상수·순수 날짜 함수가 있고 서버 `types/autolog.ts`와 상태 타입을 중복 선언(프론트 #8). 공용 `lib/http/token-guard.ts`·`lib/tokens`가 기능 모듈 `lib/autolog/db`·`item-request`에 의존(백엔드 L8) |

### API 보안 체크리스트(전역 규칙)
- ✅ **인증 없는 변이 핸들러**: 신규 라우트 전부 가드 있음. 전체 `app/api` 기준 CSRF 게이트 미보호 0.
- ✅ **dead code API**: 신규 9개 경로 모두 훅에서 호출됨(`use-autolog-items.ts:26,59,68,72,75,78`, `use-autolog-settings.ts:18,31`, `use-api-tokens.ts:29,41,80`). `/api/mcp`는 외부 AI 클라이언트용, cron 2개는 `vercel.json`에서 호출.

---

## 4. 교차검수 지적사항 해소 확인

### 4.1 백엔드(`review-backend.md`) — HIGH·MED 5/5 해소, LOW 0/8 완전 해소

| # | 지적 | 판정 | 근거 |
|---|---|---|---|
| H1 | `/api/mcp` CSRF 게이트 미등록 | ✅ 해소 | `csrf-guard-scan.mjs` `GUARD_MODULES.withPersonalToken` + `PERSONAL_TOKEN_ROUTES`(허용 밖은 unprotected), 시험 2건 추가. 게이트 종료 코드 0 |
| H2 | cron 미등록 | ✅ 해소 | `vercel.json` 2건(`10 15 * * *`, `0 8 * * 1-5`). ⚠️ 운영 `CRON_SECRET` 미확인 |
| M1 | 정리 작업 오류 은폐 | ✅ 해소 | `daily-reconcile.ts:31-33,49-53` message만 기록, 실패 시 500(`autolog-daily/route.ts:10`) |
| M2 | 다른 주 자동 행 오삭제 | ✅ 해소 | `autolog_existing_markers`로 사용자 전체 항목 대조(`sync-week.ts:54-60`), 조회 실패를 삭제로 해석하지 않음(`:56-59`), 표시 2개 이상인 붙여넣기 행은 삭제 판단 안 함(`rows.ts:22-23`) |
| M3 | 새 버전 판정 순차 스캔 | ✅ 해소 | `079:103-105` `root` 변수 + `n.id=root or n.parent_id=root` |
| L1 | 토큰 폐기 실패가 사용자 수정 API를 예외로 끝냄 | ❌ 미해소 | `user-activation.ts:25-27` try/catch 없음 → `users/route.ts:238`까지 예외 전파 |
| L2 | 4주 넘은 `deleting`을 `dismissed`로 바꿔 행이 영구 잔존 + 잠금 밖 갱신 | ❌ 미해소 | `daily-reconcile.ts:20-21` 그대로(`['pending','deleting']`, advisory lock 없음) |
| L3 | MCP `d-` 키·빈 키 충돌 | ❌ 미해소 | G6 |
| L4 | 읽기·토큰 발급 요청 한도 없음 | ❌ 미해소 | `items-service.ts:12-18`, `personal-tokens.ts:15-26` |
| L5 | 하네스 위치·자동 실행·운영 칼럼 | ⚠️ 부분 | G5 — 외부 pglite 방식은 저장소 표준이라 유지가 맞음. 운영 칼럼 대조는 남음 |
| L6 | 설계 갱신 | ❌ 미해소 | G2 |
| L7 | `client` 고정값 | ❌ 미해소 | G8 |
| L8 | 모듈 이름·의존 방향 | ❌ 미해소 | `token-guard.ts:2-3`, `personal-tokens.ts:5-6` |

### 4.2 프론트(`review-frontend.md`) — MED 5/5 해소, LOW 0/3 완전 해소

| # | 지적 | 판정 | 근거 |
|---|---|---|---|
| 1 | 자정 이후에도 전날을 '오늘'로 | ✅ 해소 | 공용 `use-kst-today.ts`(자정 타이머 + 탭 복귀·포커스 시 재계산), 제출 순간 `syncToday()`(`today-autolog-widget.tsx:68`), 설정 14일 범위도 같은 훅(`autolog-items-panel.tsx:24-25`) |
| 2 | 대시보드에 되돌리기·다시 넣기 없음 | ✅ 해소 | `today-autolog-widget.tsx:85-101,114-116` + 되돌리기는 확인 창 |
| 3 | 발급 후 목록 재조회가 평문 표시를 막음 | ✅ 해소 | `use-api-tokens.ts:44-57` 응답 메타로 목록 갱신, 재조회는 기다리지 않음, 평문은 목록 상태에 안 남음 |
| 4 | 비밀번호 창 취소 후에도 발급 | ✅ 해소 | `api-token-panel.tsx:45-51` 시도 번호로 무효화 |
| 5 | 저장 대기 중 다음 입력 유실 | ✅ 해소 | `today-autolog-widget.tsx:66,71` 보낸 값과 같을 때만 비움 |
| 6 | HTTP 성공을 반영 완료로 안내 | ⚠️ 부분 | 대시보드는 "다시 반영을 요청했습니다"로 수정(`today-autolog-widget.tsx:88`). **설정 목록은 그대로** "항목을 삭제했습니다"(`autolog-items-panel.tsx:44`)·"자동 기록을 다시 반영했습니다"(`:50`) |
| 7 | 비밀번호 입력 라벨·오류 연결 없음 | ❌ 미해소 | `api-token-dialogs.tsx:42-55` placeholder만, `aria-describedby`·`role="alert"` 없음. (G1을 고치면 이 창 자체가 바뀜) |
| 8 | 계약 파일이 hooks에 있고 타입 중복 | ❌ 미해소 | `hooks/autolog-contract.ts:17-18`이 `types/autolog.ts:1-2`와 같은 유니언을 다시 선언 |

**요약**: 배포를 막던 HIGH 2건과 데이터·동작에 영향이 있던 MED 10건은 모두 해소됨. LOW 11건은 1건 부분 해소, 나머지는 손대지 않음.

---

## 5. 종합 의견 및 남은 수정 우선순위

### 종합
- 설계 핵심(D4 사람 편집 존중, D5 잠금 처리, 원자적 반영, 토큰 수명주기, MCP 가드 구조)은 설계보다 더 단단하게 구현됨(DB 잠금 안의 상한 셈, 다른 주 표시 보호, 붙여넣은 행 보호). 게이트 3종·tsc·단위 34건·PGlite 하네스가 모두 종료 코드 0.
- 이번 분석에서 새로 찾은 가장 큰 문제는 **G1** — 교차검수 두 건 모두 놓친 설계 전제 오류(F21)임. 프론트 리뷰는 "verify 라우트가 관리자 전용"이라고 적었지만, 그 결과 일반 직원은 **재확인 없이 발급된다**는 데까지 이어 보지 않았음.
- 운영 관점에서 아직 확인하지 않은 것: 운영 `documents` 칼럼·트리거 사전 확인 SQL, production `CRON_SECRET`, 실화면·실제 Claude Code 왕복. 로컬 통과만으로는 완료가 아님(설계 §15 운영 단계 그대로 필요).

### 남은 수정 우선순위

| 순위 | 항목 | 이유 | 시점 |
|---|---|---|---|
| 1 | **G1** 발급 재확인을 `verifyCurrentPassword`(로그인 비밀번호)로 교체 + 프론트 #7(라벨·오류 연결)을 새 입력칸에서 함께 처리 | 보안 — 설계가 막으려던 경로가 일반 직원에게 열려 있음. ⚠️ 정책 결정이라 대장 승인 필요 | 배포 전 |
| 2 | **G4** 승인 마감은 대기·삭제 대기 항목만 | 화면이 사실과 다르게 표시됨(반영된 행을 "반영 안 함"으로) — SQL 1줄 | 배포 전(079가 아직 운영 미적용이라 지금 고치면 마이그레이션 1회로 끝남) |
| 3 | **L2** 4주 마감을 `pending`만, 잠금 안에서 | 지운 작업이 문서에 영구히 남음 | 배포 전(같은 이유) |
| 4 | **L1** 폐기 실패를 로그로 처리 | 관리자 화면이 실패로 보이고 뒤 처리가 건너뜀(보안 영향 없음) | 배포 전 권장 |
| 5 | **G3** 빠진 행 알림 1회 / **프론트 #6** 설정 목록 토스트 문구 | 알림 피로·잘못된 완료 안내 | 1차 배포 전 권장 |
| 6 | **G6(L3)** `d-` 키 차단·빈 키 처리 | 같은 날 항목 덮어쓰기 | 1차 배포 후 묶음 |
| 7 | L4 요청 한도, G7 건별 요약, G8 client, L8·#8 폴더·의존 방향 | 품질·구조 | 1차 배포 후 묶음 |
| 8 | **G2** 설계 §3.4·§3.5·§12 갱신 | 단일 출처 회복(코드 수정 없음) | 수정 확정 후 |
| — | 운영 단계(설계 §15): 사전 확인 SQL → 하네스 칼럼 대조(G5) → 079 리허설·적용 → `CRON_SECRET` 확인 → 배포 → 실화면·Claude Code 왕복 | 로컬 ≠ 운영 | 대장 승인 후 |

2~4번은 모두 079 SQL 또는 같은 서비스 파일 안의 수정이라, 운영 적용 전에 한 번에 묶어 처리하는 것이 마이그레이션을 다시 만들지 않는 가장 효율적인 방법입니다.

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검 (구현 대상 분석 결과)
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (게이트 종료 코드 0, 최대 341줄)
2. 단일 책임           : ⚠️ item-request.ts에 토큰·설정 스키마 혼재(L8)
3. 서버 검증·보안      : ❌ 일반 직원 토큰 발급 재확인 무효(G1) — 그 밖은 준수
4. 성능 (중복·N+1)     : ⚠️ 읽기·발급 요청 한도 없음(L4) — N+1·상한은 준수
5. 폴더 구조           : ⚠️ hooks/autolog-contract.ts 타입 중복(#8), 공용→기능 의존(L8)
─────────────────────────────────────────────────
위반 항목: 있음 → 보안 1(G1) · 경미 3
─────────────────────────────────────────────────
```
