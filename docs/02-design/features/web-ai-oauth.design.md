# 클리오 주간업무 자동기록 2차 — 웹 AI OAuth 연결 설계 (공용 계약서)

작성일: 2026-12-01
기획: [claude.plan.md](../../01-plan/features/claude.plan.md)
기준 설계: [deploy-worklog.design.md](./deploy-worklog.design.md) §8, §17, D8, §21·§21.1
대상: 백엔드 구현(Codex) · 프론트엔드 구현(Claude) — **두 쪽 모두 이 문서의 타입·응답·오류 코드를 그대로 따른다.** 계약을 바꿔야 하면 구현 전에 이 문서를 먼저 고친다.

> 이 문서는 설계·스펙만 담는다. UI 구현 코드는 없다.

---

## 0. 설계 근거 — 직접 확인한 사실 (2026-12-01)

| # | 사실 | 근거 | 설계 반영 |
|---|---|---|---|
| F1 | 설치 SDK `@supabase/auth-js`·`supabase-js` 2.100.0, `@supabase/ssr` 0.9.0 | `node_modules/@supabase/*/package.json` | 의존성 업그레이드 없이 구현 |
| F2 | `auth.oauth.getAuthorizationDetails / approveAuthorization / denyAuthorization` 존재. 상세 응답은 `OAuthAuthorizationDetails \| OAuthRedirect` 합집합, 결정 응답은 `OAuthRedirect` | `auth-js/src/GoTrueClient.ts:362-364, 3702-3830`, `lib/types.ts:2052-2118` | §3.3 타입 분기 |
| F3 | 위 세 메서드는 `authorizationId`를 **인코딩 없이** URL 경로에 붙인다 (`/oauth/authorizations/${authorizationId}`) | `GoTrueClient.ts:3723` | `authorization_id` 형식 엄격 검증(경로 주입 차단) — §3.1 |
| F4 | `getClaims(jwt)`는 `alg`가 없거나 `HS*`이거나 `kid`가 없으면 **서명 검증 대신 `getUser(token)` 네트워크 호출로 폴백**한다. `jwt`가 빈 값이면 세션 토큰을 쓴다 | `GoTrueClient.ts:3997-4033` | 호출 전 헤더 사전 거부 + 호출 후 `header.alg==='ES256'` 재확인, 빈 토큰 선거부 — §5.3 |
| F5 | JWKS는 `${supabaseUrl}/auth/v1/.well-known/jwks.json`(고정 프로젝트 URL)에서 받고, **모듈 전역 캐시**(storageKey 기준, 10분 TTL) | `GoTrueClient.ts:193-238, 3920-3940`, `constants.ts JWKS_TTL` | 토큰의 `iss`로 JWKS를 찾지 않음. 검증 클라이언트는 모듈 1개로 재사용 |
| F6 | 프록시는 `/api`·점(`.`) 포함 경로를 건너뜀 → `/.well-known/...`은 로그인 없이 도달. 미인증 시 `redirect=pathname`만 넣고 원래 쿼리는 로그인 URL 최상위에 남음 | `src/proxy.ts:16-21, 37-41` | §4 복귀 계약 |
| F7 | 로그인 화면은 `redirect` + 나머지 쿼리를 `?`로 이어붙임, 잠금 경로(`/account-credentials`, `/memos`) 복귀 금지 | `src/app/(auth)/login/page.tsx:32-41` | §4.2 |
| F8 | `/api/mcp`는 `withPersonalToken` → `boundedText` → `personalMcpHandler(userId, client)` | `src/app/api/mcp/route.ts` | 가드만 교체, 나머지 유지 |
| F9 | PAT 가드 401 본문은 JSON-RPC `-32001`, 헤더 `Bearer error="invalid_token"`, 403(비활성·권한), DB 오류는 `errorResponse` → 503 | `src/lib/http/token-guard.ts` | PAT 경로 무수정 위임 |
| F10 | `withMutation` = 세션 → Origin → CSRF(세션 결합) → `users.is_active` → `{ supabase, admin, userId }` | `src/lib/http/mutation-guard.ts:9-55` | 동의 POST 첫 가드 |
| F11 | CSRF 검사기는 `GUARD_MODULES` 표의 모듈에서 import한 가드 + 다음 문장 `if (X.error) return …` 구조만 보호로 인정. `withPersonalToken`은 `POST /api/mcp`만 | `scripts/csrf-guard-scan.mjs:16-31, 153-170` | 새 가드 등록 — §6 |
| F12 | 정규 앱 주소는 기존 코드가 `NEXT_PUBLIC_APP_URL ?? 'https://clioai.vercel.app'`, 허용 출처 기본값도 `https://clioai.vercel.app` | `api/auth/google/callback/route.ts:15`, `lib/http/mutation-origins.ts:17` | 메타데이터 URL 원천 — §3.5 |
| F13 | 서버 쿠키 클라이언트는 서버 컴포넌트에서 쿠키 쓰기 실패를 무시 | `src/lib/supabase/server.ts:30-37` | 동의 페이지(서버 컴포넌트)에서 SDK 호출 가능 |
| F14 | 079 테이블 표준: RLS on, `public·anon·authenticated` 권한 회수, `service_role`만 접근, `active_user_required` restrictive 정책 | `supabase/migrations/079_weekly_autolog.sql:49-53` | 080 신규 테이블 동일 표준 — §2.1 |
| F15 | 테스트 러너 `tsx --test`, `jose` 미설치 | `package.json:13` | 서명 테스트는 Node WebCrypto로 P-256 키 생성 |

⚠️ **미검증(코드로 확인 불가 — 운영 단계 P2에서 실측)**
- U1. 실제 Supabase OAuth 액세스 토큰의 claim 구성(`client_id`·`aud`·`role`·`session_id`), `authorization_id`의 실제 형식.
- U2. 운영 프로젝트의 OAuth Server 활성·동적 등록·ES256 키 준비 상태, `NEXT_PUBLIC_APP_URL` 운영값.
- U3. claude.ai·ChatGPT 커넥터의 실제 등록 방식(동적 등록 여부)과 쓰기 도구 허용 정책.
→ 설계는 위 항목이 **어느 쪽이어도 기본 거부(fail-closed)** 가 되도록 만든다. 성공 경로는 P2 실측 전까지 "완료"로 보고하지 않는다.

---

## 1. P0 결정 — 권한 근거와 audience (기획 §5)

### 1.1 `autolog:write` 권한 근거 (D-OA1) — ✅ 2026-12-01 대장 승인: **B안으로 변경**

> **결정(12-01)**: 동의 기록 테이블(080)·철회 API를 두지 않는다. 권한 근거 = 클리오 동의 화면을 거쳐 발급된 OAuth 토큰(`client_id` 클레임 필수 — Supabase 문서상 일반 로그인 토큰에는 없음) + `users.is_active`. 동의·철회의 단일 출처는 Supabase grant(`revokeGrant` = 세션·갱신 토큰 즉시 무효). 대가: 철회 후 기존 접근 토큰은 만료(운영 `JWT_EXP` 3600초)까지 유효 / 클리오에 주간업무 외 용도의 OAuth 앱이 생기면 권한 분리 재검토. 아래 A안 비교는 당시 기록으로 남긴다.

#### (당시 기록) 클리오 서버의 동의 기록안

Supabase OAuth는 표준 scope만 지원하므로 토큰 자체에서 업무 권한을 읽을 수 없다. 그래서 **클리오 동의 화면에서 사용자가 "주간업무 조회·등록·삭제"를 명시적으로 허용한 (사용자, client_id) 쌍을 서버 DB에 기록**하고, MCP 가드는 검증된 토큰의 (`sub`, `client_id`)로 그 기록을 확인한다.

| 대안 | 판정 | 이유 |
|---|---|---|
| **A. 동의 기록 테이블 `oauth_autolog_grants` (채택)** | ✅ | 사용자 명시 동의가 근거. 동적 등록으로 client_id가 사용자마다 달라도 동작. 기록 없으면 403(기본 거부). 사용자별·클라이언트별 철회 가능 |
| B. client_id 허용 목록 env | ❌ | 동적 등록이면 client_id를 미리 알 수 없음(Claude 웹은 사용자별 등록 가능성, U3). env 변경은 기획 제외 범위 |
| C. `users.is_active` + `autolog_settings.enabled`만으로 허용 | ❌ | 기획 §5.1 금지 사항(로그인·활성만으로 업무 권한 부여) — 다른 목적의 OAuth 클라이언트 토큰도 쓰기 권한을 얻게 됨 |
| D. Auth Hook으로 커스텀 claim 주입 | ❌ | 대시보드·Hook 설치 필요(기획 제외), 토큰 수명 동안 철회 불가 |

**⚠️ 범위 충돌 — 대장 승인 필요:** 기획 §2.3은 "DB 마이그레이션 제외"다. A안은 신규 테이블 1개(`080_oauth_autolog_grants.sql`)가 필요하다.
- 제안: 이번 구현에서 **마이그레이션 파일 작성 + SQL 정적 검사 + 로컬/preview 검증까지** 포함, **운영 적용은 별도 승인 단계**(baseline·백업 후).
- 운영 미적용 상태에서도 가드는 테이블 조회 실패 → 503으로 **기본 거부**되므로 PAT 경로·기존 기능은 영향 없음.
- 승인되지 않으면 OAuth 경로는 "권한 근거 없음 → 항상 403"이 되어 2차 목표(웹 연결)는 달성 불가. 이 경우 화면·discovery·서명 검증만 구현하고 미완으로 보고한다.

### 1.2 audience·리소스 한정 정책 (D-OA2)

Supabase는 리소스 전용 audience(RFC 8707)를 발급하지 않는 것으로 기록돼 있다(⚠️U1). 그래서 **audience 단독이 아니라 아래 조건의 결합**으로 "클리오 MCP용으로 사용자가 허용한 토큰"을 판정한다.

1. 서명: `header.alg === 'ES256'`, `header.kid` 존재, JWKS 서명 검증 성공(F4·F5).
2. `iss === ${NEXT_PUBLIC_SUPABASE_URL}/auth/v1` (정확 일치, 끝 `/` 정규화).
3. `aud === 'authenticated'` 또는 배열이면 `'authenticated'` 포함. 그 밖 401.
4. `role === 'authenticated'`, `sub`는 UUID, `exp`·`iat` 숫자(`exp > now`는 SDK, `iat <= now + 60s` 서버).
5. **`client_id`가 비어 있지 않은 문자열** — 없으면 일반 로그인 세션 JWT이므로 401 (`invalid_token`).
6. (`sub`, `client_id`)에 대해 `oauth_autolog_grants`의 활성 기록 존재 — 없으면 403 (`insufficient_scope`).

잔여 위험(설계 기록): 같은 Supabase 프로젝트에 MCP 외 OAuth 클라이언트가 생기면 그 토큰도 1~5를 통과한다. 6(클리오 동의 화면에서 주간업무 권한을 허용한 쌍만)으로 한정되므로 수용. 클리오에 다른 OAuth 용도가 추가될 때 이 정책을 재검토한다.

### 1.3 scope 광고

- 동의 요청의 `scope`는 Supabase 표준값을 **원문 그대로 표시**하고, 클리오가 추가로 부여하는 권한("주간업무 조회·등록·삭제")을 별도 문단으로 명시한다.
- 메타데이터·challenge에 `autolog:write`를 광고하지 않는다. `scopes_supported`는 **생략**한다.

---

## 2. 데이터 모델

### 2.1 신규 테이블 — `080_oauth_autolog_grants.sql` (⚠️ 운영 적용은 별도 승인)

```sql
create table if not exists public.oauth_autolog_grants (
  user_id    uuid not null references public.users on delete cascade,
  client_id  text not null check (char_length(client_id) between 1 and 200),
  client_name text check (client_name is null or char_length(client_name) <= 200), -- 감사용 표시명(신뢰 근거 아님)
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (user_id, client_id)
);
```
- RLS·권한: 079와 동일 표준(F14) — RLS on, `public·anon·authenticated` 회수, `service_role`만, `active_user_required` restrictive 정책.
- 쓰기 주체: 동의 API(서버, admin 클라이언트)만. 읽기 주체: MCP OAuth 가드(admin)만.
- 수명주기: 사용자 삭제 시 cascade. 철회 화면은 기획 제외 범위 — **잔여 과제로 기록**(현재 철회 수단 = 운영자가 `revoked_at` 설정, 또는 비활성화).
- 규모: PK 조회 1회/요청. 인덱스 추가 불필요.
- 롤백: `drop table public.oauth_autolog_grants;` (다른 객체 의존 없음).
- 정적 검사: 기존 `scripts/check-security-migrations-sql.mjs` 패턴으로 RLS·권한 회수 확인을 추가하거나 동일 검사에 테이블 등록.

### 2.2 타입 정의 — `src/types/oauth.ts` (프론트·백엔드 공용, 업무 로직 없음)

```ts
/** 동의 화면에 서버가 넘기는 표시 정보 — 모두 Supabase 서버 조회 결과에서만 만든다 */
export interface OAuthConsentView {
  authorizationId: string;
  clientName: string;          // 없으면 '이름 없는 앱'
  clientId: string;
  clientUri: string | null;    // 표시용, 링크 신뢰 배지 아님
  redirectUri: string;         // 등록된 복귀 주소(쿼리 없음)
  scopes: string[];            // 원문 scope 공백 분리
  userEmail: string;
}

/** 동의 페이지 서버 렌더 결과 — 화면은 이 판별 합집합만 처리한다 */
export type OAuthConsentPageState =
  | { kind: 'consent'; view: OAuthConsentView }
  | { kind: 'already_approved'; redirectUrl: string }   // SDK가 완료 URL만 돌려준 경우
  | { kind: 'error'; code: OAuthConsentErrorCode; message: string };

export type OAuthConsentAction = 'approve' | 'deny';

export interface OAuthConsentDecisionRequest {
  authorization_id: string;
  action: OAuthConsentAction;
}

export interface OAuthConsentDecisionData {
  redirect_url: string;
  action: OAuthConsentAction;
}

export type OAuthConsentErrorCode =
  | 'invalid_request'       // ID 누락·중복·형식 오류, action 오류
  | 'not_found'             // 만료·존재하지 않음
  | 'already_processed'     // 이미 허용·거부된 요청(재전송·중복 클릭)
  | 'forbidden'             // 다른 사용자의 요청, 비활성
  | 'unsafe_redirect'       // SDK redirect_url 이 등록 주소와 불일치·비허용 스킴
  | 'unavailable';          // Supabase·DB 장애
```

서버 내부 타입(`lib`에만, 화면 미노출):
```ts
// src/lib/http/mcp-auth-guard.ts 반환
type McpAuthResult =
  | { error: NextResponse; userId: null; method: null }
  | { error: null; userId: string; method: 'pat' | 'oauth' };

// src/lib/oauth/token-claims.ts
interface VerifiedOAuthClaims { sub: string; clientId: string; exp: number; iat: number; }
```

---

## 3. API 스펙

공통: 성공 `{ success: true, data }`, 실패 `{ success: false, error: string, code?: string }`(기존 `ok`/`fail`/`errorResponse` 표준). 단 `/api/mcp`의 401은 기존 JSON-RPC 본문 계약 유지.

### 3.1 공통 입력 규칙 — `authorization_id`

- 정규식 `^[A-Za-z0-9_-]{1,128}$` (UUID 포함). 그 외(`/`, `.`, `%`, 공백 등)는 SDK 호출 전에 `invalid_request`. (F3 경로 주입 차단)
- 쿼리에서는 `searchParams.authorization_id`가 **문자열 1개**일 때만 유효(배열=중복 → `invalid_request`).
- ⚠️U1: 실제 형식이 이 규칙을 벗어나면 기본 거부(오류 화면)가 되고 P2에서 규칙을 조정한다.

### 3.2 `GET /.well-known/oauth-protected-resource`

| 항목 | 내용 |
|---|---|
| 인증 | 불필요(공개). 프록시는 점 포함 경로라 통과(F6) |
| Query | 없음(무시) |
| 응답 200 | `application/json`, `Cache-Control: public, max-age=300` |
| 파일 | `src/app/.well-known/oauth-protected-resource/route.ts` (본문 구성은 `lib/oauth/resource-metadata.ts`) |

```json
{
  "resource": "https://clioai.vercel.app/api/mcp",
  "authorization_servers": ["https://<project-ref>.supabase.co/auth/v1"],
  "bearer_methods_supported": ["header"],
  "resource_name": "CLIO 주간업무"
}
```
- `resource` = `canonicalAppOrigin() + '/api/mcp'`. `canonicalAppOrigin()`은 `NEXT_PUBLIC_APP_URL`을 origin으로 파싱(https만, 경로·자격 무시), 없거나 비정상이면 `https://clioai.vercel.app`(F12와 동일 원천). **요청 Host 헤더 사용 금지.**
- `authorization_servers` = `NEXT_PUBLIC_SUPABASE_URL` origin + `/auth/v1`. 미설정이면 **503** `{ success:false, error:'인증 서버 설정이 없습니다.' }` (빈 목록 응답 금지).
- `scopes_supported` 생략(§1.3). 토큰·사용자·비밀값 없음.
- 경로 접미 변형(`/.well-known/oauth-protected-resource/api/mcp`)도 같은 본문 반환 — MCP 클라이언트가 경로 삽입형으로 찾는 경우 대비. 파일: `src/app/.well-known/oauth-protected-resource/[...path]/route.ts`가 같은 lib 함수 호출(중복 구현 금지).

### 3.3 동의 화면 데이터 — `/oauth/consent` (서버 컴포넌트 페이지, API 아님)

| 항목 | 내용 |
|---|---|
| 경로 | `GET /oauth/consent?authorization_id=<id>` |
| 인증 | 쿠키 세션 필요. 미인증 → 프록시가 `/login?redirect=<인코딩된 경로+쿼리>` (§4) |
| 서버 처리 | `lib/oauth/consent-service.ts`의 `loadConsentState(supabase, userId, rawId)` → `OAuthConsentPageState` |
| 파일 | `src/app/(auth)/oauth/consent/page.tsx` (조회·분기만, 50줄 내외) |

`loadConsentState` 처리 순서:
1. `authorization_id` 검증(§3.1) — 실패 `error/invalid_request`.
2. `users.is_active` 확인 — 비활성 `error/forbidden`, 조회 실패 `error/unavailable`.
3. `supabase.auth.oauth.getAuthorizationDetails(id)`.
   - `error` → 상태 404/400 계열 `not_found`, 401 계열 → 로그인 재진입 안내(`forbidden`), 그 밖 `unavailable`.
   - `'redirect_url' in data` → `already_approved` (URL은 §3.4의 `assertSafeOAuthRedirect`로 검사, 실패 `unsafe_redirect`).
   - 상세 → `data.user.id !== userId` 이면 `forbidden`. 정상이면 `consent` + `OAuthConsentView`.
4. 응답은 사용자별 — 페이지는 `dynamic`(캐시 금지), 공유 캐시에 저장하지 않음.

`already_approved`일 때 화면은 **자동 이동하지 않고** "이미 연결을 허용한 앱입니다 — 계속" 버튼으로 이동(사용자 눈에 보이는 단계 유지).

### 3.4 `POST /api/oauth/consent`

| 항목 | 내용 |
|---|---|
| 인증 | 필요 — 첫 문장 `const guard = await withMutation(request); if (guard.error) return guard.error;` (세션·Origin·CSRF·활성) |
| 헤더 | `x-csrf-token` (프론트는 `apiMutate` 사용) |
| Request body | `{ "authorization_id": string, "action": "approve" \| "deny" }` — 그 외 키 무시, `readBody`로 JSON 객체 강제, 본문 4KB 상한 |
| 파일 | `src/app/api/oauth/consent/route.ts`(가드·입력·응답만) → `lib/oauth/consent-service.ts`의 `decideConsent()` |

처리 순서 (`decideConsent(guard.supabase, guard.admin, guard.userId, input)`):
1. 입력 검증: `authorization_id`(§3.1), `action ∈ {approve, deny}` → 실패 400 `invalid_request`.
2. **상세 재조회**(화면 때 값 신뢰 금지): `getAuthorizationDetails(id)`.
   - 오류 → 404 `not_found` / 503 `unavailable`.
   - `redirect_url`만 옴(이미 처리) → 409 `already_processed` "이미 처리된 요청입니다 — 앱에서 다시 연결해 주세요". 성공으로 꾸미지 않음.
   - `details.user.id !== userId` → 403 `forbidden`.
3. `approve`:
   1. `admin.from('oauth_autolog_grants').upsert({ user_id, client_id: details.client.id, client_name, granted_at: now, revoked_at: null })` — 실패 시 503, **Supabase 승인 호출하지 않음**(권한 없는 토큰 발급 방지 순서).
   2. `supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })`.
   - 승인 실패 시 grant 행은 남는다: grant 단독으로는 토큰이 없어 의미 없고, 같은 앱 재연결 시 재사용되므로 수용(설계 결정).
4. `deny`: `denyAuthorization(id, { skipBrowserRedirect: true })`. grant 테이블은 **건드리지 않음**(기존 연결 철회는 범위 밖).
5. 응답 URL 검사 `assertSafeOAuthRedirect(redirectUrl, details.redirect_uri)`:
   - `new URL()` 파싱 성공, 스킴 `https:` (예외: `http:` + 호스트 `localhost`/`127.0.0.1`), 자격정보 없음.
   - `origin + pathname`이 `details.redirect_uri`(정규화)와 **정확히 일치**.
   - 실패 → 502 `unsafe_redirect`, URL은 반환하지 않음.
6. 성공 200 `{ success: true, data: { redirect_url, action } }`.

| 상태 | code | 언제 |
|---|---|---|
| 400 | `invalid_request` | ID·action 오류, JSON 아님 |
| 401 | — | 세션 없음(`withMutation`) |
| 403 | `csrf_invalid` / `actor_inactive` / `forbidden` | CSRF·Origin·비활성·타인 요청 |
| 404 | `not_found` | 만료·없음 |
| 409 | `already_processed` | 이미 처리됨 |
| 502 | `unsafe_redirect` | SDK 복귀 URL 검사 실패 |
| 503 | `unavailable` | Supabase·DB 장애 |

로그 금지: `redirect_url` 전체(인가 code 포함), Bearer, 세션 토큰. 오류 로그에는 `authorization_id` 앞 8자와 SDK 오류 상태만.

### 3.5 `POST /api/mcp` (변경)

| 항목 | 내용 |
|---|---|
| 인증 | 필요 — `Authorization: Bearer <clio_pat_… 또는 Supabase OAuth 액세스 토큰>`. **쿠키 폴백 없음** |
| Request body | 기존 MCP JSON-RPC 그대로(64KB 상한, `boundedText`) |
| 응답 | 기존 MCP 응답 그대로 |
| 파일 | `src/app/api/mcp/route.ts` — 첫 문장만 `const auth = await withMcpAuth(request); if (auth.error) return auth.error;`로 교체 |

| 조건 | 상태 | 본문 | `WWW-Authenticate` |
|---|---|---|---|
| Authorization 없음 | 401 | 기존 JSON-RPC `-32001` | `Bearer resource_metadata="<META>"` |
| PAT 형식 실패·만료·폐기 | 401 | 기존 PAT 본문 그대로 | `Bearer error="invalid_token", resource_metadata="<META>"` |
| OAuth 서명·alg·iss·aud·exp·client_id·sub 실패 | 401 | 같은 JSON-RPC `-32001`(문구: "연결이 만료되었거나 유효하지 않습니다 — 앱에서 다시 연결") | `Bearer error="invalid_token", resource_metadata="<META>"` |
| 사용자 없음·비활성 | 403 | `{ error:'활성 사용자만 요청할 수 있습니다.' }` | 없음 |
| PAT scope 부족 / OAuth grant 없음·철회 | 403 | `{ error:'토큰 권한이 없습니다.' }` | OAuth만 `Bearer error="insufficient_scope", resource_metadata="<META>"` |
| JWKS·DB·Supabase 장애 | 503 | `errorResponse` 표준 | 없음 |
| 정상 | 기존 | 기존 MCP | — |

`<META>` = `canonicalAppOrigin() + '/.well-known/oauth-protected-resource'`. 403·503을 401로 바꾸지 않는다.

---

## 4. 로그인 복귀 계약 (기획 §6.1)

### 4.1 단일 계약
- 로그인 URL은 **`/login?redirect=<encodeURIComponent(pathname + search)>` 하나만** 가진다. 원래 쿼리를 로그인 URL 최상위에 남기지 않는다.
- 예: `/oauth/consent?authorization_id=A` → `/login?redirect=%2Foauth%2Fconsent%3Fauthorization_id%3DA` → 로그인 후 `/oauth/consent?authorization_id=A`.

### 4.2 공용 함수 — `src/lib/auth/safe-redirect.ts` (순수, 프록시·로그인 화면 공용)
- `buildLoginUrl(base: URL, pathname: string, search: string): URL` — 위 계약 생성.
- `resolvePostLoginPath(raw: string | null, legacyRest?: URLSearchParams): string`
  - `raw` 없음 → `/dashboard`.
  - 허용: `/`로 시작, `//`·`/\`·`\` 시작 금지, 제어문자 금지, `new URL(raw, 'https://internal.invalid')`의 origin이 그대로이고 결과를 `pathname + search + hash`로 재구성.
  - 위반 → `/dashboard`. 잠금 경로(`/account-credentials`, `/memos`) → `/dashboard`(기존 유지).
  - **하위호환**: `raw`에 `?`가 없고 `legacyRest`가 있으면 기존처럼 덧붙임(구 링크 `/login?redirect=/x&foo=1`). `raw`에 `?`가 있으면 `legacyRest`를 무시 → 이중 결합 불가.
- 프록시 세 분기(미인증, 세션 갱신 타임아웃=미인증 처리, Supabase 미설정) 모두 `buildLoginUrl` 사용. 미설정 분기도 복귀값을 보존한다(로그인 화면이 설정 오류를 그대로 보여 주므로 무한 반복 없음).

---

## 5. 아키텍처와 파일 분리

### 5.1 흐름

```
[웹 AI] ──401+resource_metadata──▶ /.well-known/oauth-protected-resource ──▶ Supabase Auth(등록·인가·토큰)
                                                                                  │
            ┌───────────── 브라우저: /oauth/consent?authorization_id ◀─────────────┘
            │   (미로그인 → /login?redirect=… → 복귀)
            ▼
   page.tsx(서버) ─ loadConsentState ─ getAuthorizationDetails
   ConsentPanel(UI) ─ useOAuthConsent(hook) ─ apiMutate ─▶ POST /api/oauth/consent
                                                         withMutation → decideConsent → grant upsert → approve/deny
[웹 AI] ── Bearer OAuth ──▶ POST /api/mcp ── withMcpAuth ─┬─ clio_pat_ → withPersonalToken(무수정)
                                                          └─ JWT → verifyOAuthAccessToken → is_active + grant
                                                       → personalMcpHandler(userId, client) (기존)
```

### 5.2 파일 목록 (각 500줄 이하, 예상 줄 수)

| 계층 | 파일 | 책임 | 담당 | 예상 |
|---|---|---|---|---|
| DB | `supabase/migrations/080_oauth_autolog_grants.sql` | 동의 기록 테이블 | 백엔드 | 30 |
| types | `src/types/oauth.ts` | §2.2 공용 계약 타입 | 백엔드(먼저) | 60 |
| lib | `src/lib/auth/safe-redirect.ts` | 로그인 복귀 URL 생성·복원(순수) | 백엔드 | 60 |
| lib | `src/lib/oauth/app-origin.ts` | `canonicalAppOrigin()`, `supabaseIssuer()` (env→URL, 순수) | 백엔드 | 40 |
| lib | `src/lib/oauth/resource-metadata.ts` | 메타데이터 본문·challenge 헤더 문자열 | 백엔드 | 50 |
| lib | `src/lib/oauth/token-claims.ts` | 헤더 사전 검사·claim 정책 검증(순수, §1.2 1~5) | 백엔드 | 90 |
| lib | `src/lib/oauth/token-verifier.ts` | 모듈 단일 검증 클라이언트 + `getClaims` 호출(주입 가능) | 백엔드 | 60 |
| lib | `src/lib/oauth/consent-input.ts` | `authorization_id`·action 검증, `assertSafeOAuthRedirect`(순수) | 백엔드 | 70 |
| lib | `src/lib/oauth/consent-service.ts` | `loadConsentState`, `decideConsent` | 백엔드 | 160 |
| lib/http | `src/lib/http/oauth-token-guard.ts` | `withOAuthToken`: 검증→is_active→grant (lib/autolog 의존 금지, R9) | 백엔드 | 90 |
| lib/http | `src/lib/http/mcp-auth-guard.ts` | `withMcpAuth`: PAT/OAuth 분기 + challenge 헤더 | 백엔드 | 70 |
| api | `src/app/.well-known/oauth-protected-resource/route.ts` (+`[...path]/route.ts`) | 공개 메타데이터 GET | 백엔드 | 20+10 |
| api | `src/app/api/oauth/consent/route.ts` | 동의 POST | 백엔드 | 30 |
| api | `src/app/api/mcp/route.ts` | 가드 교체 1줄 | 백엔드 | 15 |
| proxy | `src/proxy.ts` | `buildLoginUrl` 사용 | 백엔드 | 60 |
| scripts | `scripts/csrf-guard-scan.mjs` (+ 테스트) | `withMcpAuth` 등록·MCP 전용 제한 | 백엔드 | +10 |
| page | `src/app/(auth)/oauth/consent/page.tsx` | 서버 조회 → 상태별 컴포넌트 선택만 | 프론트 | 50 |
| page | `src/app/(auth)/login/page.tsx` | 복귀 계산을 `resolvePostLoginPath`로 교체 | 프론트 | 157→150 |
| hooks | `src/hooks/use-oauth-consent.ts` | 처리 중 상태·`apiMutate`·결과 이동 | 프론트 | 70 |
| components | `src/components/oauth/consent-panel.tsx` | 앱 정보·권한 설명·허용/거부 버튼 | 프론트 | 150 |
| components | `src/components/oauth/consent-status.tsx` | 오류·이미 승인·처리 결과 카드 | 프론트 | 90 |
| test | 각 lib·guard·route 옆 `*.test.ts` | §8 | 각 담당 | — |

규칙: `components`는 표시만(업무 판단 금지), `hooks`는 hook만, 순수 검증·URL 규칙은 `lib`, 계약 타입은 `types/oauth.ts` 한 곳(§21 R10·R24와 동일 원칙). `token-guard.ts`·`personal-tokens.ts` **무수정**.

### 5.3 OAuth 토큰 검증 상세 (`token-verifier.ts` + `token-claims.ts`)

1. `Authorization` 정확히 `Bearer <token>` 1개, 토큰 길이 1~4096, `clio_pat_` 접두면 PAT 경로(OAuth 재시도 없음).
2. **사전 헤더 검사(서명 전, 거부 용도로만)**: 3부분 JWT, 헤더 base64url JSON 파싱, `alg === 'ES256'` && `typeof kid === 'string'`. 아니면 즉시 401 — `getClaims`의 `getUser` 폴백(F4)과 불필요한 네트워크 호출 차단.
3. 검증 클라이언트: `createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } })`를 **모듈에서 1회 생성해 재사용**(쿠키·세션과 분리, JWKS 전역 캐시 F5). `getClaims(token)` — `allowExpired` 사용 금지. 테스트 주입: `verifyOAuthAccessToken(token, deps?: { jwks?: {keys: JWK[]}; now?: () => number })`, 운영 호출은 deps 없음.
4. 반환 `error`가 `AuthInvalidJwtError` 계열/만료 → 401, 네트워크·JWKS 조회 실패(`AuthRetryableFetchError` 등) → 503. `data === null && error === null` → 401.
5. **사후 확인**: 반환된 `header.alg === 'ES256'` 재확인(폴백 경로 차단), 이후 §1.2의 2~5 claim 정책.
6. `withOAuthToken`: `admin`으로 `users.is_active`와 `oauth_autolog_grants`(user_id=sub, client_id, revoked_at is null)를 **`Promise.all` 병렬 1회씩** 조회. 사용자 없음·비활성 403 → grant 없음 403 → 조회 오류 503. PAT 테이블 조회·`last_used_at` 갱신 없음.

---

## 6. CSRF 검사기 변경 (`scripts/csrf-guard-scan.mjs`)

- `GUARD_MODULES.withMcpAuth = "@/lib/http/mcp-auth-guard"` 추가.
- `withMcpAuth`도 `PERSONAL_TOKEN_ROUTES`(`POST /api/mcp`)에서만 인정 — 다른 경로·메서드면 `unprotected`.
- `/api/oauth/consent`는 예외 목록에 넣지 않는다(`withMutation`으로 통과).
- 부정 테스트 추가(`scripts/csrf-guard-scan.test.mjs`): 다른 경로의 `withMcpAuth`, 다른 모듈에서 같은 이름 import, `if` 누락, 가드 앞 `await request.text()`, 재내보내기.

---

## 7. 구현 순서 (백엔드 → UI)

| 단계 | 담당 | 내용 | 완료 기준 |
|---|---|---|---|
| 0 | 대장 | §1.1 080 마이그레이션 포함 여부 승인 | 승인/보류 기록 |
| 1 | 백엔드 | `types/oauth.ts` 확정·커밋 (프론트 착수 기준점) | 타입 컴파일 |
| 2 | 백엔드 | `safe-redirect.ts` + 프록시 교체 + 테스트 | §8 복귀 사례 통과 |
| 3 | 백엔드 | `app-origin`·`resource-metadata` + well-known 라우트 | 공개 JSON 테스트 |
| 4 | 백엔드 | `token-claims`·`token-verifier`·`oauth-token-guard`·`mcp-auth-guard` + `/api/mcp` 교체 | OAuth·PAT 회귀 테스트 |
| 5 | 백엔드 | `080` 마이그레이션 파일 + SQL 정적 검사 (승인 시) | 검사 스크립트 통과 |
| 6 | 백엔드 | `consent-input`·`consent-service` + `POST /api/oauth/consent` | 동의 사례 통과 |
| 7 | 백엔드 | CSRF 검사기 등록·부정 테스트 | `check-csrf-guard --strict` |
| 8 | 프론트 | 로그인 화면 `resolvePostLoginPath` 교체 | 기존 로그인·잠금 경로 동작 유지 |
| 9 | 프론트 | `use-oauth-consent` + `consent-panel` + `consent-status` + 페이지 | 상태 3종·버튼 잠금·키보드 |
| 10 | 공동 | `npm test`, `tsc --noEmit`, ESLint, `check-file-length`, `check-csrf-guard --strict`, 빌드 | 전부 통과(기존 실패 구분) |
| 11 | 공동 | 적대적 교차검토(Codex↔Claude) — "어떻게 깨지나" | HIGH/MED 해소 |
| P2 | 대장+크로미 | 운영 설정·080 적용·배포 후 실웹 왕복(U1~U3 실측) | 실화면 확인 전 "완료" 금지 |

1단계 타입이 커밋되면 프론트 8·9는 백엔드 4~7과 병렬 진행 가능(목 응답은 §3.4 표 기준).

### 7.1 프론트 화면 계약 (구현 코드 아님 — 요구사항)
- 앱 셸 없는 인증 화면 계열(로그인 화면과 같은 배경·카드), 카드 최대폭 500px.
- 표시: 앱 이름(신뢰 배지 아님 표기 금지), `client_id` 보조 표기, 복귀 주소(`break-all`), 요청 scope 원문 칩, "허용하면 이 앱이 내 주간업무 작업을 조회·등록·삭제할 수 있습니다" 설명, 로그인 계정 이메일.
- 버튼: [거부](보조) [허용](주) — 처리 중 둘 다 disabled + Spinner, 각 버튼 접근 가능한 이름.
- 결과: 성공 시 `window.location.assign(redirect_url)`, 이동 전 "앱으로 돌아가는 중" 정보 안내. 실패는 `role="alert"` + "앱에서 다시 연결해 주세요" 안내(R11·R22: 실패·대기 = 정보색, 성공 표시는 실제 성공만).
- 간격: 기본 10px(`gap-2.5`), 큰 간격 20·30px, gap/padding만(margin·`space-y` 금지), `label`은 텍스트만(R21).
- 모바일 폭 360px에서 긴 URL·이름 줄바꿈, 탭 순서 = 정보 → 거부 → 허용.

---

## 8. 테스트 계약 (기획 §9.1 매핑)

| 파일 | 필수 사례 |
|---|---|
| `lib/auth/safe-redirect.test.ts` | 쿼리 포함 왕복 동일, 이미 인코딩된 값 이중 인코딩 없음, `//evil`·`/\evil`·`https://evil`·`javascript:`·제어문자 → `/dashboard`, 잠금 경로, 구 링크 하위호환, `?` 포함 시 rest 무시 |
| `lib/oauth/resource-metadata.test.ts` | 정확한 resource·issuer·META URL, Host 무관, `NEXT_PUBLIC_APP_URL` 비정상 시 기본값, Supabase 미설정 503, `scopes_supported` 없음 |
| `lib/oauth/token-claims.test.ts` + `token-verifier.test.ts` | **WebCrypto P-256 실제 서명**: 정상 / 다른 키 서명 / payload 변조 / 만료 / `HS256`·`none`·kid 없음(네트워크 호출 0회 확인) / iss·aud·role 불일치 / `client_id` 없음(세션 JWT) / sub 비UUID / iat 미래 |
| `lib/http/oauth-token-guard.test.ts` | 비활성·사용자 없음 403, grant 없음·철회 403, DB 오류 503, PAT 테이블 미접근 |
| `lib/http/mcp-auth-guard.test.ts` | 헤더 없음/PAT 실패/OAuth 실패 401 + 정확한 `WWW-Authenticate`, 403·503 유지, PAT 실패 시 OAuth 미시도, PAT 정상 `method:'pat'` |
| `lib/http/token-guard.test.ts` (기존) | 무수정 통과 |
| `lib/oauth/consent-service.test.ts` | 상세/redirect 분기, 타인 요청 403, 이미 처리 409, approve: grant 실패 시 approve 미호출, deny: grant 미변경, `redirect_url` 등록 주소 불일치·`http:` 외부 호스트 → 502, 잘못된 ID는 SDK 미호출 |
| `app/api/oauth/consent/route.test.ts` | CSRF·Origin 누락/위조 403(가드 경유), 잘못된 action 400 |
| `lib/mcp/server.test.ts` (기존) + 신규 | 두 사용자 동시 요청 격리, 인증 실패 시 본문 미독·서비스 미호출 |
| `scripts/csrf-guard-scan.test.mjs` | §6 부정 사례 |

`getClaims` 성공 mock만으로 서명 검증 완료 처리 금지 — 실제 키 서명 대조가 최소 1건 있어야 한다.

---

## 9. 절대규칙 준수 체크리스트

| # | 원칙 | 이 설계에서의 이행 | 검증 방법 |
|---|---|---|---|
| 1 | 페이지 500줄 | 모든 파일 예상 ≤160줄, 페이지는 조회·분기만 | `node scripts/check-file-length.mjs` |
| 2 | 단일 책임 | 순수 검증(lib) / 서비스(lib) / 가드(lib/http) / 라우트(가드+입출력) / 화면(components) / 상태(hooks) / 타입(types) 분리 | 리뷰 시 import 방향 확인 |
| 3 | 서버 검증·보안 | `authorization_id` 정규식(경로 주입), action 열거, `withMutation` CSRF, 화면값 불신 재조회·소유 확인, redirect_url 등록 주소 일치, ES256 강제·폴백 차단, iss/aud/client_id/grant, 쿠키 폴백 없음, Host 불신, 비밀값·code 로그 금지, 기본 거부 | §8 테스트 + `check-csrf-guard --strict` |
| 4 | 성능 | 검증 클라이언트 모듈 재사용·JWKS 10분 전역 캐시, 사용자·grant 조회 `Promise.all` 1회씩, PK 조회, 메타데이터 `max-age=300` | 테스트에서 네트워크·DB 호출 횟수 단언 |
| 5 | 폴더 분리 | §5.2 표 | 파일 위치 리뷰 |
| R9 | 공용→기능 의존 금지 | `lib/http/*`·`lib/oauth/*`는 `lib/autolog/*` import 금지 | grep 게이트 |
| 견고성 | 규모·수명주기·비정상·적대 | 규모: 요청당 상수 조회 / 수명주기: grant cascade·철회 잔여과제 기록 / 비정상: 중복 제출 409·계정 전환 403·JWKS 장애 503·env 누락 503 / 적대: 단계 11 교차 반증 | 단계 11 결과 보고 |
| API 보안 | 인증 없는 변이 없음, dead endpoint 없음 | 신규 변이는 `POST /api/oauth/consent`(withMutation)뿐, 화면 hook이 실제 호출 | 배포 전 `app/api` 전체 점검 |

---

## 10. 남은 위험·범위 밖 (명시)

1. **080 운영 적용·Supabase OAuth Server·동적 등록·ES256 키·Site URL 설정** — 대장 승인 후 별도 단계. 미적용이면 OAuth 경로는 기본 거부.
2. OAuth 연결 관리·철회 화면 없음 → 철회는 운영자 DB 조작 또는 계정 비활성화. 비밀번호 변경 시 OAuth 토큰 일괄 폐기 없음(Supabase 세션 정책에 의존, 액세스 토큰 만료까지 유효).
3. audience가 리소스 전용이 아님(§1.2 잔여 위험) — grant로 한정.
4. preview 배포에서는 `resource`가 운영 URL을 가리킴 → preview에서 웹 커넥터 실연결은 지원하지 않음.
5. U1~U3 실측 전에는 웹 연결 "완료"를 보고하지 않는다(규칙 0-1).
