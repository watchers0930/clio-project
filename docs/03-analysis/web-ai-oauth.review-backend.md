# 웹 AI OAuth 연결 — 백엔드 교차검수 (Claude → Codex 구현분)

작성일: 2026-12-01
대상: 커밋되지 않은 변경분(`git status`) 중 백엔드 — `src/app/api/{mcp,oauth}`, `src/lib/{oauth,http,auth}`, `src/types/oauth.ts`, `src/lib/supabase/supabase-database.ts`, `supabase/migrations/080_oauth_autolog_grants.sql`, 설계상 백엔드 담당인 `src/proxy.ts`·`scripts/csrf-guard-scan.mjs`
기준: [claude.design.md](../02-design/features/claude.design.md), 플랫폼 5대 원칙
방식: 코드 정독 + 직접 실행(관련 테스트 29건, `tsc --noEmit`, `check-csrf-guard --strict`) + SDK 원문(`@supabase/auth-js` 2.100.0) 대조. **코드는 수정하지 않았다.**

## 실행 결과 (✅ 직접 확인)

| 항목 | 결과 |
|---|---|
| 관련 테스트 29건 (`lib/oauth/*`, `mcp-auth-guard`, `oauth-token-guard`, `safe-redirect`, `api/oauth/consent`, `api/mcp`, `mcp/server`, `token-guard`) | 29/29 통과 |
| `npx tsc --noEmit` | 오류 0 |
| `node scripts/check-csrf-guard.mjs --strict` | **❌ 실패 — `미보호 POST /api/mcp`로 빌드 차단** (H2) |
| 파일 길이 | 신규 백엔드 파일 모두 ≤82줄 |

---

## 지적 사항 (심각도순)

### [HIGH] H1. 공개 메타데이터 라우트 누락 — OAuth 발견 경로가 404
- **파일:라인**: `src/app/.well-known/oauth-protected-resource/route.ts`, `[...path]/route.ts` — **파일 없음** (설계 §3.2, §5.2). `src/lib/oauth/resource-metadata.ts:9` `resourceMetadataResponse()`는 호출하는 곳이 없음(죽은 코드).
- **문제**: `/api/mcp`의 401은 `src/lib/oauth/resource-metadata.ts:7`에서 `resource_metadata="https://…/.well-known/oauth-protected-resource"`를 알려 주지만, 그 주소는 404다. claude.ai·ChatGPT 커넥터는 이 문서로 인가 서버(Supabase)를 찾으므로 **OAuth 연결이 시작조차 되지 않는다**. 테스트는 lib 함수만 단위로 검사해서 통과한다(초록불이 기능 부재를 가림).
- **수정 제안**: 설계 §3.2대로 두 라우트를 만들고 둘 다 `resourceMetadataResponse()`만 반환(`export const runtime = 'nodejs'`, GET만). 프록시가 점(`.`) 포함 경로를 건너뛰는지 확인(F6, `src/proxy.ts:19` — ✅ 건너뜀). 라우트 수준 테스트 1건(200·본문·`Cache-Control`, 경로 삽입형 변형 동일 본문)을 추가.

### [HIGH] H2. CSRF 검사기 미등록 — `prebuild`가 실패해 빌드·배포 불가
- **파일:라인**: `scripts/csrf-guard-scan.mjs:21, 27, 140` (변경 없음), `src/app/api/mcp/route.ts:7`, `package.json:9`
- **문제**: `/api/mcp`의 가드가 `withPersonalToken`에서 `withMcpAuth`로 바뀌었는데, 검사기의 `GUARD_MODULES`에 `withMcpAuth`가 없다. 실행 결과 `미보호 POST /api/mcp`가 나오고, `prebuild`에 `check-csrf-guard --strict`가 걸려 있어서 **`npm run build`가 막힌다**. 설계 §6의 부정 테스트(다른 경로의 `withMcpAuth`, 다른 모듈에서 같은 이름 import, `if` 누락, 가드 앞 본문 읽기, 재내보내기)도 추가되지 않았다.
- **수정 제안**: `GUARD_MODULES.withMcpAuth = "@/lib/http/mcp-auth-guard"`를 추가하고, `:140`의 개인 토큰 전용 제한을 `withPersonalToken || withMcpAuth`로 넓힌다(`PERSONAL_TOKEN_ROUTES` 밖이면 `unprotected`). `scripts/csrf-guard-scan.test.mjs`에 §6 부정 사례 5건을 추가.

### [MED] M1. 철회된(또는 없는) grant를 사용자가 다시 만들 수 없음 — Supabase 자동 승인이 동의 API를 건너뜀
- **파일:라인**: `src/lib/oauth/consent-service.ts:51` (`already_approved` 분기), `:62`(결정 시 409), `:63-71`(grant upsert는 동의 POST에서만)
- **근거**: ✅ SDK 타입 주석 `auth-js/src/lib/types.ts` `OAuthRedirect`: "returned … 1. User already consented to these scopes (auto-approved)". 이미 동의한 (사용자, 클라이언트)는 Supabase가 동의 화면 없이 `redirect_url`(인가 code 포함)을 바로 준다.
- **문제**: grant 기록은 `decideConsent`의 approve에서만 생긴다. 그래서 ① 운영자가 `revoked_at`을 설정해 철회한 뒤 사용자가 다시 연결하거나, ② 080 적용 전에 Supabase 동의만 남은 경우, Supabase는 자동 승인하고 토큰을 발급하지만 grant가 없어 `/api/mcp`는 **영구 403**이 된다. 사용자가 이를 풀 수 있는 수단이 없다(동의 화면은 "계속" 버튼만 보여 줌). 설계 §2.1의 "철회 = `revoked_at` 설정"은 사실상 되돌릴 수 없는 영구 차단이다.
- **수정 제안**(택1, 설계 갱신 필요): (a) `loadConsentState`의 `already_approved` 분기에서 해당 사용자의 grant를 조회하고, 없거나 철회됐으면 "다시 허용" 동작을 별도로 제공(그런데 Supabase 인가는 이미 끝났으므로 grant만 재생성 — 다만 이 인가에 대한 client_id를 알 수 없으므로 별도 흐름이 필요). (b) 철회 시 Supabase 쪽 동의(`auth.oauth` 동의 철회 API, ⚠️ 2.100.0 존재 여부 미확인)도 함께 삭제해 다음 연결이 반드시 동의 화면을 거치게 한다. **(b)가 근본안**: 철회 시 두 저장소를 함께 지워야 상태가 어긋나지 않는다. 최소한 설계 §10의 잔여 위험에 이 사실을 명시할 것.

### [MED] M2. 서명 전에 무작위 `kid`로 JWKS 재조회를 강제할 수 있음(인증 전 증폭)
- **파일:라인**: `src/lib/oauth/token-claims.ts:12` (kid는 "비어 있지 않은 문자열"만 확인), `src/lib/oauth/token-verifier.ts:32`; SDK `auth-js/src/GoTrueClient.ts:3920-3955` (`fetchJwk` — 캐시에 없는 kid면 **TTL과 무관하게 매번** `/.well-known/jwks.json`을 다시 받음)
- **문제**: 인증 없는 요청자가 `{"alg":"ES256","kid":"<무작위>"}` 헤더의 가짜 JWT를 반복해서 보내면, 요청마다 Supabase로 JWKS 요청이 나간다. 사전 헤더 검사(설계 §5.3-2)가 "네트워크 호출 차단"을 목표로 했지만 이 경로는 막지 못한다. Supabase 측 요청 제한에 걸리면 정상 사용자 검증까지 503이 날 가능성이 있다(⚠️ Supabase JWKS 엔드포인트 한도는 미확인).
- **수정 제안**: `kid` 형식 상한(예: `^[A-Za-z0-9_-]{1,64}$`) + 모듈 수준에서 "최근 N초 안에 이미 재조회했고 여전히 없는 kid"는 네트워크 없이 401(음성 캐시, 예: 60초). 또는 `/api/mcp`에서 OAuth 검증 실패 횟수 기준의 IP 요청 제한(기존 `consume_rate_limit` 재사용 검토).

### [MED] M3. 프록시가 공용 복귀 계약(`buildLoginUrl`)을 쓰지 않음 — 설계 §4 미이행
- **파일:라인**: `src/proxy.ts:30-32, 39-42` (변경 없음), `src/lib/auth/safe-redirect.ts:3` (`buildLoginUrl` 호출하는 곳 없음)
- **문제**: 설계 §4.1 "로그인 URL은 `redirect=<경로+쿼리>` 하나만"과 §4.2 "프록시 세 분기 모두 `buildLoginUrl`"이 이행되지 않았다. 지금은 `/login?authorization_id=A&redirect=/oauth/consent` 형태가 되고, 로그인 화면의 구 링크 하위호환(`resolvePostLoginPath`의 `legacyRest`)이 우연히 복원해 줘서 동작한다. Supabase 미설정 분기(`:30-32`)는 복귀값을 아예 버린다. 공용 함수 한 벌이 사용되지 않아 중복·이탈 위험이 있다.
- **수정 제안**: 세 분기를 `NextResponse.redirect(buildLoginUrl(request.nextUrl, pathname, request.nextUrl.search))`로 교체하고, 프록시 테스트(쿼리 포함 왕복)를 추가한다.

### [LOW] L1. 080 SQL 검증이 정규식 부분 일치뿐 — 실제 실행 검증 없음
- **파일:라인**: `src/lib/oauth/grants-migration.test.ts:5-17`, `scripts/check-security-migrations-sql.mjs` (080 미등록)
- **문제**: 문자열 패턴만 확인해서 뒤에 `grant select … to authenticated`가 붙거나 `current_user_is_active()`가 대상 DB에 없어도 통과한다(규칙 0-5의 "CI 게이트가 substring으로 우회 가능" 사례와 같은 유형). 설계 §2.1은 기존 PGlite 실행 검사 등록을 요구했다.
- **수정 제안**: PGlite 검사에 080을 추가해서 실제 적용·재적용(멱등), `authenticated`/`anon`의 select·insert 거부, `service_role` 허용, users 삭제 시 cascade를 단언한다.

### [LOW] L2. 동의 오류 로그가 전혀 없음 — 운영 진단 불가
- **파일:라인**: `src/lib/oauth/consent-service.ts:17-22, 78-81`
- **문제**: 설계 §3.4는 "오류 로그에 `authorization_id` 앞 8자와 SDK 오류 상태만" 남기라고 했지만 로그가 하나도 없다. P2 운영 실측(U1~U3)에서 503·404의 원인(Supabase 설정인지 형식인지)을 구분할 단서가 없다.
- **수정 제안**: `sdkError`와 마지막 catch에서 `{ id: id.slice(0,8), status, name }`만 `console.warn` (`redirect_url`·토큰은 금지 유지).

### [LOW] L3. 입력 검증 중복 + 우회적 본문 재구성
- **파일:라인**: `src/app/api/oauth/consent/route.ts:13-14`, `src/lib/oauth/consent-service.ts:60`
- **문제**: `consentInput`을 라우트와 서비스에서 두 번 호출하고, `boundedText` 결과를 다시 `new Request(...)`로 감싸 `readBody`에 넘긴다. 동작은 맞지만 불필요하다.
- **수정 제안**: 서비스에서 한 번만 검증(서비스가 외부 진입점이므로 서비스 쪽 유지). 본문은 `JSON.parse(await boundedText(request, 4096))` + 객체 검사로 바로 처리(또는 `boundedJson`에 limit 인자 추가해 재사용).

### [LOW] L4. `already_approved`의 복귀 주소는 스킴만 검사
- **파일:라인**: `src/lib/oauth/consent-service.ts:51`, `src/lib/oauth/consent-input.ts:12-13`
- **문제**: 이 분기에는 등록 주소가 없어서 `https`·자격정보만 확인하고, 사용자 소유 확인(`data.user.id`)도 할 수 없다. Supabase가 세션 사용자 기준으로만 응답한다는 전제에 기댄다(⚠️ U1 — 운영에서 확인 필요). 화면이 자동 이동하지 않고 버튼을 거치게 한 설계(§3.3)로 위험은 낮다.
- **수정 제안**: P2 실측 항목에 "다른 계정 세션으로 같은 `authorization_id` 조회 시 응답"을 추가. 코드 변경은 불필요.

---

## 설계 일치 점검 (✅ 일치 / ❌ 불일치)

| 설계 | 판정 | 근거 |
|---|---|---|
| §2.1 080 테이블·RLS·권한 회수·restrictive 정책·cascade | ✅ | `080_oauth_autolog_grants.sql:5-20` (실행 검증은 L1) |
| §2.2 공용 타입 | ✅ | `src/types/oauth.ts` — 설계와 필드·코드 동일 |
| §3.1 `authorization_id` 정규식, SDK 호출 전 거부 | ✅ | `consent-input.ts:3-5`, `consent-service.ts:46, 60` |
| §3.2 well-known 라우트 | ❌ | H1 |
| §3.3 `loadConsentState` 순서(ID→활성→상세→소유) | ✅ | `consent-service.ts:46-52` |
| §3.4 `withMutation` 첫 문장, 4KB, 재조회, grant 실패 시 approve 미호출, deny는 grant 미변경, 등록 주소 일치 502, `no-store` | ✅ | `route.ts:10-21`, `consent-service.ts:61-77` |
| §3.4 오류 로그 | ❌ | L2 |
| §3.5 401/403/503 표, `WWW-Authenticate`, 쿠키 폴백 없음, PAT 실패 시 OAuth 미시도 | ✅ | `mcp-auth-guard.ts:15-29`, `oauth-token-guard.ts:21-32` |
| §4 프록시 `buildLoginUrl` | ❌ | M3 |
| §5.3 ES256·kid 사전 검사, 모듈 단일 클라이언트, `getUser` 폴백 차단(JWKS 외 fetch 401), 사후 alg 재확인, iss·aud·role·sub·exp·iat·client_id | ✅ | `token-claims.ts:6-24`, `token-verifier.ts:6-44` — 폴백 차단을 fetch 수준에서 한 것은 설계보다 견고함 |
| §5.3-6 사용자·grant `Promise.all`, PAT 테이블 미접근 | ✅ | `oauth-token-guard.ts:16-20` |
| §6 CSRF 검사기 | ❌ | H2 |
| R9 `lib/http`·`lib/oauth` → `lib/autolog` 의존 금지 | ✅ | 신규 파일 import 정독 — 없음 |

## 보안·성능 요약

- **인증**: 신규 변이는 `POST /api/oauth/consent` 하나이며 `withMutation`(세션·Origin·CSRF·활성)을 첫 문장에서 사용한다. 화면 hook(`src/hooks/use-oauth-consent.ts:39`)이 실제로 호출하므로 죽은 엔드포인트가 아니다. ✅
- **CSRF**: 라우트 자체는 안전하지만 검사기가 깨져 있다(H2).
- **입력 검증·주입**: ID 정규식으로 SDK 경로 주입을 차단(F3). SQL은 PostgREST 빌더만 사용하고 문자열 결합은 없다. ✅
- **토큰**: 토큰·`redirect_url`·시크릿을 로그에 남기지 않는다. 테스트의 `test-only-service-key`는 가짜 값이다. ✅
- **성능**: 요청마다 PK 조회 2회(병렬), JWKS 전역 캐시 사용. N+1이나 중복 호출은 없다. 단, 인증 전 JWKS 재조회 증폭(M2)이 있다. `createAdminSupabaseClient()`를 요청마다 새로 만드는 것은 기존 `token-guard`와 같은 패턴이라 지적하지 않는다.

## 미검증(코드로 확인 불가 — P2 운영 실측)
- ⚠️ 실제 Supabase OAuth 토큰에 `client_id` claim이 있는지, `authorization_id` 형식이 정규식에 맞는지(U1). 없거나 다르면 모든 OAuth 요청이 401·`invalid_request`로 기본 거부된다.
- ⚠️ 이미 처리된 인가를 다시 조회할 때 `redirect_url`을 주는지 오류를 주는지(409 판정 근거).
- ⚠️ 운영 DB에 `current_user_is_active()` 함수가 있는지(079와 같은 전제).

## 결론
핵심 보안 로직(토큰 검증·grant 기반 권한·동의 결정 순서)은 설계와 일치하고 견고하다. 다만 **H1(발견 라우트 누락)과 H2(빌드 차단)** 때문에 이 상태로는 **배포도 웹 연결도 불가능하다**. H1·H2·M3는 설계 이행 누락이므로 그대로 구현하면 된다. M1(철회 후 복구 불가)은 설계 자체의 빈틈이라 수정 전에 대장의 결정이 필요하다.
