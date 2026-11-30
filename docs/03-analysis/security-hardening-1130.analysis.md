# CLIO 보안 강화 묶음 — 설계·구현 갭 분석서 (security-hardening-1130)

> **분석 대상**: `docs/02-design/features/security-hardening-1130.design.md`(2026-11-30 15:08판)와 교차수정까지 반영한 작업 트리(브랜치 `feat/1130-backlog`, 미커밋)
> **분석일**: 2026-11-30 16:00 / **분석자**: 크로미
> **참조 리뷰**: [security-hardening-1130.review-backend.md](./security-hardening-1130.review-backend.md)(15:46), [security-hardening-1130.review-frontend.md](./security-hardening-1130.review-frontend.md)(15:40). 교차수정 반영 시각은 15:48~15:56(파일 mtime 기준)
> **표기**: ✅ = 이번에 코드·실행으로 직접 확인 / ⚠️ = 운영 DB·실기기가 필요해 확인하지 못함 / ❌ = 불일치 또는 미해소
> **이전 내용**: 이 파일의 메모 고도화 분석(2026-05-06)은 설계서 교체에 맞춰 대체했다. 원문은 Git `3a2f4b9`에 남아 있다.

---

## 0. 요약

| 항목 | 결과 |
| --- | --- |
| **Match Rate (코드 기준)** | **90%** (29개 항목 중 일치 24, 부분 4, 불일치 1 → (24 + 4×0.5) / 29 = 89.7%) |
| 운영 검증 | **0%**. 070~073 마이그레이션 미적용, 배포 전이다. 설계 §5의 "운영 검증"은 아직 시작하지 않았다 |
| 게이트 | ✅ 500줄 검사 통과(450줄 초과 경고 3개는 범위 밖 파일) / ✅ CSRF `--strict` 133개 중 보호 129·예외 4·미보호 0 / ✅ `tsc --noEmit` 통과 / ✅ 단위 테스트 256/256 통과 |
| 교차검수 해소 | 백엔드 18건 중 **해소 13(문서만 남은 2건 포함) · 미해소 4 · 운영 확인 필요 1** / 프론트 6건 중 **해소 3 · 미해소 3** (MED 이상은 전부 해소) |
| 새로 찾은 사항 | 4건 — 이 중 **배포 순서 누락(N1)은 운영 적용 전에 반드시 처리** |

**한 줄 결론**: 코드는 설계 의도를 거의 다 구현했고, 리뷰의 HIGH·MED 지적은 모두 근본적으로 고쳐졌다. 남은 위험은 세 가지다. ① 교차수정에서 바뀐 계약이 설계서에 반영되지 않았다. ② 마이그레이션보다 앱이 먼저 배포되면 AI·삭제·상신·파일 색인이 전부 멈추는데, 이 순서가 runbook에 명시돼 있지 않다. ③ DB 통합 시험과 운영 검증이 하나도 이뤄지지 않았다.

---

## 1. Match Rate 산정

설계서 §1~§5와 §7에서 검증 가능한 계약 29개를 뽑아 판정했다. 운영 실측이 필요한 항목은 코드 판정만 점수에 넣고, ⚠️로 따로 표시했다.

| # | 설계 항목 | 판정 | 근거 |
| --- | --- | --- | --- |
| 1 | B0 `ApiError`에 `code`·`headers`·`data` 확장, `errorResponse`가 반영 | ✅ | `src/lib/http/api-error.ts:3-16` |
| 2 | §2.1 `delete_document_chain` 시그니처·잠금 순서·잠금 후 재검사·service_role 전용 ACL | ✅ | `070_delete_document_chain.sql:44-105` |
| 3 | §2.1 SQLSTATE·DETAIL → HTTP 매핑 | ✅ 코드 / ⚠️ 실측 | `src/lib/documents/delete-chain.ts:6-24`. supabase-js가 `details`를 넘기는지는 아직 실제 응답으로 확인하지 않았다(설계 §7-3) |
| 4 | §3.1 DELETE: RPC만 판정, 기존 분리 DELETE 제거, 후처리가 실패해도 200 유지 | 🟡 부분 | 판정·삭제는 RPC 한 번으로 바뀌었다(`documents/route.ts:314-333`). 다만 후처리 catch에서 `assertAiBudgetAvailable(error)`를 다시 던질 수 있고(`:326,:331`), 역할 조회 실패를 403으로 답한다(`:320`). §4 B-L1·B-L2 참조 |
| 5 | §3.2·§2.2 상신: 조건부 UPDATE와 보상, 또는 (승인 후) 단일 트랜잭션 RPC | 🟡 부분 | 단일 트랜잭션 RPC `submit_document_approval`로 구현했다(`070:107-153`, `submit-guard.ts`). 기능적으로는 설계의 근본안이다. 그러나 ① 설계가 요구한 "시험 결과 보고 → 대장 승인" 절차의 기록이 없고 ② 시그니처가 설계(`uuid,uuid,jsonb`)와 다르며(`uuid,uuid,jsonb,text`) ③ 설계서 §2.2·§3.2가 갱신되지 않았다 |
| 6 | §2.3 071 활성 사용자 RESTRICTIVE 정책, DROP 없는 동적 DO 블록, `api_rate_limits` 제외, owner bypass 검사 | ✅ | `071_active_user_rls.sql:24-50` |
| 7 | §2.4 072 한도 테이블, `ON CONFLICT` 원자 소비, 인자 검사 22023, ACL, purge 함수 | ✅ | `072_ai_rate_limits.sql:68-116` |
| 8 | §2.5 `rate-limit-config.ts` 상수·bucket 22개·예약 UUID | ✅ | `rate-limit-config.ts:1-35` |
| 9 | §2.5 `enforceAiLimit`·`withProviderBudget` 계약 | ✅ | `rate-limit.ts:26-41`. 여기에 AsyncLocalStorage scope와 첫 유료 호출 때 차감하는 lazy 방식(`ai-budget-context.ts`)이 더해졌다. 설계 원칙("첫 유료 호출 직전")을 더 정확히 지키는 확장이라 불일치로 보지 않았다 |
| 10 | §3.4 429 본문(`code`·`retryAfterSeconds`)과 `Retry-After` 헤더 | ✅ | `rate-limit.ts:6-13` |
| 11 | §3.4 fail-closed: RPC 장애 시 503, provider 호출 0회 | ✅ 코드 / ⚠️ 실측 | `rate-limit.ts:14-25`, `ai-budget-context.ts:46-59` |
| 12 | §3.4 SSE는 스트림을 열기 전에 검사 | ✅ | 백엔드 리뷰 §5 확인 결과를 그대로 받아들였다(이번에 재실행하지 않음) |
| 13 | §3.4 SDK 자동 재시도 끔(`maxRetries: 0`), wrapper가 최대 1회 재시도하고 재시도도 차감 | ✅ | SDK 생성자 19곳 모두 `maxRetries: 0`. AI SDK 호출부 8개 파일 모두 호출 단위 `maxRetries: 0`(grep 전수). `rate-limit.ts:37-41` |
| 14 | §3.4 bucket 표의 전 경로 적용(22 bucket) | ✅ | 36개 경로를 전수 대조했다. route에 직접 있거나 공용 lib에 있다: `generate` → `generate-document.ts:46`, `documents/[id]` 후속 → `embed-document.ts:62`, gmail 수동·cron → `gmail-sync.ts:121` |
| 15 | §3.4 provider 예산(사용자 300 / 내부 1000) | ✅ | `rate-limit.ts:39`. 리뷰 M1에 따라 bucket을 `ai:provider`와 `ai:provider:internal`로 나눴다. 설계 §2.5에는 이 bucket 이름이 없다(항목 29) |
| 16 | §3.4 files/process 내부 모드는 `uploaded_by`를 actor로 사용 | ✅ | `files/process/route.ts:81-87` |
| 17 | §7-1 재처리는 요청자의 `ai:reprocess`를 차감하고, 내부 호출은 provider 예산만 사용 | ✅ | `files/[id]/reprocess:36`, `bulk-reprocess:80`, `process:56,87` |
| 18 | §7-2 업로드 처리 중 한도 초과 시 `status='error'`로 표시(조용히 성공 처리 금지) | ✅ | `process/route.ts:153-157`. 기존 청크가 있으면 `indexed`를 유지한다 |
| 19 | §3.4 명시 상한: transcribe 25MB·30분 / clusters 20개 / bulk 50파일 / reembed 100문서 | ✅ | `audio-duration.ts:226,235`, `clusters/route.ts:78`, `bulk-reprocess:33,79`, `embed-all:30` |
| 20 | §3.3 `includeInactive=1`만 허용(그 밖은 400), 활성 관리자만(403), 기본은 활성만, 실패는 503 | ✅ | `list-users.ts:7-30` |
| 21 | §1.3 목표 줄 수: documents ≤380, users ≤380, approvals ≤170, api-error ≤80, files/process ≤180, settings-shell ≤320 | ✅ | 334 / 370 / 116 / 63 / 165 / 320 |
| 22 | §1.2 신규 파일 11개와 테스트 | ✅ | 모두 있음. 테스트 5종 포함 |
| 23 | §1.2·B5 runbook 위치 `docs/operations/security-hardening-1130.md` | ❌ | 실제 위치는 `supabase/operations/security-hardening-1130.md`이다. runbook 자체에 "수정 허용 경로 제약" 때문이라고 적혀 있다(:130). 설계서를 고칠지 파일을 옮길지 정해야 한다 |
| 24 | F1 문서·파일 삭제 오류 안내(서버 문구 우선, 409 재시도 안내, 일괄 삭제 실패 집계) | ✅ | `document-delete-error.ts:17-42`. 새로 생긴 `linked_resource`도 서버 문구를 그대로 보여준다 |
| 25 | F2 settings에서 관리자일 때만 `?includeInactive=1` | ✅ | 프론트 리뷰 확인 결과. 로딩 표시 누락(F-L4)은 남아 있다 |
| 26 | F3 429 문구 노출(SSE·업로드·자막·로컬 동기화) | ✅ | `useLiveCaptions.ts`, `useLocalFileSync.ts:196-241`, `local-sync-section.tsx:60-71` |
| 27 | §3.4 "첫 유료 호출 직전에 차감"을 모든 경로에 적용 | 🟡 부분 | gmail 동기화가 새 메일 유무와 상관없이 즉시 차감한다(`gmail-sync.ts:122`). B-L3 참조 |
| 28 | G 게이트(파일 길이·CSRF strict·테스트·tsc) | ✅ | 이번에 직접 실행했고 모두 통과 |
| 29 | 설계서가 구현 계약의 단일 출처로 유지되는가 | 🟡 부분 | 교차수정에서 생긴 계약 변경 6건이 설계서에 없다(§2 G-1) |

> 부분 4건(#4·#5·#27·#29)은 0.5점, 불일치 1건(#23)은 0점이다. 운영 검증은 점수에 넣지 않고 §0에서 따로 0%로 표시했다.

---

## 2. Gap 목록 (설계 대비 누락·불일치)

| ID | 심각도 | 내용 | 위치 | 조치 |
| --- | --- | --- | --- | --- |
| G-1 | **MED** | **설계서 미동기화.** 교차수정으로 다음 계약이 생기거나 바뀌었는데 설계서(15:08판)에는 없다. ① `073_atomic_chunk_replacement.sql`(`replace_file_chunks`, `replace_local_file_chunks`) ② `submit_document_approval(uuid,uuid,jsonb,text)` 도입과 보상 RPC 제거 ③ bucket `ai:provider:internal` ④ 삭제 오류 code `linked_resource`(일반 FK 23503)와 `unavailable` ⑤ `contract-risk/[id]/apply`의 `ai:ocr` scope ⑥ 전역 입력·출력·timeout 상한을 제거한 정책 | 설계 §1.2, §2.1, §2.2, §2.5, §3.2, §3.4 | runbook "백엔드 리뷰 수정 계약" 표(:167-179)의 내용을 설계서로 옮긴다 |
| G-2 | MED | **상신 RPC 승인 절차.** 설계 §2.2는 "시험 결과를 보고하고 대장 승인 후 확정"하라고 했다. 구현은 RPC를 이미 넣었고, 동시 상신 시험(runbook 미실행 4번)은 하지 않았다 | `070:107-153` | 대장 승인 여부를 확정하고, 스테이징에서 두 세션 동시 상신 시험을 한다 |
| G-3 | LOW | runbook 위치가 설계와 다르다 | `supabase/operations/` | 설계서를 실제 위치로 고치는 쪽을 권한다(runbook에 경로 제약 사유가 이미 적혀 있다) |
| G-4 | LOW | 상신 RPC의 "결재 중" 거부(23001)가 공용 `databaseError`로 넘어가 "연결된 자료가 있어 변경할 수 없습니다."로 안내된다. 동시 이중 상신에서 진 요청이 실제 사유("이미 결재가 진행 중")와 다른 문구를 받는다. 상태 409는 맞다 | `submit-guard.ts:15-18`, `070:124-130` | RPC에 DETAIL 키를 붙이고 삭제 매퍼와 같은 방식으로 매핑한다 |
| G-5 | LOW | 설계 §3.4 bucket 표에 `contract-risk/[id]/apply`(ai:ocr)가 없다. 현재 apply는 DOCX/HWPX만 허용하고 OCR을 실제로 부르지 않으므로(`apply/route.ts:73,176-177`) 차감도 일어나지 않는다 | 설계 §3.4 | 표에 "예비 scope"로 추가한다 |

---

## 3. 플랫폼 절대규칙 점검

| 원칙 | 판정 | 근거·잔여 사항 |
| --- | --- | --- |
| 1. 500줄 제한 | ✅ | `check-file-length.mjs` 통과. 변경 파일 중 가장 큰 것은 `users/route.ts` 370줄, `search/route.ts` 348줄이다. 450줄 초과 경고 3개(`template-schema.ts` 456, `messages/page.tsx` 453, `messages-layout.tsx` 451)는 이번 범위 밖이지만 다음에 수정하기 전에 분리가 필요하다 |
| 2. 단일 책임 | 🟡 | 신규 lib 분리(delete-chain·submit-guard·rate-limit·list-users)는 설계대로 됐다. 남은 것: `documents/embed-all/route.ts`의 조회·필터·upsert 로직과 `files/process/route.ts`의 추출·청킹·상태 전환 로직이 route 안에 있다(둘 다 기존 구조이고 이번에 키우지는 않았다). `settings-page-shell.tsx`에는 상태·API·UI가 섞여 있다(기존 구조, 프론트 리뷰도 회귀로 보지 않음) |
| 3. 서버 검증·보안 | ✅ | 변이 핸들러 133개 모두 CSRF 판정 통과(미보호 0). 새 API route는 없다(dead endpoint 증가 없음). actor·admin은 서버가 결정하고 DB 함수가 다시 검사한다. SECURITY DEFINER 함수 5개 모두 `search_path` 고정, service_role 전용 GRANT. `replace_local_file_chunks`는 invoker 권한이라 RLS를 거친다. 내부 헤더 `X-AI-Reprocess`·`X-AI-Actor`는 내부 비밀값 검증 뒤에만 신뢰한다. 코드에 기재된 비밀값은 발견하지 못했다. **범위 밖 경고**: `GET /api/users`가 모든 로그인 사용자에게 `resident_no`·`phone`·`address`를 돌려준다(`list-users.ts:24`, 설계 §6에서 범위 밖으로 정함) |
| 4. 성능 | ✅ | 삭제는 여러 번 왕복하던 것이 RPC 1회로 줄었다. 한도 검사는 요청당 RPC 2회와 provider 호출당 1회다. 청크 교체는 임베딩을 모두 만든 뒤 RPC 1회로 처리한다. 목록 상한: bulk 50, reembed 100/페이지. 유의할 점: `bulk-reprocess`가 `after()`에서 내부 fetch 50건을 동시에 보낸다(`:87-100`). 함수 동시 실행 수와 provider 속도 제한은 ⚠️ 운영에서 확인해야 한다 |
| 5. 폴더 구조 | 🟡 | 신규 lib 배치는 설계대로다. `components/documents/document-delete-error.ts`는 UI가 아닌 공용 응답 유틸인데 components에 있고, `components/files`가 이를 참조한다(F-L6 미해소). runbook은 `docs/operations` 대신 `supabase/operations`에 있다(G-3) |

---

## 4. 교차검수 지적 해소 여부

### 4.1 백엔드 (`security-hardening-1130.review-backend.md`)

| ID | 지적 | 판정 | 현재 코드 근거 |
| --- | --- | --- | --- |
| H1 | 60초 강제 timeout·출력 12k 상한이 긴 생성을 끊음 | ✅ 해소 | `provider-input.ts`가 삭제됐다. `AbortSignal.timeout(60` 0건. `budgetedFetch`는 호출부의 `init`(timeout·signal)을 그대로 넘긴다(`ai-budget-context.ts:68`) |
| H2 | 색인 상한 초과 시 거부, 재처리에서 기존 청크 손실 | ✅ 해소 | 상한 상수 0건. 임베딩을 모두 만들고 검증한 뒤(`embeddings.ts:48-66`) 073 RPC로 DELETE+INSERT를 원자적으로 교체한다(`073:4-18`). 재처리 route의 선삭제 코드가 빠졌다(`reprocess:38` 주석). ⚠️ 073은 스테이징 시험 전이다 |
| H3 | 설계에 없는 하드 상한 묶음 | ✅ 해소 | `AI_INPUT_CHARS`·`AI_OUTPUT_TOKENS`·`AI_INGEST`·`AI_PROVIDER_CALLS`·`AI_SOURCE_FILES` 0건. 설계의 명시 상한 4종만 남았다. 단 정책 변경이 설계서에 없다(G-1⑥) |
| M1 | provider 한 행에 한도 두 개 | ✅ 해소 | `ai:provider` / `ai:provider:internal`로 분리(`rate-limit.ts:39`) |
| M2 | 상신 순서 변경과 보상 RPC가 설계와 다름 | 🟡 코드 해소 / 문서 미해소 | 보상 RPC를 제거하고 단일 트랜잭션 RPC로 바꿨다. 설계서 갱신과 승인 기록은 없다(G-1②, G-2) |
| M3 | 애매한 단계 INSERT 실패 시 문서가 잠긴 채 남음 | ✅ 해소 | 단일 트랜잭션이라 중간 상태가 커밋되지 않는다. 이전 구현이 남긴 건의 탐지·복구 SQL을 runbook에 추가했다(:208-243) |
| M4 | reembed를 페이지마다 차감 | ✅ 해소 | cursor가 있는 요청은 `providerOnly`(`embed-all:28`). 새 사항 N3 참조 |
| M5 | scope 없는 OCR 경로가 503 | ✅ 해소 | apply를 `ai:ocr` scope로 감쌌다(`apply/route.ts:22`). 현재 OCR을 부르지 않아 리뷰의 재현 경로가 없다는 반론도 코드로 확인했다(`:73,176-177`) |
| M6 | unknown-size WebM Cluster의 재생 시간 과소 계산 | ✅ 코드 해소 / ⚠️ 실기기 | 다음 Segment 수준 형제를 만나면 Cluster를 끊는다(`audio-duration.ts:130-145`). 합성 파일로만 시험했고 실제 Chrome·Safari 녹음은 미검증 |
| M7 | 휴가 이력 FK 때문에 영구 409 | ✅ 해소 | `leave_approval_history` 검사 추가(`070:94-97`). 그 밖의 23503은 `linked_resource`로 구분하고 재시도 안내를 붙이지 않는다(`delete-chain.ts:18`) |
| L1 | scope 밖 `assertAiBudgetAvailable()` 호출 | ❌ 미해소 | `documents/route.ts:136`(GET catch), `:326`·`:331`(DELETE 후처리)에 그대로 있다. 지금은 잠재 결함이다 |
| L2 | 역할 조회 실패를 403으로 보고 | ❌ 미해소 | `documents/route.ts:319-320`. `getUserRoleInfo`가 오류를 버리고 null만 돌려준다(`permissions.ts:352-363`) |
| L3 | gmail 동기화가 새 메일 유무와 상관없이 즉시 차감 | ❌ 미해소 | `gmail-sync.ts:121-122`. cron이 매시 돌면 연결된 사용자마다 `ai:all`·`ai:gmail-sync`가 시간당 1회씩 빠진다 |
| L4 | bulk `indexed-no-chunks` anti-join 동작 | ⚠️ 운영 확인 필요 | 코드는 그대로다(`bulk-reprocess:40-42`). 운영 PostgREST로 호출해 봐야 판정할 수 있다 |
| L5 | 허용 오디오 형식 축소 | ✅ 문서화 | runbook "오디오 길이 검증 지원 범위"(:155-157)에 지원 범위와 422 거부를 적었다. 회의 녹화 mp4 실파일은 ⚠️ 미검증 |
| L6 | runbook 위치 | ❌ 미해소 | G-3과 같다 |
| L7 | 실행되지 않는 23505 분기 | ✅ 의미 변경 | 단일 RPC로 바뀌면서 23505는 충돌 409 묶음에 들어갔다(`submit-guard.ts:15`). 문제 될 것 없음 |
| L8 | `purge_rate_limits` 호출 경로 없음 | 🟡 문서화 | runbook에 수동 정기 실행을 적었다(:139). 자동 cron은 없다 |

**집계**: 해소 13(H1·H2·H3·M1·M3·M4·M5·M6·M7·L5·L7, 그리고 코드는 해소됐고 문서만 남은 M2·L8) / 미해소 4(L1·L2·L3·L6. L6은 G-3과 같은 건) / 운영 확인 필요 1(L4)

### 4.2 프론트엔드 (`security-hardening-1130.review-frontend.md`)

| # | 지적 | 판정 | 현재 코드 근거 |
| --- | --- | --- | --- |
| 1 (MED) | 선택 재처리가 50개 상한을 반영하지 않음 | ✅ 해소 | `AI_BULK_FILES` 단위로 나눠 순차 요청하고, 하나라도 거절되면 중단한다(`use-file-reprocess.ts:94-128`). 가져오는 `rate-limit-config.ts`는 import 없는 상수 파일이라 클라이언트 번들에 넣어도 안전하다 |
| 2 (MED) | 413/422 입력 상한 오류가 동기화 성공으로 보임 | ✅ 해소 | 파일별 실패를 집계하고(`useLocalFileSync.ts:196-241`), 400·413·422는 같은 해시면 다시 올리지 않는다(`:43-44,245-248`). 화면에 실패 건수와 사유를 보여준다(`local-sync-section.tsx:60-71`). 서버 상한이 없어지면서(H2) 413은 이제 드물다 |
| 3 (MED) | 늦게 온 번역 응답이 현재 오류 상태를 덮어씀 | ✅ 해소 | 세대 번호, 요청 순서, AbortController를 추가했다(`useLiveCaptions.ts:25-80`) |
| 4 (LOW) | 사용자 목록 로딩·실패 상태 누락 | ❌ 미해소 | `settings-page-shell.tsx:106,110`에 `usersLoading`·`usersError`가 없다 |
| 5 (LOW) | 번역 실패 안내의 live region·대비 | ❌ 미해소 | `CaptionOverlay.tsx:30`에 `role`·`aria-live`가 없고, 흰 글자에 `bg-amber-500/90` 그대로 |
| 6 (LOW) | 공용 유틸이 components 폴더에 있음 | ❌ 미해소 | `src/components/documents/document-delete-error.ts` 그대로 |

---

## 5. 이번 분석에서 새로 찾은 사항 (리뷰에 없던 것)

| ID | 심각도 | 내용 | 근거 | 권장 조치 |
| --- | --- | --- | --- | --- |
| **N1** | **HIGH (배포)** | **마이그레이션 → 앱 배포 순서가 runbook에 명시돼 있지 않다.** 앱 코드는 새 RPC 5개(`consume_rate_limit`, `delete_document_chain`, `submit_document_approval`, `replace_file_chunks`, `replace_local_file_chunks`)에 의존한다. 070~073 적용 전에 앱이 먼저 배포되면 다음이 일어난다. ① 모든 AI 기능이 fail-closed로 503 ② 문서 삭제 503 ③ 결재 상신 503 ④ **모든 신규 업로드와 로컬 동기화의 색인이 실패해 `status='error'`가 된다**. 반대로 DB만 먼저 적용하면 기존 앱은 영향이 거의 없다(새 함수·정책 추가 위주). 단 071의 RESTRICTIVE 정책은 기존 앱에도 즉시 적용된다 | runbook :131은 마이그레이션 간 순서(070→073)만 적었다. `rate-limit.ts:17-19`, `process/route.ts:153-157` | runbook 첫머리에 "① 스테이징 적용·검증 → ② 운영 070~073 적용·사후 SQL 확인 → ③ 앱 배포 → ④ 운영 실화면 확인" 순서와 중단 조건을 적는다. 가능하면 배포 스크립트 직전에 RPC 존재 확인 SQL을 게이트로 둔다 |
| N2 | MED (검증 공백) | **DB 계층 통합 시험이 하나도 실행되지 않았다.** 로컬 PostgreSQL이 샌드박스 제한(shmget EPERM)으로 뜨지 않았다(runbook :143). 070~073의 잠금·원자성·RLS·동시 소비 정확성은 SQL 정적 검토와 단위 테스트(모킹)로만 확인됐다. 256개 테스트 통과는 이 영역을 보증하지 않는다 | runbook "미실행 DB 검증" 1~9 | 스테이징에서 9개 항목을 모두 실행한 뒤에만 운영에 적용한다 |
| N3 | LOW | `embed-all`에서 클라이언트가 보낸 `cursor`만 있으면 `providerOnly`가 된다. 관리자가 임의의 UUID(예: 전부 0인 UUID)를 cursor로 보내면 처음부터 끝까지 `ai:reembed` 차감 없이 반복할 수 있다. 관리자 전용이고 `ai:provider` 300/h가 여전히 상한이라 피해는 제한적이다 | `embed-all/route.ts:23,28` | 작업 시작 시 서명된 작업 토큰을 발급하거나, 그대로 두고 설계서에 "관리자 신뢰" 전제를 적는다 |
| N4 | LOW | 상신 RPC의 거부 사유가 SQLSTATE만으로 전달돼 문구가 뭉뚱그려진다 | §2 G-4와 같음 | G-4 조치 |

---

## 6. 종합 의견

1. **구현 품질**: 설계의 핵심 불변식(최종 판정은 DB, fail-closed, 원자 소비, 이중 판정 제거)은 지켜졌다. 교차수정은 증상을 우회하지 않고 근본을 고쳤다. 대표적으로 H2는 선삭제를 원자 교체 RPC로 바꿨고, M2·M3는 보상 로직 대신 단일 트랜잭션으로 해결했다. 리뷰의 MED 이상 지적 중 남은 것이 없다.
2. **문서 부채**: 설계서가 구현보다 한 세대 뒤처져 있다(G-1). 다음 작업자나 운영자가 설계서를 기준으로 판단하면 073과 상신 RPC를 놓친다. 운영 적용 전에 동기화해야 한다.
3. **완료가 아닌 이유**: 이 묶음은 DB·RLS·마이그레이션·키(service_role)·외부 provider처럼 **로컬과 운영이 갈리는 요소가 전부 들어 있다**. 운영 검증 0%, DB 통합 시험 0건이므로 절대규칙 0-1에 따라 "완료"로 보지 않는다. 지금 상태는 **"코드 리뷰 통과, 스테이징 검증 대기"**다.

---

## 7. 남은 수정 우선순위

| 순위 | 항목 | 이유 | 담당 |
| --- | --- | --- | --- |
| 1 | **N1** runbook에 마이그레이션 → 앱 배포 순서와 중단 조건 명시 | 순서를 틀리면 업로드 색인·AI·삭제·상신이 한꺼번에 멈춘다. 가장 비용이 크고 고치기는 가장 쉽다 | BE |
| 2 | **G-1·G-2** 설계서 동기화(073, 상신 RPC, provider:internal, linked_resource, 상한 정책)와 상신 RPC 대장 승인 | 운영 적용 판단의 기준 문서. 승인 조건이 걸린 항목이 있다 | 크로미 → 대장 승인 |
| 3 | **N2** 스테이징에서 runbook 미실행 DB 검증 1~9 실행, L4(anti-join)·supabase-js `details` 전달 여부·M6 실기기 WebM 확인 | 로컬 통과 ≠ 운영 동작. 070~073 운영 적용의 전제 조건 | BE + 대장(SQL Editor) |
| 4 | B-L1·B-L2 (documents DELETE의 scope 밖 `assertAiBudgetAvailable` 제거, 역할 조회 오류 503 구분) | 설계 §3.1 불변식("후처리가 실패해도 200")의 잠재 위반 | BE |
| 5 | B-L3 (gmail 동기화를 lazy 차감으로) | cron이 사용자 한도를 소모한다 | BE |
| 6 | F-L4·F-L5·F-L6, G-3·G-4·G-5, N3 | UX·접근성·폴더·문구 정리 | FE / BE |
| 7 | 운영 적용 후 실화면 확인: 비활성 계정 차단, 429 문구와 Retry-After, 문서 삭제·상신 오류 안내, 업로드 색인 | 완료 선언 조건(절대규칙 0-1) | 대장 + 크로미 |
| 범위 밖 | `GET /api/users`의 주민번호·연락처·주소 노출 | 개인정보 노출. 다음 과제 1순위로 권한다 | — |

---

## 8. 검증 기록 (이번 분석에서 직접 실행)

- `node scripts/check-file-length.mjs` ✅ 500줄 초과 0개
- `node scripts/check-csrf-guard.mjs --strict` ✅ 133개 중 보호 129·예외 4·미보호 0
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` ✅ 오류 0
- `node --import tsx --test "src/**/*.test.ts" "scripts/**/*.test.mjs"` ✅ 256/256 통과(`npm test`의 tsx CLI는 샌드박스 IPC 제한으로 Node loader 방식으로 실행)
- bucket 표 36개 경로 대조, SDK 생성자 19곳·AI SDK 호출부 8개 파일의 `maxRetries: 0` 전수 grep, 제거된 상한 상수 잔존 0건 grep
- 운영 DB, 스테이징, 로그인 브라우저, 실제 provider 호출: **실행하지 않음**(마이그레이션 미적용·배포 전 상태)
