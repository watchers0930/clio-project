# 클리오 주간업무 자동기록 2차 — 웹 AI OAuth 연결 기획

작성일: 2026-12-01  
상태: 기획 완료 · 구현 전 호환성 확인 필요  
기준 설계: [deploy-worklog.design.md](../../02-design/features/deploy-worklog.design.md) §17, D8, §21 전체(§21.1 포함)

## 1. 기능 개요

claude.ai 웹과 ChatGPT 커넥터가 Supabase OAuth 2.1 Server를 통해 사용자의 동의를 받고, 기존 `POST /api/mcp`로 주간업무 작업을 조회·등록·삭제하도록 연결한다. 기존 Claude Code용 개인 토큰과 동일한 사용자 식별·활성 상태·업무 권한 검사를 통과한 뒤, 같은 MCP 도구와 자동기록 서비스를 사용한다.

새로 만드는 것은 동의 화면, OAuth discovery 안내, OAuth 액세스 토큰 인증 경로다. 작업을 기록하는 시점은 기존과 같이 사용자가 AI에 요청했을 때이며, 대화나 활동을 자동 수집하지 않는다.

**현재 단계의 산출물은 이 기획서 하나다. 기능 코드·테스트 코드·설정은 수정하지 않는다.** 아래 파일 변경과 검증 항목은 후속 구현 계획이다.

## 2. 목표와 범위

### 2.1 목표

1. 웹 AI 사용자는 개인 토큰을 복사하지 않고 클리오 로그인과 동의로 연결한다.
2. 로그인 전 시작한 동의 요청은 로그인 후 동일한 `authorization_id`로 복귀한다.
3. 사용자는 요청한 클라이언트 이름·등록된 복귀 주소·요청 scope를 확인하고 허용 또는 거부한다.
4. OAuth 요청은 검증된 본인 계정으로만 처리하며 비활성 사용자·만료 토큰·잘못된 audience를 거부한다.
5. 기존 개인 토큰과 주간업무 반영 동작을 유지한다.

### 2.2 후속 구현 범위

| 구분 | 포함 내용 |
|---|---|
| 동의 | `/oauth/consent`, 요청 조회, 로그인 왕복, 허용·거부, 오류·로딩 상태 |
| Discovery | `GET /.well-known/oauth-protected-resource`, `/api/mcp`의 401 안내 헤더 |
| 인증 | PAT/OAuth 분기, ES256·JWKS·`getClaims`, 서버의 사용자·권한 검사 |
| 보안·품질 | 동의 변이 CSRF, 서버 입력 검증, 검사기 호환, 파일 500줄 이하, 단위 테스트 |

### 2.3 제외 사항

- Supabase 대시보드 조작, OAuth Server·동적 등록 활성화, Site URL·redirect 설정 변경.
- env 파일 열람·수정, 환경변수 추가·변경, 서명 키 교체, Auth Hook 설치.
- DB 마이그레이션·RLS 변경·기존 데이터 수정, 배포, 커넥터의 실제 등록·배포.
- 개인 토큰 발급·검증·폐기 정책 변경, 작업 도구·주간업무 병합·결재·예약 작업 변경.
- 별도 OAuth 인가·토큰·동적 클라이언트 등록 서버의 자체 구현.
- OAuth 연결 관리·철회 화면, 비밀번호 변경 시 토큰 일괄 폐기 등 기존 잔여 과제.

## 3. 기존 코드 분석

| 근거 | 현재 동작 | 기획에 반영할 사항 |
|---|---|---|
| `src/proxy.ts` | `/api`와 점이 포함된 경로는 우회. 미인증 시 `redirect`에 `pathname`만 저장 | §17·리뷰 L14에 따라 경로와 쿼리를 함께 보존. 메타데이터 공개 접근 확인 |
| `src/app/(auth)/login/page.tsx` | `redirect`와 나머지 검색 파라미터를 `?`로 문자열 결합 | 쿼리가 든 복귀 경로에서 중복 `?`·중복 파라미터 방지. 안전한 내부 URL로 복원 |
| `src/app/api/mcp/route.ts` | 첫 비동기 처리로 `withPersonalToken` 호출 후 즉시 오류 반환. 인증 뒤 `boundedText`와 MCP 위임 | 같은 순서로 복합 인증 가드를 배치. 본문 상한·핸들러 위임 유지 |
| `src/lib/http/token-guard.ts` | PAT 해시 조회, 폐기·만료 제외, `users.is_active`, `autolog:write`, 사용 시각 갱신 | 모듈과 반환 계약 유지. OAuth를 독립 가드로 추가 |
| `src/lib/mcp/server.ts` | 요청별 `personalMcpHandler(userId, client)` 생성, 사용자 클로저 사용 | 인증 방식과 무관하게 동일 함수 호출. 공유 사용자 컨텍스트 금지 |
| `src/lib/mcp/tools.ts` | 목록·올리기·삭제가 기존 autolog 서비스 사용 | 서비스의 본인 데이터 범위·한도·결과 안내 유지 |
| `src/lib/supabase/server.ts`, `middleware.ts` | 서버 쿠키 클라이언트, `getUser` 기반 프록시 세션 확인·갱신 | 동의는 사용자 세션 사용. MCP OAuth는 명시적 Bearer만 검증 |
| `src/lib/http/mutation-guard.ts` | `withMutation`으로 세션·Origin·세션 결합 CSRF·활성 상태 검사 | 동의 허용·거부를 이 경로로 처리 |
| `scripts/csrf-guard-scan.mjs` | 지정 모듈에서 가져온 가드와 오류 반환을 AST로 확인. PAT 가드는 `POST /api/mcp`에만 허용 | 복합 가드를 명시 등록하고 동일 라우트 제한·부정 테스트 추가 |
| `src/hooks/csrf-client.ts` | `csrfFetch`/`apiMutate`, CSRF 오류일 때만 1회 재시도 | 동의 변이에 재사용. 일반 403에는 재전송하지 않음 |
| `src/app/globals.css`, `components/ui/*` | 전역 margin 초기화·label 규칙, 공용 버튼·카드·토스트 | 간격은 gap/padding 사용, 10px 기본 간격 적용 |
| `package.json`, 설치된 `@supabase/auth-js/src/` | Next 16.2.1, supabase-js 선언 범위 `^2.100.0`. 설치 SDK에 OAuth 메서드·`getClaims` 존재 | 의존성 업그레이드를 전제하지 않고 실제 타입으로 구현 검증 |

주의: 현재 프록시는 원래 쿼리 일부를 로그인 URL 최상위에 남기고 로그인 화면이 다시 붙이는 구조다. 따라서 단순히 `authorization_id`가 항상 사라진다고 단정할 수는 없다. 다만 복귀 경로 자체가 쿼리를 포함하지 않고 양쪽의 암묵적 결합에 의존하므로, 하나의 내부 복귀 URL 계약으로 정리해야 한다.

Next.js 로컬 문서의 `proxy.md`, `route.md`, `page.md`를 선확인했다. 후속 구현은 `src/proxy.ts` 규약을 유지하고, 서버 페이지의 `searchParams`와 `cookies()`는 비동기 API로 다룬다. 프록시만으로 서버의 최종 인증을 대신하지 않는다.

## 4. 사용자 스토리

| 사용자 | 원하는 행동 | 완료 결과 |
|---|---|---|
| Claude 웹 사용자 | 클리오 MCP 연결을 추가하고 계정으로 동의 | 본인의 작업을 조회·등록·삭제할 수 있음 |
| ChatGPT 사용자 | 관리자에게 제공받은 커넥터에서 클리오에 로그인 | 계정별 동의 후 본인 주간업무에 기록 |
| 로그아웃 상태 사용자 | 연결 중 로그인하고 원래 요청을 계속 진행 | 동일한 `authorization_id`의 동의 화면으로 복귀 |
| 동의하는 사용자 | 앱 이름·복귀 주소·권한을 보고 허용 | Supabase가 반환한 완료 URL로 복귀 |
| 거부하는 사용자 | 연결 요청을 거부 | 권한을 주지 않고 클라이언트에 거부 결과 전달 |
| 비활성 사용자 | 기존 토큰으로 접근 시도 | 토큰 유효기간과 관계없이 요청 거부 |
| 기존 Claude Code 사용자 | 기존 `clio_pat_` 토큰 계속 사용 | 기존 성공·실패·권한·사용 시각 동작 유지 |

## 5. 선결 조건과 확인이 필요한 결정 — P0

### 5.1 OAuth scope와 업무 권한의 차이

공식 문서는 현재 표준 scope만 제공하며 사용자 정의 scope는 지원하지 않는다고 명시한다. 따라서 `autolog:write`를 OAuth 요청 scope로 보내거나, 표준 `email` 동의를 업무 쓰기 권한으로 자동 승격하는 설계는 채택할 수 없다. [Supabase OAuth Flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)

후속 구현의 선결 조건은 **검증된 OAuth 주체가 `autolog:write`를 받았음을 서버에서 확인할 수 있는 근거**를 확정하는 것이다. 실제 발급 claim·승인 정보와 기존 권한 체계의 연결 가능성을 검토한다. 별도의 명시적 권한 매핑을 선택하려면 허용 대상·동의 내용·검증 방식과 설계 변경을 먼저 확정해야 한다.

- 권한 근거가 없거나 해석할 수 없으면 403으로 거부한다.
- `client_id` 존재, 로그인 성공, `role=authenticated`, `users.is_active`만으로 업무 권한을 부여하지 않는다.
- 사용자 입력·User-Agent·검증 전 JWT·클라이언트가 제출한 scope를 권한 근거로 쓰지 않는다.
- 지원되지 않는 `autolog:write`를 메타데이터나 challenge에 광고하지 않는다.
- 해결에 Auth Hook·DB·대시보드 변경이 필요하면 이번 구현 범위 밖의 의존성으로 기록한다. 기본 허용으로 우회하지 않는다.

### 5.2 audience와 리소스 한정

Supabase의 공식 토큰 예시는 `aud=authenticated`, OAuth 구분 claim은 `client_id`다. MCP 전용 audience가 기본 발급된다고 가정하지 않는다. [Supabase Token Security](https://supabase.com/docs/guides/auth/oauth-server/token-security)

MCP는 해당 서버를 위해 발급된 토큰의 검증을 요구한다. **허용 audience와 `/api/mcp` 리소스의 결합 방식은 구현 전 확정해야 한다.** `authenticated`만 맞으면 모든 Supabase 세션 JWT를 받아들이는 방식은 승인하지 않는다. [MCP Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

잘못된 audience는 반드시 401이다. 리소스 한정 토큰 발급에 외부 설정이 필요하면 코드·단위 테스트의 완료와 실제 웹 연결 가능 상태를 구분한다.

### 5.3 운영 준비와 호환성

원 설계 F23은 OAuth Server가 꺼진 상태였다는 기록이며, 이번 작업에서 현재 대시보드 상태를 재확인하거나 변경하지 않는다. OAuth Server·인가 경로·동적 등록·ECC P-256 키의 준비 여부는 운영 연결의 외부 선행 조건이다. Supabase가 discovery·등록·토큰 교환을 담당한다. [Supabase MCP Authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)

claude.ai·ChatGPT의 실제 등록 방식, 쓰기 도구 제공 여부, 워크스페이스 정책은 후속 운영 검증 대상으로 남긴다. 기존 설계의 동적 등록을 우선 검토하되, 최신 MCP의 클라이언트 등록 방식과 실제 클라이언트 지원 버전은 별도 대조한다. 이 문서는 서비스 연결 성공을 실측한 보고서가 아니다.

## 6. 기술 요구사항

### 6.1 동의 화면과 로그인 왕복

- 경로: `/oauth/consent`. 일반 앱 셸 없이 기존 인증 화면 계열의 CLIO 표준 UI를 사용한다.
- `authorization_id`는 단일 비어 있지 않은 값으로 검증한다. 누락·중복·잘못된 값은 오류 화면으로 종료하고 임의 인가 요청을 만들지 않는다.
- 비로그인 시 원래 내부 경로와 쿼리를 하나의 `redirect` 값으로 URL 인코딩한다. 로그인 후 같은 값으로 복원하며 중복 인코딩과 쿼리 이중 결합을 방지한다.
- 예시: `/oauth/consent?authorization_id=A` → `/login?redirect=%2Foauth%2Fconsent%3Fauthorization_id%3DA` → 원래 동의 화면.
- `redirect`는 같은 origin의 내부 경로만 허용한다. 외부 URL·`//host`·우회 표현은 안전한 기본 화면으로 보낸다. 기존 잠금 페이지 복귀 제한은 유지한다.
- 프록시의 미인증·세션 갱신 실패·Supabase 미설정 분기 모두 복귀 계약을 검토한다. 설정 실패를 로그인 반복으로 숨기지 않는다.
- 서버가 인증된 사용자 세션으로 `supabase.auth.oauth.getAuthorizationDetails(authorization_id)`를 호출한다.
- 응답이 동의 상세인지 `{ redirect_url }`인지 타입으로 구분한다. SDK는 기존 동의가 있는 경우 완료 URL만 반환할 수 있다.
- 상세의 사용자 ID가 현재 인증 사용자와 같은지 확인하고, 표시 정보는 서버 조회 결과만 사용한다.
- 클라이언트 이름(없으면 식별 가능한 기본 표시), 등록 `redirect_uri`, 요청 `scope`를 그대로 식별 가능하게 표시한다. 앱 이름은 신뢰·검증 배지로 취급하지 않는다.
- 요청 scope의 원문과 사용자가 이해할 설명을 함께 표시한다. 기술 scope와 주간업무 권한의 차이를 숨기지 않는다.
- 허용·거부 버튼, 처리 중 잠금, 만료·이미 처리됨·서버 실패 상태를 제공한다. 오류 후 새 연결 요청으로 다시 시작할 경로를 안내한다.

### 6.2 허용·거부 서버 처리

- 제안 경로: `POST /api/oauth/consent`, 입력은 검증된 `authorization_id`와 `action: approve | deny`만 받는다.
- 첫 가드로 `withMutation`을 호출하고 오류를 즉시 반환한다. 세션·Origin·CSRF·활성 상태 검사 후에만 상세 재조회와 동의 처리를 수행한다.
- 화면 조회 때의 계정·요청을 그대로 신뢰하지 않고 처리 시점에도 현재 세션과 인가 요청의 소유 관계를 확인한다.
- 허용은 `approveAuthorization`, 거부는 `denyAuthorization`을 사용자 세션으로 호출한다. `skipBrowserRedirect: true`로 완료 URL을 받아 브라우저에 전달한다.
- 클라이언트가 보낸 `redirect_uri`로 이동하지 않는다. Supabase SDK 응답의 `redirect_url`만 사용하고 안전한 URL 스킴을 검사한다. `code`·`state`를 자체 생성·재조합하지 않는다.
- 외부 OAuth 복귀 URL과 로그인용 내부 복귀 URL은 서로 다른 검증 규칙을 적용한다. 등록된 클라이언트 복귀는 Supabase 검증에 맡긴다.
- GET·렌더링·버튼 없는 자동 실행으로 새 동의를 승인하지 않는다. 이미 승인된 요청의 SDK 완료 응답은 별도 처리한다.
- 재시도 시 이미 처리된 요청을 성공으로 꾸미지 않고 SDK 결과에 따라 종료한다. 세션·인가 응답은 공유 캐시에 저장하지 않는다.

### 6.3 메타데이터와 401 안내

- `GET /.well-known/oauth-protected-resource`는 로그인 없이 JSON으로 응답한다.
- `resource`는 클리오의 정규 `/api/mcp` 절대 URL, `authorization_servers`는 지정 Supabase Auth issuer 목록으로 제공한다. 적어도 하나의 인가 서버를 명시한다.
- URL은 기존 공개 설정·신뢰할 수 있는 정규 서비스 주소에서 결정한다. 요청의 임의 Host나 JWT의 `iss`를 따라 메타데이터·JWKS 주소를 만들지 않는다.
- `bearer_methods_supported`는 `header`로 명시할 수 있다. `scopes_supported`는 P0에서 확정한 실제 지원 scope만 담거나 확정 전에는 생략한다.
- `/api/mcp`의 401에는 `WWW-Authenticate: Bearer resource_metadata="<정규 메타데이터 URL>"`을 포함한다. 잘못된 토큰은 기존 `error="invalid_token"` 정보도 유지한다.
- PAT 가드 자체의 기존 오류 본문·상태·헤더 계약은 유지하고, MCP 응답 경계에서 discovery 헤더만 보강한다. 403·503을 401로 바꾸지 않는다.
- 메타데이터에는 토큰·사용자 정보·비밀 키를 넣지 않는다. OAuth 인가 서버 메타데이터는 Supabase 제공 기능을 사용한다.

### 6.4 MCP 복합 인증

1. `/api/mcp` 전용 복합 가드에서 Authorization Bearer를 읽는다. 쿠키 세션만 있는 요청은 허용하지 않는다.
2. `clio_pat_` 계열은 기존 `withPersonalToken(request, 'autolog:write')`로 위임한다. 잘못된 PAT를 OAuth로 다시 시도하지 않는다.
3. OAuth 후보는 요청 쿠키와 분리한 Supabase 검증 클라이언트에 명시적으로 `getClaims(accessToken)`을 전달한다. 임의 JWT 디코딩 결과만으로 인증하지 않는다.
4. 고정 프로젝트 JWKS로 서명을 검증하고 ES256(ECC P-256)·키 식별·만료를 검사한다. `allowExpired`를 사용하지 않으며 HS256·`none`·임의 알고리즘을 수용하지 않는다.
5. SDK의 서명·만료 검증과 별개로 issuer, 확정된 audience 정책, 유효한 `sub`, OAuth `client_id`, 필요한 시간 claim을 서버에서 확인한다. 일반 세션 JWT·ID token을 OAuth 액세스 토큰으로 대체 수용하지 않는다.
6. 검증된 `sub`를 공통 `userId`로 삼고 `users.is_active`를 매 요청 확인한다. 사용자 없음·비활성은 403, DB 확인 실패는 503으로 중단한다.
7. P0에서 확정한 신뢰 가능한 권한 근거로 `autolog:write`를 판정한다. 누락·부족은 403이며 쓰기뿐 아니라 현행 MCP 진입 계약 전체에 적용한다.
8. 인증 성공 뒤 기존 본문 상한을 검사하고 `personalMcpHandler(userId, clientFromUserAgent(...))`를 호출한다.

OAuth 요청은 PAT 테이블을 조회·생성하거나 `last_used_at`을 갱신하지 않는다. 오류·미검증 사용자에게 업무 서비스를 호출하지 않는다. 키 캐시 갱신·키 교체는 SDK 기능을 활용하되 JWKS 장애와 유효하지 않은 토큰을 구분하고 모두 접근을 차단한다.

| 조건 | 기대 결과 |
|---|---|
| 인증 없음·잘못된 형식·서명·issuer·audience·만료 | 401, discovery challenge, MCP 처리 없음 |
| 정상 토큰이나 사용자 없음·비활성 | 403, MCP 처리 없음 |
| 정상 주체이나 `autolog:write` 근거 없음 | 403, MCP 처리 없음 |
| 사용자 DB·인증 의존 서비스의 확인 불가 | 기존 오류 표준의 503 등 서비스 오류, 기본 허용 금지 |
| 정상 PAT 또는 권한 확인된 OAuth | 동일 사용자 ID로 기존 MCP 도구 호출 |

### 6.5 CSRF·모듈·UI 표준

- `/api/mcp`는 Bearer 전용이므로 브라우저용 CSRF를 요구하지 않는다. 쿠키 인증으로 자동 폴백하지 않는다.
- 복합 가드를 `scripts/csrf-guard-scan.mjs`의 지정 모듈에 등록하고 `POST /api/mcp`에서만 인정한다. 다른 경로·다른 메서드·오류 확인 누락·동일 이름 가짜 import는 거부해야 한다.
- 동의 POST는 `withMutation`, 화면 전송은 `csrfFetch`/`apiMutate`를 사용한다. 예외 목록에 동의 API를 추가하거나 검사 규칙을 약화하지 않는다.
- 모든 입력과 동의·토큰 검증은 서버에서 재확인한다. Bearer·비밀번호·인가 code·완료 URL 전체를 로그에 남기지 않는다.
- 공용 `lib/http`·토큰 모듈에서 `lib/autolog/*`로 의존하지 않는다(§21 R9). 요청별 사용자 클로저를 유지한다.
- 화면의 기본 요소 간격은 **10px**(`gap-2.5` 또는 명시값), 더 큰 간격은 20·30px 등 일관된 배수로 구성한다. 간격은 gap/padding으로 부여하고 margin·`space-y`에 의존하지 않는다.
- 기존 Button·Card·Spinner·Toast와 색상 토큰을 재사용하되 공용 컴포넌트의 기본 padding도 실제 간격에 맞게 확인한다. label은 텍스트만 감싸고 레이아웃은 외부 div에서 처리한다.
- 긴 이름·URL·scope 줄바꿈, 모바일 폭, 키보드 이동, 오류의 `role=alert`, 버튼별 이름과 disabled 상태를 제공한다.
- 처리 실패·대기는 정보 안내, 실제 성공만 성공 안내로 표시한다(§21 R11·R22). 승인 완료 전에 연결 성공으로 표시하지 않는다.
- 신규·수정 소스 파일은 각각 500줄 이하이며 450줄 근처에서 책임별 분리를 검토한다.

## 7. 예상 파일 구성 — 구현 시 확정

| 파일 | 계획 |
|---|---|
| `src/app/(auth)/oauth/consent/page.tsx` | 인가 ID·서버 세션·상세 조회·화면 진입 |
| `src/components/oauth/consent-panel.tsx` | 정보 표시·허용·거부·상태 UI |
| `src/app/api/oauth/consent/route.ts` | `withMutation` 기반 동의 처리 |
| `src/lib/oauth/consent.ts` | 인가 입력·응답 검증·동의 서비스 |
| `src/app/.well-known/oauth-protected-resource/route.ts` | 공개 리소스 메타데이터 |
| `src/lib/http/oauth-token-guard.ts` | OAuth claim·사용자·권한 검증 |
| `src/lib/http/mcp-auth-guard.ts` | 기존 PAT/OAuth 분기·공통 인증 결과 |
| `src/lib/oauth/resource-metadata.ts` | 정규 URL·discovery 헤더 구성 |
| `src/proxy.ts`, `src/app/(auth)/login/page.tsx` | 안전한 로그인 복귀 URL 계약 |
| `src/app/api/mcp/route.ts` | 복합 가드·401 헤더 연결, 기존 MCP 위임 유지 |
| `scripts/csrf-guard-scan.mjs`, 대응 테스트 | 새 가드 등록·MCP 전용 제한 검증 |
| 관련 `*.test.ts` | 인증·동의·복귀·메타데이터 단위 및 경계 테스트 |

순수 URL·claim 검증 함수는 `lib`에 배치한다. `token-guard.ts`와 개인 토큰 정책은 수정하지 않는 방향을 우선한다. UI 응답 타입이 필요하면 공용 타입에 두고 hooks·components에 업무 규칙을 숨기지 않는다.

## 8. 우선순위와 진행 순서

| 우선순위 | 작업 | 완료 기준 |
|---|---|---|
| P0 | scope·audience·리소스 한정 정책 확인 | 허용 근거와 거부 조건 확정, 외부 변경 필요 여부 기록 |
| P0 | 기존 PAT·§21 회귀 조건 고정 | 기존 가드와 업무 서비스를 그대로 쓰는 경계 확정 |
| P1 필수 | 프록시·로그인 복귀 수정 | 쿼리 왕복과 안전한 내부 URL 검증 통과 |
| P1 필수 | 동의 화면·서버 API | 상세 표시·허용·거부·오류 및 CSRF 검증 통과 |
| P1 필수 | 메타데이터·401 challenge | 비로그인 discovery와 올바른 인가 서버 식별 |
| P1 필수 | OAuth 복합 가드·MCP 연결 | 유효한 권한만 통과, PAT 기존 테스트 유지 |
| P1 필수 | 단위 테스트·정적 게이트 | 아래 검증 조건 충족, 소스 500줄 이하 |
| P2 후속 운영 | 준비된 환경의 웹 클라이언트 실연결 | 두 웹 도구의 로그인·동의·쓰기 왕복 실측 |

P1은 모두 요청된 구현 범위의 필수 항목이다. 독립적인 화면·검증 구조는 준비할 수 있지만 P0 미해결 상태로 정상 OAuth 쓰기나 운영 연결 완료를 선언하지 않는다. P2의 설정·배포·실제 커넥터 조작은 이번 범위에 포함하지 않는다.

## 9. 검증 계획과 인수 조건

### 9.1 단위·경계 테스트

| 영역 | 필수 사례 |
|---|---|
| 로그인 복귀 | 로그인 전후 동일 ID, 다른 검색 파라미터, 인코딩·중복 `?` 방지, 외부·프로토콜 상대 URL 차단, 기존 잠금 경로 제한 |
| 동의 상세 | 정상 상세·완료 URL 분기, ID 누락·중복·만료·타인 요청, 비로그인·비활성, SDK 실패 |
| 동의 결정 | 허용/거부 올바른 메서드 호출, 응답 URL 사용, 잘못된 action, 계정 전환·중복 요청, CSRF·Origin 누락 및 위조 거부 |
| 메타데이터 | 공개 JSON, 정확한 resource·issuer·challenge URL, 임의 Host 무시, 비밀값 미포함, 지원하지 않는 scope 미광고 |
| OAuth | 정상 ES256/JWKS, 만료·변조·다른 키·issuer·audience, 빈 sub·client_id, 일반 세션·ID token, 권한 누락·비활성·DB 오류 |
| 서명 검증 실효성 | 테스트용 P-256 키와 JWT로 정상/위조 서명 대조. `getClaims` 성공 mock만으로 검증 완료 처리하지 않음 |
| 공통 MCP | 인증 실패 시 본문·서비스 처리 없음, 두 사용자의 동시 요청 격리, 기존 본문 상한·알림 응답·도구 계약 유지 |
| PAT 회귀 | 정상·폐기·만료·비활성·scope 부족·DB 오류, 해시 조회·사용 시각 갱신, PAT→OAuth 재시도 없음, 기존 오류 본문 유지 |
| CSRF 검사기 | 복합 가드 정확한 import·오류 확인·POST MCP만 허용, 다른 경로/메서드/가짜 import/재내보내기 거부, 동의 API 미보호 검출 |

기존 `src/lib/http/token-guard.test.ts`, `src/lib/mcp/server.test.ts`, `src/lib/autolog/services.test.ts`, `scripts/csrf-guard-scan.test.mjs`를 회귀 기준으로 삼는다. UI는 10px 실제 간격·긴 URL·로딩·키보드·모바일을 후속 구현에서 확인한다.

### 9.2 후속 구현의 실행 검증

- 변경 관련 단위 테스트와 `npm test`.
- `node scripts/check-csrf-guard.mjs --strict`.
- `node scripts/check-file-length.mjs`.
- `npx tsc --noEmit` 및 변경 파일 ESLint. 기존 실패와 신규 실패를 구분한다.
- 로컬 빌드는 기존 환경만으로 가능한 경우 수행한다. 실패를 해결하려고 env·대시보드·DB를 변경하지 않는다.
- 실제 OAuth·웹 클라이언트 왕복은 외부 선행 조건 충족 후 별도로 검증한다. 미실행을 통과로 기록하지 않는다.

### 9.3 최종 인수 기준

1. 로그인 왕복 후 인가 요청이 보존되고, 상세 조회 정보로 동의 여부를 선택할 수 있다.
2. 허용·거부 모두 서버 세션·CSRF·활성 사용자 검사와 Supabase SDK를 거친다.
3. 비로그인 MCP 401에서 공개 메타데이터와 인가 서버를 찾을 수 있다.
4. P0 정책을 만족한 OAuth 토큰만 기존 사용자 ID로 MCP를 실행한다. 만료·잘못된 audience·비활성·권한 부족은 거부한다.
5. 개인 토큰 동작과 §21의 사용자별 한도·한국어 결과·요청 client 식별·문서 보호 규칙이 유지된다. OAuth용 업무 로직을 복제하지 않는다.
6. 보안·파일 길이·단위 테스트 게이트를 통과하고, 미확인 운영 조건을 별도 보고한다.
7. 범위 밖 설정·DB·배포 변경이 없다.

## 10. 이번 기획 단계의 검토 한계

저장소 설계·코드·설치 SDK·로컬 Next.js 문서와 공개 공식 문서를 분석했다. Aside는 로컬 연결 제한으로 사용하지 못해 공개 문서 확인에 웹 검색을 사용했다. 운영 env·대시보드·실제 토큰·커넥터에는 접근하지 않았다.

현재 단계에서는 문서만 작성하므로 기능 테스트·빌드·실연결은 실행하지 않는다. 특히 scope 권한 근거와 audience의 미확정 사항을 완료로 간주하지 않는다.
