# 주간업무 작업 올리기 (weekly-autolog) — 설계

작성 2026-11-30 · 개정 2026-12-01 **v4**(v3 + 반증 리뷰 2회 반영) · 기획: `docs/01-plan/features/deploy-worklog.plan.md`
상태: **대장 승인 대기** — 승인 후 1차를 오케스트레이터 `--phase=3`(백엔드 Codex / 화면 Claude)으로 구현
※ 문서 파일명 slug `deploy-worklog` 는 오케스트레이터 연결용으로 유지. 코드·DB 이름은 기존 업무일지 양식(`lib/templates/worklog.ts`, `WORKLOG_*`)과 겹치지 않게 **`autolog`** 사용.

---

## 0. 설계 근거 (✅ 코드·운영 데이터·대시보드로 직접 확인, 2026-11-30~12-01)

| # | 사실 | 근거 |
|---|---|---|
| F1 | 주간업무 행 = `input_values.work_rows` JSON 문자열 `[{date,content,progress,note}]`, 네 칸 문자열, 파서는 네 칸만 다시 만듦 | `lib/documents/weekly-work-rows.ts:13-32` |
| F2 | 행 날짜 칸 자유 형식, 대부분 빈칸 | 운영 주간업무 23건 |
| F3 | 한 날짜에 행 여러 개 사용(행 = 작업 단위) | 운영(신은수 11/05·11/06 각 2행) |
| F4 | 같은 사람·주 주간업무 2개 사례, 유일성 없음 | 운영 |
| F5 | 주차 묶기 = `created_at`(KST 월~일), 대표 화면은 `template_id is null`+후보 필터 | `components/weekly-reports/helpers.ts:57-92`, `api/weekly-reports/overview/route.ts:42-43` |
| F6 | 빌트인 다운로드·미리보기는 항상 `input_values` 로 다시 그림 | `download-plan.ts:38,48-49` |
| F7 | 행 네 칸은 `escapeHtml` 후 표로 → 문장 속 태그는 해석 안 됨 | `lib/renderers/template-render-data.ts:116-133` |
| F8 | 잠금 `in_approval·submitted·approved`, 반려 = `rejected`(잠금 아님) | `document-status.ts:12`, `approvals/[requestId]/decide/route.ts:94` |
| F9 | 052·054·059·062·063·076 트리거는 서버 권한(auth.uid() null)이면 통과, `created_at` 안 건드림, 059 는 주석 없는 본문이면 입력값 유지 | 각 마이그레이션 |
| F10 | `documents.id` 기본값 `uuid_generate_v4()`, `status` 기본 'completed', `version_number` NOT NULL 기본 1 | `schema.sql:77,83`, 008 |
| F11 | **`output_format`·`storage_path` 칼럼은 저장소 마이그레이션에서 만들지 않음**(운영에서 추가된 칼럼) → 하네스는 운영 실제 칼럼으로 검증해야 | grep(052·054·070 은 참조만) |
| F12 | 새 버전 = `parent_id=원본, version_number=최대+1` 새 행(평평한 구조), 코멘트 반영은 원본에 +1 하고 이전 판을 낮은 번호 자식으로 | `document-links.ts:38`, `versioning.ts:40-77` |
| F13 | 문서 PATCH·코멘트 반영은 `input_values` 를 통째로 교체, `updated_at` 없음, 동시 편집 감지 없음 | `api/documents/[id]/route.ts:113-124`, `apply-comments/route.ts:256-257` |
| F14 | 긴 입력칸 한도 50,000자 — 넘으면 그 칸 수정이 거부됨 | `input-validation.ts:20,83` |
| F15 | 인증은 쿠키 세션뿐, 변이는 Origin+CSRF 필수 / `/api/*` 는 프록시 리다이렉트 없음 | `mutation-guard.ts:9-54`, `proxy.ts:18` |
| F16 | CSRF 게이트: 지정 모듈 가드를 핸들러 첫 문장에서 호출 + `if (x.error) return` 형태, `export { handler as POST }` 는 판정 불가로 빌드 실패 | `scripts/csrf-guard-scan.mjs:17-23,41-71,120-145,177-183` |
| F17 | 새 RLS 테이블은 `active_user_required` RESTRICTIVE 직접 생성 | `071_active_user_rls.sql:40-50` |
| F18 | 알림 함수는 행동자 본인 제외, `actor_id` null 허용, 기존 호출 11곳 | `create-notification.ts:33-35`, `037:18` |
| F19 | 요청 한도 `consumeBudget` 재사용 가능(초과 문구는 'AI 요청 한도'로 고정 → 감싸야 함) | `rate-limit.ts:9,14` |
| F20 | 검색용 임베딩 `scheduleDocumentEmbedding` 은 사용자 `ai:all`(120/시간)·`ai:embedding` 을 씀 | `embed-document.ts:49-65`, `rate-limit-config.ts:1` |
| F21 | ~~진입 비밀번호 재확인 `requireAccountUnlock`~~ → **정정(12-01 갭분석 G1)**: 이 함수는 진입 비밀번호를 설정한 사용자만 막고 미설정이면 그냥 통과(`account-unlock.ts:89`) — 대부분 직원에게 재확인이 없음. 로그인 비밀번호 재확인 `verifyCurrentPassword`(쿠키 영향 없는 일회용 클라이언트, 본인 비밀번호 변경에서 사용 중, `lib/auth/password-change.ts:9`)로 교체. 공휴일 `leave_calendar`(운영 존재 확인), 휴가 `leave_requests` | `account-unlock.ts:75-91`, `password-change.ts:9-22`, 045 |
| F22 | Claude Code `claude mcp add` 기본 범위 **local**(그 폴더만), `--scope user` 필요 / `!` 로 실행한 명령은 대화 기록에 남음 | 로컬 `--help` |
| F23 | 클리오 Supabase OAuth Server(BETA) 메뉴 있음·꺼짐 | 대시보드 화면(변경 안 함) |

---

## 1. 전체 구조
```
 [Claude Code] "올려" ─ MCP(HTTP, 개인 토큰) ─▶ POST /api/mcp ─┐
 [대시보드 '오늘 한 일'] ─ 쿠키 세션 ─▶ /api/autolog/items ─────┤
                                                                ▼
                         lib/autolog/items-service (공용) ─▶ autolog_items (사람·날짜·작업키 = 갱신)
                                                                ▼
                         sync-week ─▶ 그 주 '자동 주간업무' 1개 ─▶ 자동 행 반영 (RPC 한 트랜잭션: 행 + 항목 상태)
                              ▲
              매일 00:10 정리(대기·문서에서 빠진 행·작성일·임베딩) · 평일 17:00 알림(휴가·공휴일 제외)
 [2차] ChatGPT·claude.ai 웹 ─ MCP(OAuth) ─▶ 같은 /api/mcp
```

## 2. 결정과 대안 비교

**D1 기본 방식** — AI 세션 '올려' + 대시보드 한 줄 + 17시 알림(대장 제안 채택). 탈락: 자동 수집(품질·운영 부담·잡음) / '올려'만(누락) / 둘 다(중복 정리 복잡, §18 선택 기능으로).

**D2 저장 단위** — `(사람, 날짜, 작업키)` 유일 → 다시 올리면 갱신. 작업키: 서버가 정규화(소문자·공백/밑줄→하이픈·허용 문자 외 제거, 리뷰 L6). AI 는 도구가 준 목록의 키를 재사용. 대시보드 항목 키는 `d-` 접두어(제목 정규화)로 AI 키와 섞이지 않음. 탈락: `work_logs` 재사용(하루 1칸) / 날짜만 유일.

**D3 문서** — 자동화가 주마다 자기 문서 1개를 만들고 추적. 그 주에 **사용자가 직접 만든 주간업무가 이미 있으면** 새로 만들지 않고 항목을 `pending(manual_report)` + 알림 "이번 주 직접 쓴 주간업무가 있습니다 — 설정에서 '그 문서를 반영 대상으로' 또는 '자동 문서 따로 만들기'"(리뷰 M7·M11, 대표 화면 2개 방지). 탈락: 사람 문서 자동 추정(F4).

**D4 자동 행 식별·사람 편집 존중** (리뷰 H1·H3·M1·M2·M3 반영)
- 비고 칸 끝에 표시 `[자동#<항목id 앞 8자>.<해시 4자>]`, 해시 = sha256(`NFC(content)` + `\0` + `NFC(progress)`) 앞 4자. 표시는 **정규식으로 찾고 비고의 나머지 글은 보존**(사람이 비고에 글을 더해도 표시는 유지)
- 행 판정
  - 표시 있음·해시 일치 → 기계 그대로 → 최신 내용으로 교체(**날짜 칸은 건드리지 않음** — 사람이 고친 날짜 보존)
  - 표시 있음·해시 불일치 → **사람이 고침** → 손대지 않고 항목 `user_edited`. 대시보드·설정·도구 응답에 "직접 고친 행 — [자동 기록으로 되돌리기]" 버튼(누르면 표시 다시 찍고 교체)
  - 표시 없음·내용과 진행률이 항목 렌더 결과와 정확히 같음 → 같은 행으로 보고 표시 다시 찍음(사람이 비고를 지운 경우)
  - 항목 있음·행 없음 → **다시 넣지 않음**, 항목 `missing_in_doc`(사람이 지웠는지, 열린 편집 화면 저장으로 덮였는지 구분 불가 F13). 다시 넣는 경우는 ① 이번에 그 항목을 올린 경우 ② 사용자가 화면에서 [다시 넣기] 누른 경우만. 대시보드·설정에 "문서에서 빠진 자동 행 N개" 표시, 매일 정리 작업이 감지해 알림 1회(리뷰 H3 — 덮인 채 상신 방지)
  - 표시 있음·항목 없음(삭제됨) → 해시 일치면 행 제거, 불일치면 사람 행으로 둠
- 행 끼워 넣기(리뷰 L4): 새 자동 행은 '같은 날짜 이하인 마지막 자동 행' 뒤, 없으면 첫 사람 행 앞(표 맨 위 쪽), 사람 행 순서는 그대로
- 탈락: 서버 칼럼 last_written 비교(원자성·열린 편집기 오판) / 숨은 id 키(F1) / 매번 전체 재생성 / 사라진 행 자동 복구(사람이 지운 행이 되살아남, 리뷰 H1)

**D5 반영할 수 없는 문서** — 항목은 저장하고 대기 + 알림(하루 1회)
| 문서 상태 | 처리 |
|---|---|
| 결재중(`in_approval·submitted`) 또는 결재 요청 pending | `pending(locked)` — 반려되면 다음 반영·정리 때 반영 |
| 반려 `rejected` | 잠금 아님 → 바로 반영 |
| 승인 `approved` | 그 주 대기 항목 `dismissed` + 알림 1회(기록은 남음) |
| 사용자가 새 버전을 만듦 | `pending(new_version)` + "설정에서 최신 버전을 반영 대상으로" |
새 버전 판정(리뷰 M4): `root := coalesce(parent_id, id)` 체인에서 `id <> 대상` 이고 (`version_number > 대상 번호` 또는 (`= 대상 번호` 이고 `created_at > 대상 생성시각`))인 행이 있으면 새 버전. 코멘트 반영 스냅샷(대상보다 낮은 번호)은 무시. 탈락: 새 버전 자동 생성·자동 추종 / 다음 주 문서 / 잠금 무시.

**D6 주 경계·생성 시각** (리뷰 M11) — 자동 문서 `created_at = least(now(), 그 주 첫 항목 날짜 09:00 KST)`(미래 시각 금지). 지난주 항목으로 지난주 문서를 처음 만드는 경우 D3 의 '직접 쓴 문서' 검사를 반드시 거침. 제목 `주간업무 (YYYY-MM-DD)` 날짜 = created_at 날짜.

**D7 MCP 구현 — `mcp-handler` 2.4.0 채택(0단계 시험 통과, 2026-12-01)** — 설치: `mcp-handler@2.4.0`·`@modelcontextprotocol/server@2.4.0`·`zod@4.3.6` 버전 고정(`package.json` 반영 완료). 시험 결과(✅): 가드 먼저→`handler(req)` 위임 구조에서 토큰 없음 401·초기화→도구 목록→도구 호출 왕복·한글 인자·입력 길이 초과 시 라이브러리 자체 검증(`isError`)·응답 `text/event-stream`, 설치 상태 `tsc`·`next build` 종료 코드 0·CSRF 게이트 미보호 0.
사용법: `createMcpHandler((server) => server.registerTool(name, { title, description, inputSchema: z.object({...}) }, handler), { serverInfo })`. 라우트는 **직접 정의한 `export async function POST(req)`** 첫 문장에서 `withPersonalToken` 호출 후 `handler(req)` 위임(F16 — `export { handler as POST }` 금지), GET·DELETE 는 405. 도구 콜백에서 사용자 id 는 가드 결과를 클로저로 넘김(요청마다 핸들러 생성 또는 요청 컨텍스트 사용 — 구현 시 요청 간 사용자 섞임이 없는 방식만 허용).

**D8 인증** — 1차 개인 토큰(대장), 2차 OAuth(웹 3명). 토큰 발급은 **로그인 비밀번호 재확인**(`verifyCurrentPassword`, F21 정정) + 틀린 시도 한도(사람당 15분 5회, `consumeBudget` `pat:verify`) + 만료 기본 90일·최대 365일(무기한 없음) + 발급 알림·감사(리뷰 M9). 탈락: 진입 비밀번호(미설정 직원은 무확인 — G1) / 확인 없이 알림만(설계 의도 미달).

---

## 3. 데이터베이스 — `supabase/migrations/079_weekly_autolog.sql`
공통: `begin; set local lock_timeout='3s'; … commit;` · DROP 없음 · 멱등 · RLS + `active_user_required`(F17) + `revoke all from anon, authenticated` + `grant all to service_role` · 헤더(배경·조치·되돌리기·**적용 전 확인 SQL: 운영 `documents` 칼럼 목록·트리거 목록**, F11)

### 3.1 `personal_access_tokens`
id · user_id → users cascade · name 1~50 · token_hash unique(sha256 hex) · token_prefix · scopes text[] default `{autolog:write}` · created_at · expires_at **not null**(≤365일) · last_used_at · revoked_at. 인덱스 `(user_id) where revoked_at is null`. 앱 상한 활성 5개.

### 3.2 `autolog_settings`
user_id pk → users cascade · enabled bool not null · reminder bool default true · updated_at
- 행 없음 = 아직 안 씀 → 첫 항목 저장(대시보드·MCP) 시 enabled=true 로 생성
- enabled=false(사용자가 끔) → 쓰기 거부 "설정에서 주간업무 자동기록을 켜 주세요", 위젯은 '켜기' 카드, 알림·정리 대상 제외(리뷰 L12)

### 3.3 `autolog_items`
id · user_id → users cascade · work_date date(오늘 −13~0일, KST) · task_key text `^[a-z0-9가-힣][a-z0-9가-힣-]{0,39}$`(서버 정규화 후) · title 1~60 · content 0~300 · progress 0~20(줄바꿈→공백, 제어문자 제거) · source in ('mcp','dashboard') · client 0~40 · sync_status in ('pending','applied','user_edited','missing_in_doc','deleting','dismissed') · pending_reason null in ('locked','new_version','manual_report','conflict','week_dismissed','error') · notified_at · created_at · updated_at
unique `(user_id, work_date, task_key)` · 인덱스 `(user_id, work_date)`, `(sync_status) where sync_status in ('pending','deleting','missing_in_doc')`
- 상한(리뷰 M6): 사람당 하루 20개·주 60개 — 넘으면 400 "이번 주 항목이 너무 많습니다"
- 삭제(리뷰 M3): 바로 지우지 않고 `deleting` → 행 제거가 반영된 뒤 실제 삭제(잠긴 문서면 대기)

### 3.4 `autolog_weeks`
pk(user_id, week_start) · document_id → documents on delete set null · document_created_at · period_written · report_date_written · rows_hash(마지막 반영 결과 해시 — 변화 없으면 건너뜀) · embedded_at
- document_id null + document_created_at 있음 = 사용자가 삭제 → 재생성 안 함(`week_dismissed`)
- 보고기간·작성일은 문서 값이 `*_written` 과 같을 때만 다시 씀(사람 수정 보존)

### 3.4.1 구현 반영 칼럼(12-01 갭분석 G2 — 설계 갱신)
`autolog_weeks.automatic_document_id`(자동 문서 id — '자동 문서 따로 만들기'를 반복해도 같은 자동 문서 재사용), `changed_at`(문서 행이 실제로 바뀐 시각 — 매일 정리 때 임베딩 대상 판단)

### 3.5 RPC (security definer, `search_path=public`, service_role 만, 071 형식 소유자 점검)
구현은 설계의 두 함수에 더해, 앱 코드의 '세고 → 넣기' 경합을 없애려고 아래 함수를 DB 잠금 안으로 옮겼다(전부 같은 사람·주 advisory lock):
`autolog_save_item`(설정 자동 켜기·상한·upsert·unchanged 판정) · `autolog_set_target`(반영 대상 바꾸기·자동 문서 재사용) · `autolog_mutate_item`(삭제 표시·되돌리기) · `autolog_defer_items`(대기 사유 기록, 승인 마감은 **pending·deleting 만** dismissed) · `autolog_list_weeks`(설정 화면 주 목록·후보 문서) · `autolog_pending_weeks`·`autolog_reminder_candidates`(정리·알림 대상 일괄 조회, N+1 방지) · `autolog_existing_markers`(다른 주 표시의 항목 존재 확인 — 조회 실패를 '삭제됨'으로 오판하지 않음) · `autolog_create_token`(활성 5개 상한·만료 범위)
**`autolog_ensure_week_document(p_user, p_week_start, p_title, p_content, p_input_values jsonb, p_created_at)` → (document_id, state)**
- `pg_advisory_xact_lock(hashtextextended('autolog:'||p_user||p_week_start, 0))`
- existing / dismissed / `manual_report`(그 주 KST 범위에 사용자가 만든 다른 주간업무 루트 문서가 있으면 — 076 의 `document_builtin_template_name` SQL 판정 재사용) / created
- INSERT 칼럼 명시: `title, content, input_values, status, created_by, output_format, created_at` — **RPC 가 강제**: `created_by=p_user`, `status='draft'`, `output_format='pdf'`, `template_id·parent_id·origin_document_id·storage_path=null`, `input_values.__template_name='주간업무'`, `created_at=least(now(), p_created_at)`
**`autolog_apply_rows(p_document, p_user, p_week_start, p_expected_rows, p_expected_period, p_expected_date, p_rows, p_period, p_report_date, p_content, p_item_results jsonb)` → text**
- 같은 주 advisory lock + 문서 `for update`
- missing / forbidden(작성자≠p_user) / locked(상태 또는 결재 요청 pending·approved) / approved / new_version(D5) / conflict(`work_rows`·`report_period`·`report_date` 중 하나라도 `is distinct from` 기대값, 리뷰 L3) / too_long(`char_length(p_rows) > 50000`, F14)
- applied: `input_values = coalesce(input_values,'{}') || {work_rows, (null 아니면) report_period, report_date}`, content 갱신, **같은 트랜잭션에서 `p_item_results`(항목 id → 새 상태)로 `autolog_items` 상태 갱신 + weeks.rows_hash·*_written 갱신**(리뷰 L11 — 동시 반영 시 낡은 상태로 덮지 않음)

### 3.6 PGlite 하네스 `supabase/tests/weekly-autolog.mjs` (저장소 기존 하네스 위치·외부 pglite 방식과 같음)
- **운영 documents 트리거 7개를 원문에서 추출해 그대로 적용**: 047 `trg_leave_document_lock` · 052 · 054 · 059 · 063 `documents_link_guard` · 069 `trg_admin_only_locked_document_delete` · 076 (✅ 12-01 운영 `pg_trigger` 조회 — 062 `documents_version_parent_guard` 는 운영에 없으므로 제외), documents 는 **운영 칼럼 16개**(✅ 12-01 `information_schema.columns` 조회: id·title·content·template_id·source_file_ids·instructions·status·created_by·created_at·storage_path·parent_id·version_number·origin_document_id·origin_context·output_format·input_values)로 재현(F11, 리뷰 M10)
- 단언: 세션 권한 42501 · active_user_required · 멱등 · id 생략 생성 · status/created_by/output_format 강제 · 동시 ensure 2건→1개 · manual_report 판정 · 삭제 후 dismissed · created_at 미래 금지 · apply 각 결과 · 키 없음 conflict · 50,000자 초과 too_long · 항목 상태 원자 갱신 · `__template_name` 보존 · 소유자 비우회 시 중단 — 단언마다 변이 시험

## 4. 인증
### 4.1 개인 토큰 (`src/lib/http/token-guard.ts`, `src/lib/tokens/personal-tokens.ts`)
- 형식 `clio_pat_` + base64url(32바이트), 발급 응답에서만 평문, 저장 sha256
- `withPersonalToken(request, scope)` → Bearer 형식 → 해시 조회(폐기·만료 제외) → admin 으로 `users.is_active`(비활성 403) → scope → `last_used_at` 5분 단위 갱신 → `{error, userId, tokenId, admin}`
- 401 응답(리뷰 M7): 상태 401 + `WWW-Authenticate: Bearer error="invalid_token"` + JSON-RPC 오류 본문 "토큰이 없거나 만료·폐기되었습니다 — 클리오 설정에서 다시 발급"
- CSRF 게이트: `GUARD_MODULES.withPersonalToken = "@/lib/http/token-guard"` + **허용 라우트 목록 `POST /api/mcp` 만**(그 밖에서 쓰면 빌드 실패, 리뷰 L3)
- 발급: `withMutation` + 본문 `password`(로그인 비밀번호) → `consumeBudget(pat:verify, 5회/15분)` → `verifyCurrentPassword(이메일, 비밀번호)`(틀림 401·확인 불가 503) + 만료 30·90(기본)·365일 + 활성 5개 상한(RPC `autolog_create_token`) + 본인 알림·감사 `pat.create`. 비밀번호는 저장·로그 금지
- 폐기: 설정 / 비활성화 — `syncAuthBanOrRevert` 안에서 **`isActive=false` 이고 차단 성공한 경우에만** `revokeUserTokens`(활성화·되돌림 경로 제외, 리뷰 L1) / 사용자 삭제 cascade / 감사 `pat.revoke`
### 4.2 2차 OAuth — §17

## 5. 날짜·주 규칙 (`src/lib/autolog/week.ts`, 순수)
KST · 주 월~일 · 날짜 라벨 `MM/DD (요일)` · 보고기간 월~금(토·일 항목 있으면 끝 연장) · 작성일 = 그 주 마지막 항목 날짜 · created_at D6

## 6. 공용 서비스 (`src/lib/autolog/items-service.ts`) — MCP·대시보드가 같은 함수 사용
- `listItems(userId, {from, to})`
- `upsertItem(userId, input, source, client)`: 검증·정규화(`item-request.ts`) → 상한 → `consumeBudget(admin, userId, 'autolog:write', {limit:120, windowSeconds:3600})`(초과 문구는 '작업 올리기 한도'로 감쌈, F19) → upsert → **내용이 전과 같으면 `unchanged` 로 끝(문서·임베딩 안 건드림, 리뷰 M5)** → 아니면 `syncWeek` → `{status, item, sync}`
- `deleteItem` → `deleting` → `syncWeek`
- `restoreItem`(되돌리기·다시 넣기)
- 사용자 정보는 admin 으로 이름·부서·직급만 읽는 가벼운 로더(서명 파일 내려받는 `loadUserGenerationContext` 쓰지 않음, 리뷰 L7)

## 7. 주 반영 (`src/lib/autolog/sync-week.ts`)
1. `autolog_ensure_week_document` → dismissed/manual_report 면 항목 대기 처리 후 끝
2. 문서 읽기 → `mergeWeekRows`(`rows.ts` 순수, D4) → 새 rows·기간·작성일 + 항목별 결과
3. 결과 rows_hash 가 weeks.rows_hash 와 같고 기간·작성일도 같으면 **RPC 생략**(리뷰 M5)
4. `autolog_apply_rows` → applied / conflict(2부터 2회 재시도 후 pending) / 그 밖 D5 표
5. **임베딩은 반영 때 하지 않고** 매일 정리 작업이 그날 바뀐 문서만 1회(F20 — 사용자 AI 한도 보호)
6. 행 칸: content = `제목 — 내용`(한 줄), progress, note = (사람 글 보존) + 표시. content(검색용) = 행 마크다운 표(`|`·줄바꿈 이스케이프, 리뷰 L5)

## 8. MCP — `POST /api/mcp` (1차: 개인 토큰 `autolog:write`)
- 본문: `Content-Length` 64KB 초과 413, 읽을 때도 상한(리뷰 L8) / `notifications/initialized` 등 알림 메시지 202
- 서버 안내: "사용자가 작업을 주간업무에 올려 달라고 하면 먼저 autolog_list 로 이번 주 항목을 보고, 같은 작업이면 그 task_key 로 갱신하라. 제목은 결과 중심 한 줄, 내용 1~2문장, 진행률 '완료'·'진행 60%'. 커밋 접두어·파일 경로·비밀값·사람 이름 금지"
- 도구: `autolog_list({from?, to?})` · `autolog_upsert({date?, task_key, title, content?, progress?})` · `autolog_delete({date, task_key})` — 응답은 한국어 요약 + 구조 데이터(대기·사람 수정·문서에서 빠짐 안내 포함)

## 9. 대시보드·설정 API (쿠키, 변이 `withMutation`, 본인 데이터만)
`/api/autolog/items`(GET·POST·DELETE) · `/api/autolog/items/restore`(POST) · `/api/autolog/sync`(POST, 지금 반영) · `/api/autolog/target`(POST, 반영 대상 문서 바꾸기 — 본인 작성·잠금 아님·같은 주만) · `/api/autolog/settings`(GET·PUT) · `/api/settings/api-tokens`(GET·POST) · `/[id]`(DELETE)

## 10. 예약 작업 (`vercel.json`, `CRON_SECRET`)
- **`/api/cron/autolog-daily` 매일 00:10 KST**: 대상 = enabled 활성 사용자의 ① pending·deleting 항목이 있는 주(최근 4주) ② 이번 주·지난주(문서에서 빠진 자동 행 감지 — 리뷰 H3) / 처리: syncWeek 재실행, 승인 주 dismissed, 4주 넘은 대기 dismissed, `missing_in_doc` 새로 생기면 알림 1회, 그날 바뀐 문서 임베딩, 이번 주 작성일 정리(리뷰 L13) / 280초 예산
- **`/api/cron/autolog-reminder` 평일 17:00 KST**: enabled·reminder 활성 사용자 중 **오늘 항목 0건**이고 **승인된 휴가일·공휴일이 아닌** 사람(F21, 리뷰 M12) → 알림 "오늘 올린 작업이 없습니다 — AI 에게 '주간업무에 올려'라고 하거나 대시보드에 한 줄"

## 11. 화면
- **설정 탭 '주간업무 자동기록'**(shell 의 `SettingsTab` 과 `settings/page.tsx` 캐스트 둘 다 `'autolog'` 추가): 켜기·17시 알림 / 토큰(진입 비밀번호 확인 → 이름·만료 → 평문 1회·복사 → 목록·마지막 사용·폐기) / **AI 연결 안내**(§12.1) / 최근 14일 항목·상태(대기·사람 수정·문서에서 빠짐)·[되돌리기]·[다시 넣기]·[지금 반영]·[반영 대상 바꾸기]
- **대시보드 '오늘 한 일'**: 켠 사람 = 오늘 항목·한 줄 추가·삭제·상태 / 안 켠 사람 = '켜기' 카드(리뷰 M8) / 조회 실패 시 위젯만 숨김
- 표준: 토스트·`useConfirmDialog`·`csrfFetch`·간격 gap/padding

### 12.1 AI 연결 안내 문구 (리뷰 H2)
> 1) 클리오 대화창이 아닌 **별도 터미널 창**을 여세요. 2) `read -s CLIO_PAT` 입력 후 토큰 붙여넣기(화면에 안 보임) 3) `claude mcp add --scope user --transport http clio https://clioai.vercel.app/api/mcp -H "Authorization: Bearer $CLIO_PAT"` 4) `unset CLIO_PAT`
> ⚠️ Claude Code 대화 안에서 `!` 로 실행하지 마세요(대화 기록에 토큰이 남음). `--scope project` 금지(저장소 파일에 평문 저장). 토큰은 `~/.claude.json` 에 평문으로 저장되니 PC 를 공유하지 마시고, 의심되면 설정에서 즉시 폐기.

## 12. 기존 코드 영향 — 수정하는 기존 파일 전부
| 파일(줄 수) | 변경 | 영향 없는 이유 | 확인 |
|---|---|---|---|
| `lib/notifications/create-notification.ts`(58) | `actorId: string\|null`, 타입 `autolog_pending`·`autolog_reminder`·`autolog_token` | 기존 11곳 문자열 → 동일, DB·토스터 null 허용(F18) | tsc·기존 알림 운영 확인 |
| `scripts/csrf-guard-scan.mjs`(220) | `GUARD_MODULES` 1줄 + 토큰 가드 허용 라우트 목록 | 기존 판정 불변 | 빌드 게이트·허용 밖 사용 실패 시험 |
| `lib/users/user-activation.ts`(75) | 비활성화 성공 시 토큰 폐기(L1 조건) | 1차 방어는 가드의 매 요청 활성 확인 | 단위 테스트 |
| `components/settings/settings-page-shell.tsx`(338) | 탭 1개(+6) | 본문은 새 파일 | 화면 |
| `app/(app)/settings/page.tsx` | 캐스트에 `'autolog'` | 기존 탭 불변 | 화면 |
| `app/(app)/dashboard/page.tsx`(276) | 위젯 배치(+3) | 독립 조회·실패 시 숨김 | 화면 |
| `vercel.json` | cron 2줄 | 기존 3개 유지 | Cron Jobs |
| `hooks/csrf-client.ts` | `ApiResult` 에 선택 칼럼 `code`(서버 ApiError 의 code — 토큰 발급 '비밀번호 틀림' 구분) | 선택 칼럼 추가만, 기존 호출부는 읽지 않음 | tsc·기존 화면 |
| `package.json` | `mcp-handler@2.4.0`·`@modelcontextprotocol/server@2.4.0`·`zod@4.3.6`(D7, 버전 고정) | 새 라우트에서만 import | 빌드 |
| documents(데이터) | 추적 테이블의 자기 문서만 생성·행 갱신, 사람 문서 불변(D3) | RPC 가 작성자·상태 강제 | PGlite·운영 |
**수정하지 않음**: 문서 PATCH·편집기·코멘트 반영·결재 흐름·다운로드 렌더·주간업무 화면·`users/route.ts`·`work_logs`·`rate-limit-config.ts`·기존 업무일지 양식.

## 13. 파일 분리 계획
**백엔드(Codex)**: `079_weekly_autolog.sql` · `scripts/check-weekly-autolog-sql.mjs` · `lib/http/token-guard.ts` · `lib/tokens/personal-tokens.ts` · `lib/autolog/{week,rows,item-request,items-service,sync-week,user-profile,daily-reconcile,reminder}.ts` · `lib/mcp/{server,tools}.ts` · 라우트 `api/mcp`, `api/autolog/{items,items/restore,sync,target,settings}`, `api/settings/api-tokens(/[id])`, `api/cron/{autolog-daily,autolog-reminder}` · 테스트 · §12 소폭 수정
**화면(Claude)**: `components/settings/{autolog-section,api-token-panel,autolog-items-panel,autolog-connect-guide}.tsx` · `components/dashboard/today-autolog-widget.tsx` · `hooks/{use-api-tokens,use-autolog-items,use-autolog-settings}.ts` · §12 탭·대시보드
각 200줄 이하 목표(게이트 500).

## 14. 견고성 4문
1. **규모**: 쓰기 120/시간, 하루 20·주 60 항목, 칸 길이, 행 50,000자, 본문 64KB, 변화 없으면 쓰기·임베딩 생략, 임베딩 하루 1회, 정리 280초·대상 한정
2. **수명주기**: 토큰 만료 필수·폐기·비활성 폐기·삭제 cascade / 항목 삭제 = deleting → 행 제거 후 삭제 / 문서 삭제 → 그 주 재생성 안 함 / 승인 주 마감 / 4주 넘은 대기 마감 / 한도 행 기존 정리 cron
3. **비정상 경로**: 재전송(unchanged) · 동시 쓰기(주 advisory lock·for update·기대값·상태 원자 갱신) · 열린 편집기 덮어쓰기(missing_in_doc 감지·알림·다시 넣기) · 사람 수정(해시·되돌리기) · 결재중·승인·새 버전·직접 쓴 문서 · 남의 데이터(본인만) · 토큰 위조·만료·비활성 · 입력 위조·키 정규화·날짜 범위 · 문장 속 태그(F7) · 미래 created_at · 휴가·공휴일 알림
4. **적대적 검토**: 반증 리뷰 2회 완료(§19) + 구현 후 오케스트레이터 교차검수 + 독립 반증 리뷰 + PGlite 변이 시험

## 15. 검증 계획
- 0단계(D7): MCP 라이브러리 왕복 단위 시험 + CSRF 게이트 통과 + `next build` 종료 코드
- 단위: week · rows(교체·표시 정규식·비고 보존·해시 정의·되살리지 않음·삭제·끼워 넣기·날짜 보존·user_edited·되돌리기) · item-request(정규화·위조) · token-guard(401 형태 포함) · MCP 도구 입출력
- PGlite §3.6 (실제 트리거·운영 칼럼)
- 로컬: `npm test`, `tsc`·`npm run build` **종료 코드**로 판정
- 운영(승인 후): 적용 전 확인 SQL(칼럼·트리거) → 079 리허설→적용 → `deploy clio` → 설정에서 토큰(진입 비밀번호) → 별도 터미널에서 연결 → Claude Code '올려' → 화면·PDF → 같은 작업 다시(행 수 그대로) → 대시보드 한 줄 → 열린 편집기 덮어쓰기 시나리오·결재중 시나리오는 **시험 문서로**(실데이터 상신 금지) → 다음 날 00:10 정리·평일 17시 알림

## 16. 배포 순서·되돌리기
1. 079 2. `deploy clio` 3. 대장 토큰·연결 4. 며칠 사용 5. 직원 대시보드 안내 6. 2차
되돌리기: 앱 직전 배포 재배포(새 라우트·cron 만 사라짐) / 새 테이블·함수는 남겨도 무해(079 헤더에 정리 SQL) / 자동 문서는 일반 주간업무로 계속 사용

## 17. 2차 — 웹 3명 OAuth
- Supabase Auth OAuth 2.1 Server(F23) + 동적 등록, 클리오는 동의 화면(`/oauth/consent`)·`/.well-known/oauth-protected-resource`·`/api/mcp` 의 Supabase 토큰 검증 추가(개인 토큰과 병행)
- ⚠️ 프록시가 로그인 리다이렉트 때 쿼리를 버림(`proxy.ts:39-40`) → 동의 화면 진입 쿼리 보존 처리 필요(리뷰 L14)
- ChatGPT Business: 관리자가 커넥터 등록·배포, 쓰기 베타(⚠️ 도움말 엇갈림 — 관리자 콘솔 확인) / Claude Pro: 본인 커넥터 추가
- ⚠️ OAuth 서버 베타 제약은 2차 첫 단계에서 시험

## 18. 선택 기능 후보 — 배포·커밋 자동 보고 (대장 12-01 '나중에')
`autolog_items.source` 에 `deploy` 추가, task_key = 저장소 이름. 붙일 때 이전 리뷰(H1~H3·M3·M5·M6·M8)를 다시 적용.

## 19. 반증 리뷰 반영 기록 (2026-12-01)
- **1차(이전 자동 수집 설계 대상, HIGH5·MED9·LOW9)**: v3 해당분 반영 — 생성 RPC 칼럼·강제, 행 안 판정, 한 줄, 기간·작성일 보존, 대상·마감 기준, 새 버전, 호출부 11곳, 탭 캐스트, 가드 허용 목록, IS DISTINCT FROM, 제목 날짜, 반려 문구. 자동 수집 관련 지적은 방향 전환으로 소멸(§18 때 재적용)
- **2차(v3 대상, HIGH3·MED12·LOW14)**: H1 사라진 행 되살리지 않음·비고 보존·표시 재찍기 / H2 연결 안내 재작성 / H3 missing_in_doc 감지·알림 / M1 id 8자 / M2 되돌리기·날짜 보존·해시 정의 / M3 deleting / M4 새 버전 판정 / M5 변화 없으면 생략·임베딩 하루 1회 / M6 항목 상한·50,000자 / M7 401 형태·POST 직접 정의 / M8 켜기 카드 / M9 발급 재확인·만료 필수 / M10 실제 트리거·운영 칼럼 하네스 / M11 created_at·직접 쓴 문서 / M12 휴가·공휴일 / L1~L14 전부(§ 해당 위치)

## 20. 알려진 한계·위험
- '올려'를 잊거나 AI 없이 한 일은 대시보드 한 줄 없이는 안 들어옴(17시 알림까지만)
- AI 가 새 키를 지으면 같은 작업이 2행 — 도구 지시·목록 재사용으로 줄이고 화면에서 삭제
- 열린 편집기 덮어쓰기는 자동 복구하지 않음(사람 삭제와 구분 불가) — 감지·알림·다시 넣기 버튼
- 결재 문서 비고 칸에 `[자동#…]` 표시가 보임(판정에 필요)
- MCP 라이브러리 Next 16 동작 미확인(0단계)
- 웹 3명은 2차 전까지 대시보드만
- 부수 발견(범위 밖): `deploy.sh` 의 bmicns·nexio·nurse·nsfarm 경로 불일치(⚠️ 미검증)

## 21. 구현 검증 후 보강 규칙 (2026-12-01, 갭분석·교차검수·크로미 직접 검증)
| # | 규칙 | 이유(근거) |
|---|---|---|
| R1 | 토큰 발급 = 로그인 비밀번호 재확인(D8·§4.1) | G1 — 진입 비밀번호는 미설정 직원 무확인 |
| R2 | 비활성화 시 토큰 폐기 실패는 로그만 남기고 비활성화 결과는 성공 유지 | L1 — 폐기 예외가 사용자 수정 API 500 으로 번짐. 1차 방어는 가드의 매 요청 활성 확인 |
| R3 | 승인 마감은 `pending`·`deleting` 항목만 `dismissed` | G4 — 이미 반영된 항목이 '마감'으로 오표시 |
| R4 | '문서에서 빠진 행' 알림은 상태가 **새로** `missing_in_doc` 로 바뀐 항목이 있을 때만 | G3 — 매일 반복 알림 |
| R5 | 작업키: 대시보드는 `d-` + 제목 정규화, 정규화 결과가 비면 `d-` + 제목 sha256 앞 8자 / MCP 는 `d-` 로 시작하는 키 거부(대시보드 항목 덮어쓰기 방지) | G6 |
| R6 | MCP 응답 = 항목별 한국어 요약(만듦·갱신·변화 없음 + 반영됨·결재 대기·직접 고친 행·문서에서 빠짐) + 구조 데이터 | G7 |
| R7 | `client` = 요청 `User-Agent` 의 첫 제품 토큰(40자, 없으면 'mcp') | G8 — 어떤 AI 도구에서 올렸는지 구분 |
| R8 | 목록 조회 한도 `autolog:read` 600/시간/사람(MCP·대시보드 공통) | L4 |
| R9 | 토큰 모듈(`lib/tokens/*`, `lib/http/token-guard.ts`)은 `lib/autolog/*` 를 import 하지 않음(공용 → 기능 의존 금지) | L8 |
| R10 | 화면 계약 타입은 `types/autolog.ts` 한 곳, 응답 정규화 함수는 `lib/autolog/client-contract.ts`(hooks 폴더에는 hook 만) | 프론트 #8, 5대 원칙 5 |
| R11 | 화면 문구는 서버 결과 상태로 안내(반영됨·대기·요청함 구분), 비밀번호 입력은 라벨·오류 연결 | 프론트 #6·#7 |
| R12 | 4주 지난 `pending`·`deleting` 마감은 정리 작업만 수행(사용자 쓰기 창은 −13일까지라 경합 없음) — 의도된 동작으로 유지 | L2 판단 |

### 21.1 최종 반증 리뷰(백엔드·화면) 반영 — 설계 정정 (2026-12-01)
| # | 규칙 | 이유(근거) |
|---|---|---|
| R13 | **고아 행 자동 삭제 폐지** — 행 제거는 '이번 주 내 항목의 삭제(`deleting`)'로만. 모르는 표시가 붙은 행은 사람 행으로 보고 건드리지 않음. `autolog_existing_markers` 제거 | 백엔드 MED-1(재현): 남의·지난주 자동 행을 복사해 오면 조용히 삭제됨 — 사람이 쓴 행은 비파괴가 기본 |
| R14 | **본문(content)은 그 주의 자동 문서(`automatic_document_id`)일 때만 기계가 갱신** — 사용자가 고른 대상 문서는 입력값(행·기간·작성일)만 바꾸고 본문은 그대로(`p_content` null) | 백엔드 MED-3: 직접 쓴 주간업무의 본문이 행 표로 통째로 덮어써짐 |
| R15 | 대기·마감 알림은 **상태가 실제로 바뀐 항목이 있을 때만** — `autolog_defer_items` 는 값이 같으면 갱신하지 않고 바뀐 행 수를 반환, 0 이면 알리지 않음 | 백엔드 MED-2: 승인·삭제·직접 작성 주에 매일 같은 알림 |
| R16 | 자동 문서 입력값에 `report_title:'주간업무'` | 백엔드 L1: 필수 입력값 누락으로 사용자 수정 저장이 막힘 |
| R17 | 4주 만료는 `autolog_expire_items` RPC 안에서 주 잠금으로 — pending→dismissed(updated_at 갱신), deleting→항목 삭제 | 백엔드 L2: 잠금 밖 갱신·deleting 잔존 |
| R18 | '지금 반영'·'반영 대상 바꾸기'에도 쓰기 한도 | 백엔드 L3 |
| R19 | 같은 내용 재전송(unchanged)이라도 항목이 대기(pending)면 반영 시도 | 백엔드 L4: 반영 실패 후 재시도가 복구 못 함 |
| R20 | 설정 행이 없는(아직 안 쓴) 사람이 설정을 저장하면 `enabled` 기본 true(첫 사용 = 켬) | 화면 MED-1: 알림만 끄면 기능 자체가 꺼짐 |
| R21 | 화면 간격은 gap/padding 만, `label` 은 텍스트만 감싸고 레이아웃은 바깥 div(전역 `label{display:inline-block}`·`*{margin:0}`) | 화면 MED-2·3 |
| R22 | 결과 안내 색: 반영됨·변화 없음 = 성공, 대기·실패 = 정보(파랑) | 화면 MED-4 |
| R23 | 기능 꺼짐 403 에 `code:'autolog_disabled'` → 위젯이 설정을 다시 읽어 '켜기' 카드로 | 화면 L1 |
| R25 | **R14 정정** — '본문 불변'은 `content` 를 SET 목록에서 **빼는 것**(같은 값을 다시 쓰는 것이 아님). 059 트리거 `documents_sync_input_values`(before update **of content**)가 SET 에 content 만 있어도 돌아 본문 첫 줄의 옛 `<!--DOCUMENT_INPUTS:-->` 주석으로 input_values 를 되돌린다. 더해 `apply_rows` 는 갱신 뒤 `work_rows` 가 실제로 들어갔는지 확인하고, 아니면 예외로 전체 롤백('반영됨' 거짓 보고 금지) | codex 반증(PGlite 재현: applied 인데 행 미반영) — HIGH, 설계 정정 후 진행 |
| R26 | `autolog_expire_items` 는 대상 주를 (사용자, 주) 오름차순으로 잠근다 — 겹친 실행 교착 방지. 위젯은 추가·삭제·되돌리기 모두 `autolog_disabled` 면 설정 재조회. 사용 전 안내 = '첫 작업을 올리거나 알림 설정을 바꾸면 켜짐'(R20 과 일치). 테스트: R19·R20 서비스 테스트(`lib/autolog/services.test.ts`), R25 사후 확인 단독(시험용 훼손 트리거) — 모두 수정 제거 시 실패 확인 | codex 2차 MED·LOW |
| R24 | 그 밖: 검색용 표 `[ ] ( )` 이스케이프, `forbidden` 문구, Windows PowerShell 연결 안내, 문장 속 버튼 크기, 순수 함수·타입은 lib/types 로(hooks·components 에서 분리), 대상 창 닫기 경합, 위젯 삭제 문구 | 백엔드 L8·화면 L5~L12 |
| — | `completed`(사용자가 '완료' 표시) 문서는 결재 잠금이 아니므로 계속 반영 — 의도된 동작 | 백엔드 L5 판단 |
| — | 비밀번호 변경·재설정 시 토큰 일괄 폐기, 폐기 실패 재시도 | 백엔드 L6 — 남은 위험(§20), 다음 단계 |
| — | 평문 토큰 창의 X 는 복사 전엔 닫히지 않음(실수 방지, 아래 [닫기]는 항상 닫힘) — 의도 유지 | 화면 L5 판단 |
| — | Windows PowerShell 연결 안내 — 실측 못 한 명령을 추측해 넣지 않음. 사무실 사용 환경(cmux·웹)과 무관, Windows Claude Code 사용자가 생기면 실측 후 추가 | 화면 L12 — 남은 위험 |
| — | 기존 화면(gmail 패널·일정 등)의 `label` flex 도 같은 전역 규칙에 눌림 — 이번 범위 밖, 클리오 여백 점진 정리 대상 | 화면 MED-2 파생 |
| 구현 위치 | `lib/autolog/item-view.ts`(상태 문구 순수 함수), `components/autolog/autolog-status-badge.tsx`(설정·대시보드 공용 UI), `hooks/use-autolog-result-toast.ts`(결과 안내 한 곳), `lib/autolog/result-text.ts`(`describeResult`) | R24 폴더 규칙 |
