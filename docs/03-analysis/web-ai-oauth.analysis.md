# 웹 AI OAuth 연결 — 설계 대비 구현 갭 분석 (교차수정 반영 후)

작성일: 2026-12-01
기준 설계: [claude.design.md](../02-design/features/claude.design.md)
교차검수: [claude.review-backend.md](./claude.review-backend.md) · [claude.review-frontend.md](./claude.review-frontend.md)
대상: 작업 트리의 커밋 전 변경분(`feat/autolog-oauth`, 기준 커밋 `2ccb636`) — 백엔드·프론트·마이그레이션·프록시·CSRF 검사기
방식: 설계 항목마다 코드를 직접 읽고 `file:line`으로 판정했다. 검사도 모두 직접 실행했다. **코드는 수정하지 않았다.**
표기: ✅ 직접 확인 · ⚠️ 미검증(운영에서만 확인 가능) · ❌ 불일치

---

## 0. 직접 실행 결과

| 항목 | 결과 |
|---|---|
| 관련 테스트(`lib/oauth/*`, `mcp-auth-guard`, `oauth-token-guard`, `token-guard`, `safe-redirect`, `proxy-redirect`, `api/oauth/{consent,grants}`, `api/mcp`, `.well-known`, `mcp/server`) | ✅ 38/38 통과 |
| `scripts/csrf-guard-scan.test.mjs` | ✅ 17/17 통과 (§6 부정 사례 포함) |
| `node scripts/check-csrf-guard.mjs --strict` | ✅ 변이 핸들러 144개 — 보호 140 · 예외 4 · 미보호 0 (교차검수 시점의 H2 실패 해소) |
| `npx tsc --noEmit` | ✅ 오류 0 |
| ESLint (신규·변경 파일 전체) | ✅ 통과 |
| `node scripts/check-file-length.mjs` | ✅ 500줄 초과 없음 (신규 파일 최대 94줄 `consent-panel.tsx`) |
| `npm run build` | ✅ 컴파일 성공 — `/.well-known/oauth-protected-resource`(+`[...path]`), `/api/oauth/consent`, `/api/oauth/grants`, `/oauth/consent` 모두 `ƒ`(요청마다 렌더) |
| `scripts/check-security-migrations-sql.mjs` (PGlite 실행 검증) | ❌ **080이 등록돼 있지 않음** (G2) |

> 위 결과는 모두 로컬 결과다. 운영 OAuth 왕복(U1~U3), 080 운영 적용, 실제 브라우저·화면 읽기 프로그램 검사는 하지 않았다. 이 문서는 "설계 일치"를 판정할 뿐이며, 기능 완료를 판정하지 않는다(규칙 0-1).

---

## 1. Match Rate — **85%**

설계서에서 검증할 수 있는 요구 33개를 하나씩 판정했다(✅=1, 부분=0.5, ❌=0). ✅ 27개, 부분 2개, ❌ 4개 → 28/33 = **84.8% ≈ 85%**

| # | 설계 요구 | 판정 | 근거 |
|---|---|---|---|
| 1 | §2.1 080 테이블·RLS·권한 회수·restrictive·cascade | ✅ | `080_oauth_autolog_grants.sql:8-23` |
| 2 | §2.1 SQL 정적 검사(기존 PGlite 검사 등록) | ❌ | G2 |
| 3 | §2.2 공용 타입 | ✅ | `src/types/oauth.ts:1-26` — 필드·코드 설계와 동일 |
| 4 | §3.1 `authorization_id` 정규식·배열 거부·SDK 전 차단 | ✅ | `consent-input.ts:3-5`, `consent-service.ts:46,60` |
| 5 | §3.2 well-known 라우트 + 경로 삽입형 변형(공용 lib 1벌) | ✅ | `.well-known/oauth-protected-resource/route.ts:5-7`, `[...path]/route.ts:5-7` |
| 6 | §3.2 본문·`max-age=300`·미설정 503·`scopes_supported` 없음·Host 불신 | ✅ | `resource-metadata.ts:9-18`, `app-origin.ts:2-14` |
| 7 | §3.3 `loadConsentState` 순서(ID→활성→상세→소유) | ✅ | `consent-service.ts:44-57` |
| 8 | §3.3 이미 승인된 요청은 자동 이동 대신 "계속" 버튼 | ✅ | `consent-status.tsx:34-49` |
| 9 | §3.3 사용자별 동적 렌더(캐시 금지) | ✅ | 빌드 결과에서 `/oauth/consent`가 `ƒ`. `cacheComponents` 미사용 |
| 10 | §3.4 `withMutation` 첫 문장, 4KB 상한 | ✅ | `api/oauth/consent/route.ts:10-13` |
| 11 | §3.4 상세 재조회·409·타인 403 | ✅ | `consent-service.ts:61-62, 27` |
| 12 | §3.4 grant 기록 후 승인 호출, 거부는 grant를 건드리지 않음 | ✅ | `consent-service.ts:63-74` |
| 13 | §3.4 복귀 URL을 등록 주소와 정확 일치 비교·502 | ✅ | `consent-input.ts:13-27`, `consent-service.ts:77` |
| 14 | §3.4 오류 로그(ID 앞 8자·SDK 상태만) | ❌ | G3 |
| 15 | §3.5 `/api/mcp` 가드 1줄 교체·쿠키 폴백 없음 | ✅ | `api/mcp/route.ts:7-8` |
| 16 | §3.5 401/403/503 표·`WWW-Authenticate`·PAT 실패 시 OAuth 미시도 | ✅ | `mcp-auth-guard.ts:14-30`, `oauth-token-guard.ts:21-33` |
| 17 | §4 프록시 세 분기(미설정·미인증·타임아웃) `buildLoginUrl` | ✅ | `proxy.ts:31,38` (타임아웃은 `middleware.ts:49-58`에서 `user:null`로 같은 분기). 통합 테스트 `proxy-redirect.test.ts` |
| 18 | §4.2 `resolvePostLoginPath`·로그인 화면 교체·하위호환 | ✅ | `safe-redirect.ts:9-23`, `login/page.tsx` diff |
| 19 | §5.3 사전 헤더 검사(ES256·kid)·사후 alg 재확인·claim 정책 | ✅ | `token-claims.ts:6-25` |
| 20 | §5.3 모듈 단일 검증 클라이언트·JWKS 캐시·`getUser` 폴백 차단 | ✅ | `token-verifier.ts:7-15`, `jwks-fetch.ts:5-29` (설계보다 강화) |
| 21 | §5.3-6 사용자·grant `Promise.all`, PAT 테이블 미접근 | ✅ | `oauth-token-guard.ts:16-20` |
| 22 | §6 CSRF 검사기 등록·MCP 전용 제한·부정 테스트 | ✅ | `csrf-guard-scan.mjs:22,141`, `csrf-guard-scan.test.mjs` 신규 테스트 |
| 23 | R9 `lib/http`·`lib/oauth`가 `lib/autolog`를 import하지 않음 | ✅ | grep 0건 |
| 24 | §5.2 파일 분리·줄 수 | ✅ | 최대 94줄 |
| 25 | §7.1 앱 셸 없음·카드 최대폭 500px | ✅ | `consent-shell.tsx:7-8` |
| 26 | §7.1 표시 항목(이름·client_id·복귀주소 break-all·scope 칩·권한 설명·이메일) | ✅ | `consent-panel.tsx:32-63` |
| 27 | §7.1 버튼 잠금+Spinner·접근 가능한 이름·탭 순서(거부→허용) | ✅ | `consent-panel.tsx:68-91` |
| 28 | §7.1 "이동 전 '앱으로 돌아가는 중' 안내" | 부분 | G5 — 상태를 바꾼 직후 이동하므로 안내가 보인다는 보장이 없음 |
| 29 | §7.1 실패 시 `role="alert"`·정보색 | ✅ | `consent-status.tsx:8-20` |
| 30 | §7.1 간격(기본 10px, 큰 간격 20·30px) | ❌ | G6 |
| 31 | §8 테스트 계약(실제 P-256 서명·네트워크 0회·동시 요청 격리 등) | ✅ | `token-verifier.test.ts`, `jwks-fetch.test.ts`, `mcp/server.test.ts` +30줄 |
| 32 | §2.1·§10.2 "철회 화면·API는 범위 밖" | 부분 | G1 — 설계서를 고치지 않고 철회 API를 추가함 |
| 33 | §9 API 보안 — 호출하는 곳 없는 엔드포인트 없음 | ❌ | G1 — `/api/oauth/grants`를 부르는 클라이언트 0건 |

---

## 2. Gap 목록 (설계 대비 누락·불일치)

### [HIGH] G1. `/api/oauth/grants`(GET 목록·POST 철회)를 설계 밖에서 추가했고, 이를 호출하는 곳이 없다
- **근거**: `src/app/api/oauth/grants/route.ts:9-42`, `src/lib/oauth/grant-service.ts:19-46`. `grep -rn "oauth/grants" src`의 테스트 외 결과는 0건이다.
- **경위**: 백엔드 교차검수 M1(철회 후 Supabase가 자동 승인해서 영구 403이 되는 문제)의 근본안 (b) "철회할 때 Supabase 쪽 동의도 함께 삭제"를 구현했다. SDK 2.100.0에 `auth.oauth.listGrants`·`revokeGrant`가 있다(✅ `GoTrueClient.ts:365-366`, `DELETE /user/oauth/grants?client_id=`).
- **문제**
  1. 설계서 §2.1·§10.2에는 "철회 화면·수단은 범위 밖, 운영자가 `revoked_at`을 설정"이라고 적혀 있다. 설계서를 고치지 않아 공용 계약서와 코드가 어긋난다. 설계서 6행 "계약을 바꾸려면 구현 전에 이 문서를 먼저 고친다"를 위반했다.
  2. CLAUDE.md API 보안 체크리스트에 걸린다. 클라이언트에서 호출하지 않는 엔드포인트가 생겼다.
  3. 실제로 쓸 수 없다. POST는 `withMutation`(세션+CSRF)이라 **로그인한 본인 브라우저에서만** 호출된다. UI가 없으니 사용자도 운영자도 부를 수 없다. 운영자가 DB의 `revoked_at`만 바꾸면 M1의 영구 403이 그대로 남는다(080 주석 3행에도 적혀 있음).
- **판정**: M1은 API 수준에서만 해소됐고 **실사용 경로로는 미해소**다(§4 표).

### [MED] G2. 080 SQL의 실행 검증이 없다 — 정규식 부분 일치로만 검사한다
- **근거**: `src/lib/oauth/grants-migration.test.ts:4-17`은 `assert.match`만 한다. `scripts/check-security-migrations-sql.mjs`에는 080(그리고 079)이 등록돼 있지 않다.
- **문제**: 같은 파일 뒤쪽에 `grant select … to authenticated`가 붙어도 테스트는 통과한다. 규칙 0-5의 "CI 게이트가 substring으로 우회 가능"과 같은 유형이다. DB 구조 변경은 운영 적용 전에 실행 검증을 거쳐야 하는데 그 근거가 비어 있다.

### [LOW] G3. 동의 처리에 오류 로그가 하나도 없다
- **근거**: `src/lib/oauth/consent-service.ts:17-22, 78-81`과 `src/app/api/oauth/*`에 `console.` 0건(grep).
- **문제**: P2 운영 실측에서 404·503이 Supabase 설정 탓인지 ID 형식 탓인지 구분할 단서가 없다. 백엔드 L2가 미해소다.

### [LOW] G4. 입력 검증 중복·본문 재구성
- **근거**: `api/oauth/consent/route.ts:14`(`consentInput` + `new Request(...)`로 감싸서 `readBody`)와 `consent-service.ts:60`(`consentInput` 재호출).
- **문제**: 동작에는 문제가 없다. 다만 같은 파일 묶음의 `grants/route.ts:31-33`은 `JSON.parse`를 바로 쓰므로 패턴이 두 벌이 됐다. 백엔드 L3가 미해소다.

### [LOW] G5. 처리 중·이동 안내가 보조기술에 전달되지 않는다
- **근거**: `consent-panel.tsx:65-91`에 `aria-busy`가 없다. `role="status"`는 `redirecting`일 때만 마운트된다. `use-oauth-consent.ts:66-67`은 `setState` 직후 같은 흐름에서 `location.assign`을 호출해서 안내가 그려진다는 보장이 없다. 공용 `Button` 로딩 SVG(`ui/button.tsx:67-80`)에도 상태 안내가 없다.
- **문제**: 설계 §7.1 "이동 전 '앱으로 돌아가는 중' 안내"를 부분적으로만 이행했다. 프론트 지적 3이 미해소다.

### [LOW] G6. 동의 카드의 간격이 설계 수치와 다르다
- **근거**: `consent-panel.tsx:15`(`gap-1`, 4px), `:32`(`gap-4`, 16px · `px-4 py-4`), `:34`(`gap-1`), `:45`(`gap-1.5`, 6px), `consent-shell.tsx:10`(`px-6 py-8`, 24/32px). 반면 셸의 `gap-5`(20px)와 버튼의 `gap-2.5`(10px)는 일치한다.
- **문제**: 설계 §7.1의 "기본 10px, 큰 간격 20·30px"와 맞지 않는다. 프론트 지적 4가 미해소다.

### 참고 — 설계에 없지만 정당한 추가(Gap 아님)
- `src/lib/oauth/jwks-fetch.ts`: 키 세트를 60초 캐시하고 동시 재조회를 하나로 합친다. 장애 시 5초 뒤 재시도하고, JWKS 이외의 요청은 401로 막는다. 백엔드 M2(무작위 kid로 JWKS 재조회를 유도하는 증폭)를 근본적으로 해소했다.
- `src/components/oauth/consent-shell.tsx`: 화면 공통 틀을 분리했다(중복 제거).
- `src/lib/http/bounded-body.ts`: 상한 문구를 `limit` 기준으로 바꿨다. 기존 64KB 호출의 문구는 그대로다.

---

## 3. 플랫폼 절대규칙 위반 점검

| 원칙 | 판정 | 근거·비고 |
|---|---|---|
| 1. 500줄 제한 | ✅ | 검사 스크립트 통과. 신규 파일 최대 94줄 |
| 2. 단일 책임 | ✅ (경미 2건) | 경미 ① `oauth/consent/page.tsx:17-25`: 인증 확인 helper가 페이지 안에 있다(조회 1건이라 설계 "조회·분기만" 범위 안으로 본다). 경미 ② `api/oauth/grants/route.ts:13-15`: `is_active` 확인을 라우트에 직접 썼다(서비스로 옮기는 것이 일관적). 둘 다 G1 처리 결과에 따라 함께 정리 |
| 3. 서버 검증·보안 | ❌ 1건 | **호출하는 곳 없는 엔드포인트 `/api/oauth/grants`(G1)**. 그 밖에는 ✅: 인증 없는 변이 없음(well-known은 GET만), 신규 변이 2개 모두 `withMutation` 첫 문장, ID 정규식으로 SDK 경로 주입 차단, ES256 강제·폴백 차단, 등록 주소 일치, 토큰·`redirect_url` 로그 없음, 하드코딩 비밀값 없음(테스트 키는 가짜 값), `dangerouslySetInnerHTML` 없음 |
| 4. 성능 | ✅ (⚠️ 1건) | 사용자·grant 조회 병렬 1회, PK 조회, JWKS 캐시·합치기, 메타데이터 `max-age=300`. 프론트 지적 2(`getUser` 이중 호출)는 `page.tsx:19`에서 `getClaims()`로 바꿔 해소. ⚠️ 단 운영 Supabase 서명키가 **비대칭(ES256 등)일 때만** 로컬 검증이 되고, 레거시 HS256이면 SDK가 `getUser`로 폴백해 이중 호출이 그대로 남는다(U2, 운영 확인 필요) |
| 5. 폴더 구조 | ✅ | types / lib(oauth·http·auth) / hooks / components/oauth / app/api / app/(auth) 모두 설계 §5.2 위치 |

---

## 4. 교차검수 지적사항 해소 여부

### 백엔드 (review-backend.md)

| ID | 지적 | 판정 | 현재 근거 |
|---|---|---|---|
| H1 | well-known 라우트 누락(발견 404) | ✅ 해소 | 두 라우트 생성, 빌드 라우트 표 확인, `route.test.ts`·`proxy-redirect.test.ts:29`(프록시 통과 200) |
| H2 | CSRF 검사기 미등록으로 빌드 차단 | ✅ 해소 | `csrf-guard-scan.mjs:22,141`, `--strict` 통과, 부정 사례 7종 테스트 |
| M1 | 철회 후 자동 승인으로 영구 403 | ⚠️ 부분 | 철회 API(`grant-service.ts:34-46`: 로컬을 먼저 막고 provider 동의 삭제, 재시도로 복구, 404 허용)와 재동의 시 `revoked_at:null` 복원(`consent-service.ts:65-69`)은 맞게 구현됐다. 그러나 **UI가 없어 실제로 호출할 수 없고**(G1), 운영자가 DB만 바꾸는 경로는 여전히 영구 403이다 |
| M2 | 무작위 kid로 JWKS 재조회 증폭 | ✅ 해소 | `token-claims.ts:12` kid 형식 상한 + `jwks-fetch.ts` 키 세트 60초 캐시·동시 합치기(`jwks-fetch.test.ts` 2건) |
| M3 | 프록시 `buildLoginUrl` 미사용 | ✅ 해소 | `proxy.ts:31,38`. 갱신된 세션 쿠키를 redirect 응답에 이관(`:39`). 세 분기 통합 테스트 |
| L1 | 080 SQL 정규식 검사뿐 | ❌ 미해소 | G2 |
| L2 | 동의 오류 로그 없음 | ❌ 미해소 | G3 |
| L3 | 입력 검증 중복·본문 재구성 | ❌ 미해소 | G4 |
| L4 | `already_approved` 복귀 주소는 스킴만 검사 | — (P2 실측 항목) | 코드 변경 불필요로 판정됨. P2에 "다른 계정 세션으로 같은 ID 조회" 실측 필요 |

### 프론트 (review-frontend.md)

| # | 지적 | 판정 | 현재 근거 |
|---|---|---|---|
| 1 | 화면 이탈 뒤 늦은 응답이 외부로 이동시킴 | ✅ 해소 | `use-oauth-consent.ts:39-60`: `AbortController`를 `apiMutate` 4번째 인자로 전달하고, 언마운트·ID 변경 시 abort한 뒤 응답 후 `aborted`를 재확인한다. `forId`로 이전 요청 상태를 숨긴다(`:26-33,76`). `apiMutate`는 abort 시 throw하지 않고 `{ok:false}`를 반환한다(`csrf-client.ts:150`) |
| 2 | 같은 요청에서 `getUser` 이중 호출 | ✅ 해소 (⚠️ 조건부) | `oauth/consent/page.tsx:17-25` `getClaims()`. 운영 서명키가 비대칭일 때만 효과가 있다(§3 원칙 4) |
| 3 | 처리 중 상태가 보조기술에 전달되지 않음 | ❌ 미해소 | G5 |
| 4 | 간격 수치 불일치 | ❌ 미해소 | G6 |
| 5 | 프록시 단일 복귀 계약 미연결 | ✅ 해소 | 백엔드 M3와 동일 |

**요약**: 지적 14건(L4 제외 13건) 중 해소 7 · 부분 1 · 미해소 5. 미해소 5건은 모두 MED 이하이지만, **유일한 부분 해소 M1이 새 Gap G1(HIGH)을 만들었다.**

---

## 5. 종합 의견 및 남은 수정 우선순위

### 종합
- 핵심 보안 경로는 설계와 일치하고 설계보다 견고하다. 토큰 검증(ES256 강제·폴백 차단·JWKS 증폭 차단), grant 기반 권한, 동의 결정 순서(grant 먼저 기록, 거부는 grant 미변경, 복귀 주소 정확 일치), 공용 복귀 계약이 여기에 해당한다. 교차검수의 HIGH 2건(H1·H2)은 해소됐고 빌드·CSRF strict·타입·린트·테스트 38건이 모두 통과한다.
- 남은 핵심은 **M1을 고치면서 설계 밖에 생긴 `/api/oauth/grants`**다. 근본 방향(철회할 때 provider 동의도 함께 삭제)은 맞다. 하지만 설계서 갱신과 호출 경로(UI)가 빠져서 "고쳤지만 쓸 수 없는" 상태이고, API 보안 체크리스트(dead endpoint)에도 걸린다.
- **이 결과는 로컬 일치율이다.** 080 운영 미적용, Supabase OAuth Server 설정, U1(토큰에 `client_id` claim이 있는지, `authorization_id` 형식)·U2(서명키 방식·`NEXT_PUBLIC_APP_URL`)·U3(커넥터 등록 방식)이 미실측이므로 **웹 연결 "완료"가 아니다**(설계 §10.5, 규칙 0-1). U1이 설계 가정과 다르면 모든 OAuth 요청이 401로 기본 거부된다(안전 측 실패).

### 남은 수정 우선순위

| 순위 | 항목 | 이유 | 비고 |
|---|---|---|---|
| **1** | **G1 처리 방향 결정 → 설계서 갱신** | HIGH. 계약서·코드 불일치 + dead endpoint. 배포 전 해소 필요 | **대장 결정 필요.** 추천: API를 유지하고 설계서 §2.1·§10.2에 "철회 = `/api/oauth/grants`, 로컬 차단 → provider 동의 삭제"를 반영한 뒤, 최소 UI(설정 화면의 연결 앱 목록 + 철회 버튼)를 같은 배포에 넣는다. 탈락안: 엔드포인트 제거 — M1(영구 403)을 되돌릴 수단이 다시 사라지므로 근본 해결이 아님. 탈락안: 운영자용 내부 비밀 경로 — 사용자 본인 세션이 필요한 `revokeGrant`를 운영자가 대신 호출할 수 없음(SDK가 세션 토큰을 요구, `GoTrueClient.ts:3903-3906`) |
| **2** | G2 080을 PGlite 실행 검증에 등록 | 운영 DB 구조 변경 전 필수. 정규식 게이트 우회 가능 | 적용·재적용(멱등), anon/authenticated select·insert 거부, service_role 허용, users 삭제 시 cascade 단언 |
| 3 | G3 동의·철회 오류 로그 | P2 실측의 진단 단서. P2 전에 필요 | `{ id: id.slice(0,8), status, name }`만 남긴다. `redirect_url`·토큰 금지 유지 |
| 4 | G5 접근성(`aria-busy`, 처리 중 `role="status"` 상시 마운트, 안내를 그린 뒤 이동) | 설계 §7.1 부분 이행 | 공용 `Button` 로딩 안내는 다른 화면에도 영향이 있으므로 공용 수정 여부를 별도로 판단 |
| 5 | G6 간격 10/20/30 정리, G4 입력 검증 한 곳으로 | 일관성 | 동작 영향 없음 |
| P2 | 080 운영 적용(baseline·백업·승인), Supabase OAuth Server·동적 등록·서명키 확인, 실웹 왕복(claude.ai·ChatGPT), U1~U3·L4 실측 | 완료 판정 조건 | 운영 실화면 확인 전에는 "완료" 보고 금지 |

### 미검증 전제 (⚠️ 이 분석으로 판정 불가)
- ⚠️ 운영 Supabase의 JWT 서명키 방식(비대칭 여부). 이에 따라 프론트 지적 2의 해소 효과가 달라진다.
- ⚠️ 운영 DB에 `public.current_user_is_active()`가 있는지. 코드상으로는 071·079에서 정의·사용하지만 운영 반영은 미확인이다(Supabase MCP 미인증으로 조회 불가).
- ⚠️ 실제 OAuth 토큰 claim·`authorization_id` 형식(U1), 커넥터 등록 방식(U3).
