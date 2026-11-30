# CLIO 백엔드 교차검수 — security-hardening-1130 (Codex 구현분)

> **검수자**: 크로미(Claude) / **작성일**: 2026-11-30 / **브랜치**: `feat/1130-backlog` (미커밋 변경분)
> **기준**: 설계서 `docs/02-design/features/security-hardening-1130.design.md`, 플랫폼 5대 원칙
> **범위**: `src/app/api/**`, `src/lib/**`, `supabase/migrations/070~072`, `supabase/operations/` — 코드는 수정하지 않았다
> **표기**: ✅ = 코드·실행으로 직접 확인 / ⚠️ = 운영 DB나 실측이 필요해 아직 확인 못 함(가능성으로 적음)

---

## 0. 요약

| 심각도 | 건수 | 핵심 |
| --- | --- | --- |
| HIGH | 3 | 공용 provider fetch의 60초 강제 timeout과 출력 12k 상한이 긴 문서 생성을 끊음 / 색인 상한(200k자·100청크)이 큰 파일을 색인 불가로 만들고, 재처리 시 기존 청크까지 잃음 / 설계에 없는 하드 상한을 문서화·승인 없이 넣음 |
| MED | 7 | provider 예산 한 행에 한도 두 개 / 상신 순서 변경과 보상 RPC 추가(승인 조건 미충족) / reembed 한도가 페이지 단위 / scope 없는 OCR 경로가 503 / 애매한 단계 INSERT 실패 시 문서가 잠긴 채 남음 / WebM 재생 시간 과소 계산 가능성 / 휴가 이력 FK 때문에 영구 409 |
| LOW | 8 | 의미 없는 `assertAiBudgetAvailable()` 호출, runbook 위치, 조회 실패를 403으로 보고, 오디오 형식 축소 등 |

**잘 된 점(✅ 확인)**
- 070~072 preflight의 `body_hash` 5개가 실제 함수 본문 md5와 모두 같다. 같은 파일을 다시 실행해도 스스로 막히지 않는다.
- `delete_document_chain`은 잠금 순서·재검사·ACL(service_role 전용)이 설계 §2.1과 맞는다. `parent_id`·`origin_document_id` FK가 `ON DELETE SET NULL`이라(008·025) 체인 밖 참조 문서 때문에 삭제가 깨지지 않는다.
- 이 변경분에서 provider를 직접 호출하는 파일 20개가 모두 `budgetedFetch` 또는 `budgeted-models`를 쓴다(grep 전수 확인). scope가 없으면 `chargeAiFeature`가 503을 던지므로 fail-closed다.
- `laws/seed`에서 `SUPABASE_SERVICE_ROLE_KEY`가 비어 있을 때 `Bearer undefined`로 통과되던 구멍이 막혔다(`!serviceKey`).
- 내부 헤더 `X-AI-Reprocess`·`X-AI-Actor`는 내부 비밀값 검증을 통과한 요청에서만 신뢰한다(`files/process/route.ts:81-82`).
- 신규 단위 시험 26개 통과, `tsc --noEmit` 통과. `documents/route.ts` 335줄, `users/route.ts` 370줄로 설계 목표를 맞췄다.

---

## 1. HIGH

### H1. [HIGH] 공용 provider fetch의 60초 timeout과 출력 상한 12k가 긴 문서 생성을 끊는다
- **위치**: `src/lib/http/ai-budget-context.ts:70`, `src/lib/http/provider-input.ts:18-22`, `src/lib/http/rate-limit-config.ts:32`
- **문제**:
  1. `budgetedFetch`가 모든 provider 호출에 `AbortSignal.timeout(60_000)`을 건다. 이 signal은 응답 본문을 읽는 동안에도 유지된다. `/api/generate`는 `maxDuration = 300`이고 `gpt-4o`에 `maxOutputTokens` 12000~16000을 요청한다(`src/lib/ai/generate-document.ts:139`). 이 출력량이면 60초를 넘을 수 있고, 넘으면 abort된다. AbortError에는 `status`가 없어 재시도도 하지 않는다. 사용자는 "문서 생성 실패"를 받고 이미 차감된 한도는 돌려받지 못한다. ⚠️ 실제 소요 시간은 실측이 필요하다. 전에는 이 timeout이 없었다.
  2. `boundedProviderInit`가 모든 요청의 출력 토큰을 `AI_OUTPUT_TOKENS = 12000`으로 조용히 줄인다. 제안서 템플릿의 16000(`generate-document.ts:139`)이 12000으로 바뀌어 **긴 제안서가 잘린다**. 오류가 나지 않아 아무도 알아채지 못한다.
  3. 같은 timeout이 Whisper 전사(최대 25MB·30분 음성)와 `contract-risk` 분석(`max_tokens: 8000`)에도 걸린다.
- **수정 제안**: timeout과 출력 상한을 전역 상수 하나로 두지 말고 호출 단위로 정한다. 예를 들어 scope에 `timeoutMs`를 두거나 route의 `maxDuration`에서 여유를 뺀 값을 쓴다. 출력 상한은 "호출부가 요청한 값보다 크게 늘리지 않는다"로만 두고, 비용 방어는 기존 bucket 한도에 맡긴다. 깎지 않을 수 없다면 깎였을 때 경고 로그를 남기고 설계서에 경로별 상한표를 추가한다.

### H2. [HIGH] 색인 상한(20MB·200k자·100청크)을 넘는 파일은 색인할 수 없고, 재처리 때 기존 청크까지 잃는다
- **위치**: `src/app/api/files/process/route.ts:104,114`, `src/lib/ai/embeddings.ts:53-54`, `src/app/api/local-files/process/route.ts:50,63,71`, `src/app/api/files/[id]/reprocess/route.ts:39`, `src/app/api/files/bulk-reprocess/route.ts:81`
- **문제**:
  - `chunkText` 기본값은 청크당 500토큰(약 1,500자)이고 overlap이 있다(`src/lib/ai/chunk-text.ts`). 그래서 100청크 상한은 실제로 **약 13~15만 자**에서 걸린다. 50~100쪽짜리 계약서나 보고서도 여기에 해당할 수 있다. 전에는 전부 색인되던 파일이 이제는 `413`으로 끝나고 `status='error'`가 된다.
  - 재처리 경로는 `file_chunks`를 **먼저 지운 뒤** files/process를 부른다. 이미 `indexed` 상태로 검색되던 큰 파일을 재처리(또는 bulk `all-errors`·`indexed-no-chunks`)하면 413으로 실패하고, 청크는 이미 지워졌으니 **검색에서 사라진다**. 되돌릴 방법도 없다.
  - 일부만 색인하는 방식(앞부분 N청크 저장)이 아니라 전부 거부하기 때문에, 큰 파일은 영원히 검색되지 않는다.
- **수정 제안**: (1) 하드 거부 대신 상한까지만 색인하고 잘렸다는 표시를 남긴다(`files.status='indexed'`에 사유를 기록). 또는 청크 상한을 파일 크기 상한과 맞춘다. (2) 재처리는 "새 청크 생성 성공 → 기존 청크 교체" 순서로 바꾼다. `generateAndStoreChunks`가 이미 내부에서 기존 청크를 지우므로, route에서 미리 지우는 코드는 빼도 된다. (3) 운영 데이터에서 텍스트 15만 자가 넘는 기존 파일 수를 먼저 확인한다. ⚠️ 아직 확인하지 못했다.

### H3. [HIGH] 설계에 없는 하드 상한 묶음이 승인 없이 들어갔다(설계 불일치)
- **위치**: `src/lib/http/rate-limit-config.ts:31-42`, `src/lib/http/rate-limit.ts:39`
- **문제**: 설계서 §3.4에 정해진 상한은 transcribe 25MB·30분, clusters 이름 20개, bulk 50파일, reembed 100문서/페이지뿐이다. 그런데 구현에는 아래 상한이 더 들어갔다.
  - `AI_INPUT_CHARS` 200k → 413
  - `AI_OUTPUT_TOKENS` 12k → 조용히 깎음
  - `AI_INGEST_*` → 413
  - `AI_PROVIDER_CALLS_PER_REQUEST` 20 → 422
  - `AI_SOURCE_FILES` 10 → 400
  - 60초 timeout

  이 가운데 H1·H2는 실제 기능 회귀로 이어진다. 요청당 20회 상한도 위험하다. 섹션 병렬 생성(`generate-sectioned.ts`)처럼 섹션 수가 템플릿마다 다른 경로에서 섹션이 많은 사업계획서가 `422`로 실패할 수 있다. ⚠️ 운영 템플릿의 최대 섹션 수는 확인하지 못했다.
- **수정 제안**: 상한마다 "근거·영향 경로·초과 시 동작(거부/절단)"을 설계서 §3.4에 표로 추가하고 대장 승인을 받는다. 요청당 호출 상한은 경로별로 두고(섹션 생성은 섹션 수 + 여유), 운영 템플릿의 섹션 수로 검증한다.

---

## 2. MED

### M1. [MED] `ai:provider` 한 행에 서로 다른 한도 두 개(300 / 1000)가 적용된다
- **위치**: `src/lib/http/rate-limit.ts:41`, `supabase/migrations/072_ai_rate_limits.sql:89-93`
- **문제**: 사용자 직접 호출과 내부 호출이 같은 `(user_id, 'ai:provider')` 행을 쓰는데, 한도만 300과 1000으로 다르다. 업로드 처리(internal, actor=업로더)나 재처리(internal, actor=요청자)로 `used`가 300을 넘으면, 그 사용자의 **직접 AI 요청은 그 시간 동안 전부 429**가 된다. 반대로 내부 호출은 사용자 몫을 넘어 1000까지 쓸 수 있다. 어느 쪽 의미로 봐도 한도가 일관되지 않다.
- **수정 제안**: bucket 이름을 나눈다(`ai:provider`와 `ai:provider:internal`). 또는 한도를 하나로 통일한다. 설계서 §2.5 상수 설명에 어떤 의미인지 적는다.

### M2. [MED] 상신 순서 변경과 `compensate_document_submission` RPC 추가가 설계 §2.2·§3.2와 다르다
- **위치**: `src/app/api/approvals/route.ts:108,122-123`, `src/lib/approval/submit-guard.ts:12-32`, `supabase/migrations/070_delete_document_chain.sql:104-128`
- **문제**: 설계는 "결재 INSERT → 단계 INSERT → 조건부 UPDATE, 실패하면 보상"이고, 추가 RPC는 **시험 결과를 보고하고 대장 승인을 받은 뒤** 넣는 조건부 항목이었다. 구현은 문서 UPDATE를 단계 INSERT보다 앞으로 옮겼고, 설계에 없던 `compensate_document_submission` RPC를 070에 넣었다. 순서를 바꾼 이유(주석: 반쯤 상신된 건을 승인한 뒤 보상으로 증거가 사라지는 것 방지)는 타당하다. 하지만 마이그레이션 계약이 바뀌었는데 설계서와 runbook의 070 설명에는 이 함수가 없다. ⚠️ runbook에서 확인했다.
- **수정 제안**: 설계서 §2.2·§3.2를 실제 순서와 RPC 계약으로 고친다. 동시 삭제·중복 상신 시험 결과를 첨부하고 대장 승인을 받는다. runbook의 070 전·후·롤백 SQL에 이 함수의 ACL 점검을 추가한다.

### M3. [MED] 단계 INSERT 결과가 애매하게 실패하면 문서가 `in_approval`로 잠긴 채 남는데, 복구 수단이 없다
- **위치**: `src/app/api/approvals/route.ts:122`
- **문제**: 네트워크 오류처럼 결과를 알 수 없는 실패이면 503 "reconciliation required"를 반환하고 끝난다. 이때 문서는 이미 `in_approval`이고(`:108`), 단계 없는 `pending` 요청이 남는다. 비관리자는 삭제(workflow_locked)도 재상신도 못 한다. 이런 건을 찾아내거나 정리하는 쿼리·도구가 runbook에 없다.
- **수정 제안**: runbook에 "단계 0개인 pending 요청" 탐지 SQL과 관리자 정리 절차를 추가한다. 또는 설계 §2.2의 단일 트랜잭션 상신 RPC로 이 경우 자체를 없앤다. 근본적으로는 후자를 권한다.

### M4. [MED] `ai:reembed 2/h`를 페이지마다 차감해서, 전체 재임베딩이 시간당 200문서로 묶인다
- **위치**: `src/app/api/documents/embed-all/route.ts:27`
- **문제**: 한 요청이 100문서(1페이지)만 처리하고 cursor로 이어 가는 구조인데, 요청마다 `ai:reembed`를 차감한다. 문서가 1,000개면 10페이지이므로 **5시간**이 걸린다. 3번째 페이지부터는 429가 난다. 설계 표의 숫자는 그대로 따랐지만, 운영자가 쓰기에 맞지 않는다.
- **수정 제안**: bucket을 "작업 시작"(cursor 없는 첫 요청)에서만 차감하고 이어지는 페이지는 provider 예산만 쓰게 한다(`providerOnly`). 또는 reembed 한도를 페이지 수 기준으로 다시 정해 설계서에 반영한다.

### M5. [MED] scope 없이 OCR을 부르는 경로(`contract-risk/[id]/apply`)가 스캔 PDF에서 503으로 실패한다
- **위치**: `src/lib/contract-suggest/clause-extractor.ts:19-26` → `src/lib/ai/extract-text.ts:112-157`
- **문제**: `extractText`의 스캔 PDF OCR이 `budgetedFetch`로 바뀌었다. `contract-risk/[id]/apply` route는 `runAiBudget` scope를 만들지 않는다. 그래서 OCR에서 `chargeAiFeature`가 503 ApiError를 던지고, `extractPdfOcr`의 catch에 있는 `assertAiBudgetAvailable(err)`가 다시 던진다. 결과적으로 **스캔본 계약서에 조항을 적용하는 기능이 실패**한다. 전에는 동작하던 기능이다. 이 경로는 설계 §3.4의 bucket 표에도 없다.
- **수정 제안**: apply route를 `runAiBudget({bucket:'ai:contract'})`(또는 `ai:ocr`)로 감싸고 설계 표에 추가한다. 같은 원인이 다른 곳에도 있는지 보려면, "budgeted lib를 import하지만 scope가 없는 route"를 찾는 정적 검사(예: `check-ai-scope.mjs`)를 CI 게이트로 두는 것을 권한다. 이번에 수동 grep으로 찾은 것은 이 1곳이다.

### M6. [MED] MediaRecorder WebM에서 재생 시간을 실제보다 짧게 계산할 수 있다(30분 상한 우회)
- **위치**: `src/lib/ai/audio-duration.ts:131`, `:161-179`
- **문제**: 크기가 unknown인 EBML 요소는 `stop = end`로 처리한다. Cluster가 unknown-size로 기록되면 첫 Cluster가 Segment 끝까지 전부를 삼킨다. 그러면 다음 Cluster들은 첫 Cluster의 자식으로 파싱되고, 블록으로 세지지 않는다. MediaRecorder WebM에는 Duration 요소가 없는 경우가 많아, 결과가 첫 Cluster 길이(몇 초) 정도로 나올 수 있다. 25MB 상한은 그대로 남지만, Opus 32kbps 기준 25MB는 약 100분이라 **30분 상한을 넘는 음성이 통과할 가능성**이 있다. ⚠️ Chrome이 실제로 Cluster를 unknown-size로 기록하는지는 실제 녹음 파일로 확인해야 한다. 시험 코드 `webm()`은 known-size만 만든다.
- **수정 제안**: Cluster 안에서 Cluster ID(0x1f43b675)를 만나면 그 지점에서 요소를 끊는다. 실제 브라우저 녹음 파일(Chrome·Safari)로 시험을 추가한다.

### M7. [MED] 휴가 재상신 이력(`leave_approval_history`)에 걸린 문서를 삭제하면 "잠시 후 다시"라는 영구 409가 난다
- **위치**: `supabase/migrations/070_delete_document_chain.sql:94-99`, `src/lib/documents/delete-chain.ts:18-19`
- **문제**: 휴가 사전 검사는 `leave_requests.document_id`만 본다. 하지만 `leave_approval_history.request_id → approval_requests ON DELETE RESTRICT`(047:81)가 있다. 그래서 재상신 전 문서(이전 결재 요청이 이력에 남은 문서)를 관리자가 삭제하면 approval_requests CASCADE가 막혀 23503이 난다. 이 23503은 `conflict`로 매핑되어 "다른 작업과 충돌했습니다. 잠시 후 다시"라고 안내되는데, 다시 시도해도 계속 실패한다.
- **수정 제안**: 070의 휴가 검사에 `exists(select 1 from leave_approval_history h join approval_requests r on r.id=h.request_id where r.document_id = any(chain))`를 추가해 `leave_linked`로 돌려준다. 23503은 일시적 충돌과 구분해 별도 code로 매핑한다.

---

## 3. LOW

| # | 위치 | 문제 | 수정 제안 |
| --- | --- | --- | --- |
| L1 | `src/app/api/documents/route.ts:137,327,332` | scope가 없는 GET catch와 DELETE 후처리에서 `assertAiBudgetAvailable()`을 부른다. GET에서는 아무 일도 하지 않는다. DELETE에서는 후처리가 ApiError를 던지면 **이미 삭제가 끝났는데도 오류 응답**이 나가 설계 §3.1 불변식("후처리 실패해도 200")과 어긋날 수 있다. 지금은 `removeUnreferencedBlobs`가 ApiError를 던지지 않으므로 잠재 문제다 | AI scope 밖에서는 호출을 지운다. 기계적으로 넣은 호출을 전수 정리한다 |
| L2 | `src/app/api/documents/route.ts:320-321` | `getUserRoleInfo`가 null이면 무조건 403 `actor_inactive`로 답한다. DB 조회 실패도 null이면 503이어야 할 상황이 403으로 잘못 안내된다 | 조회 오류와 행 없음을 구분한다(오류는 503) |
| L3 | `src/lib/google/gmail-sync.ts:122` | 새 메일이 있든 없든, AI 호출 전에 `chargeAiFeature()`로 즉시 차감한다. 설계는 "첫 유료 호출 직전"에 차감하도록 되어 있다. cron이 매시 실행되므로 연결된 사용자마다 ai:all·ai:gmail-sync가 시간당 1회씩 소모된다 | 즉시 차감을 빼고 lazy 차감(budgetedFetch)에 맡긴다 |
| L4 | `src/app/api/files/bulk-reprocess/route.ts:41` | `select('id, file_chunks()') … .is('file_chunks', null)` anti-join은 `file_chunks.file_id → files` FK와 PostgREST 버전에 따라 동작이 달라진다. file_chunks 생성 DDL이 저장소 마이그레이션에 없어 FK를 확인할 수 없다(⚠️) | 운영 PostgREST에서 `indexed-no-chunks` 모드를 실제로 호출해 확인한다 |
| L5 | `src/lib/ai/audio-duration.ts:210-218` | 형식을 WAV·MP4(AAC-LC)·Ogg/WebM(Opus)·MP3만 허용한다. 전에 Whisper가 받던 FLAC, Vorbis, 영상 트랙이 있는 mp4 등은 이제 422가 된다(⚠️ 영상 mp4는 실제 파일로 확인 필요) | 허용 형식 목록을 설계서에 적고, 회의 녹화 mp4가 통과하는지 확인한다 |
| L6 | `supabase/operations/security-hardening-1130.md` | 설계 §1.2는 runbook 위치를 `docs/operations/security-hardening-1130.md`로 정했다. 실제 위치는 `supabase/operations/`다 | 위치를 맞추거나 설계서를 고친다 |
| L7 | `src/lib/approval/submit-guard.ts:6` | `23505 → "이미 결재가 진행 중"` 매핑이 있지만, approval_requests에는 pending 유니크 인덱스가 없다(마이그레이션 grep 결과). 중복 상신은 `finalizeSubmission`의 0행 보상으로 처리되므로 이 분기는 실행되지 않는 코드다 | 그대로 두되 주석으로 표시하거나 부분 유니크 인덱스를 검토한다 |
| L8 | `supabase/migrations/072_ai_rate_limits.sql:101-112` | `purge_rate_limits()`를 부르는 cron이나 코드가 없다(`vercel.json` crons 확인). 행 수는 사용자×bucket으로 묶여 크게 늘지는 않지만, 수명주기상 호출 경로가 없다 | 기존 cron에 붙이거나, runbook에 수동 실행 주기를 적는다 |

---

## 4. 범위 밖 관찰 (이번 변경 이전부터 있던 것, 참고)

- `GET /api/users`(`src/lib/users/list-users.ts:24,44`)가 로그인한 **모든 사용자**에게 다른 사람의 `resident_no`·`phone`·`address`를 그대로 돌려준다. route에서 `maskResidentNo`를 import하지만 목록에는 쓰지 않는다. 설계 §6에서 "users 응답 필드 축소"를 범위 밖으로 정했으므로 이번 지적에서는 뺐다. 다만 개인정보 노출이라 다음 과제로 우선 다룰 것을 권한다. ⚠️ 운영 DB에서 이 값이 암호화돼 있는지는 확인하지 못했다.

---

## 5. 설계 일치 점검표

| 설계 항목 | 판정 | 근거 |
| --- | --- | --- |
| §1.3 documents route ≤380, users ≤380 | ✅ | 335 / 370줄 |
| §2.1 delete_document_chain 시그니처·잠금·재검사·ACL | ✅ | 070:44-103 |
| §2.1 SQLSTATE·DETAIL 매핑 | ✅ 코드 / ⚠️ 실측 | `delete-chain.ts:6-21`. supabase-js가 `details`를 넘기는지는 설계 §7-3대로 실제 응답으로 확인 필요 |
| §2.2 상신 RPC는 승인 후 추가 | ❌ | M2 |
| §2.3 071 RESTRICTIVE 정책·owner bypass 검사 | ✅ | 071:30-50 |
| §2.4 072 원자 소비·창 정렬·ACL | ✅ | 072:70-116 |
| §3.1 DELETE 응답·code 키 | ✅ (L1·L2·M7 예외) | documents/route.ts:316-335 |
| §3.3 includeInactive=1만 허용, 관리자 전용 | ✅ | list-users.ts:7-22 |
| §3.4 SSE는 스트림 열기 전 검사 | ✅ | memos/idea는 `create({stream})`를 await한 뒤 Response를 만든다 |
| §3.4 fail-closed | ✅ | ai-budget-context.ts:48-60 |
| §3.4 bucket 표의 전 경로 적용 | ⚠️ | 표의 경로는 모두 적용됨. 표에 없는 `contract-risk/[id]/apply` OCR이 깨짐(M5) |
| §3.4 상한 정의 | ❌ | H3 |
| §7-1 재처리는 요청자 차감 | ✅ | reprocess:36, bulk:80, process:81-82 |
| §1.2 runbook 위치 | ❌ | L6 |

---

## 6. 권장 처리 순서

1. **H1·H2·H3**을 먼저 처리한다(기능 회귀). 상한 정책을 설계서에 표로 확정하고 대장 승인을 받은 뒤 구현을 고친다.
2. **M5**(scope 누락 경로)와 정적 검사 게이트. 같은 원인이 다시 생기는 것을 막는다.
3. **M1·M2·M3·M7**: 한도 의미, 상신 계약, 휴가 FK를 정리한다. 070은 운영 적용 전이므로 지금 함께 고치는 비용이 가장 낮다.
4. M4·M6과 LOW 항목.
5. 운영 확인(⚠️): supabase-js `details` 전달 여부, 15만 자 넘는 기존 파일 수, 실제 브라우저 WebM 파일, bulk anti-join 동작, users의 resident_no 암호화 여부.

## 7. 검증 기록

- `npx tsx --test` 신규 시험 5개 파일, 26개 통과 ✅ / `npx tsc --noEmit` 통과 ✅
- 070~072 preflight `body_hash`를 함수 본문 md5와 대조: 5/5 일치 ✅
- provider 직접 호출 파일 전수 grep: 20개 모두 budgeted ✅ / scope 없는 budgeted 호출 경로: 1개 발견(M5)
- 운영 DB·운영 화면 검증: **하지 않음**(리뷰 범위 밖, 마이그레이션 미적용 상태)
