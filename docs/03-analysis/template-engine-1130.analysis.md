# template-engine-1130 설계-구현 갭 분석 (교차수정 반영 후)

> **기준 설계서**: `docs/02-design/features/template-engine-1130.design.md`
> **대상**: 브랜치 `feat/1130-backlog` 미커밋 변경 전체(수정 34 + 신규 21 파일) — 백엔드(Codex)·프론트(Claude) 구현 + 교차수정 반영분
> **참고 문서**: `template-engine-1130.review-backend.md`, `template-engine-1130.review-frontend.md`, `template-engine-1130.verification.md`
> **작성일**: 2026-11-30 / **작성자**: 크로미
> **표기**: ✅ 이번 분석에서 코드·실행으로 직접 확인 / ⚠️ 운영 DB·실화면·대장 판단이 필요해 미검증 / ❌ 갭 확정
> **범위**: 분석만. 코드 수정·커밋·배포·운영 DDL 없음.

---

## 0. 이번 분석에서 직접 실행한 검증

| 항목 | 결과 |
| --- | --- |
| `npx tsc --noEmit` | ✅ exit 0 |
| `npx tsx --test src/lib/{templates,documents,settings,approval}/*.test.ts src/lib/utils/inject-signature.test.ts` | ✅ **113 pass / 0 fail** |
| `scripts/check-template-resolution-sql.mjs` (PGlite = 실제 Postgres, 059·066·070 원문 위에 076 적용) | ✅ **38 checks passed (사례표 18건)** — 검증 보고서 결과를 직접 다시 돌려 같은 결과 확인 |
| `node scripts/check-file-length.mjs` | ✅ 500줄 초과 0개(450줄 초과 3개는 이번 변경과 무관한 파일) |
| `node scripts/check-csrf-guard.mjs` | ✅ 변이 핸들러 133개, 미보호 0 |
| 변경 파일 ESLint | ✅ 오류 0 / 경고 1(`use-documents-page.ts:204` exhaustive-deps — 이번 diff 범위 밖의 기존 경고) |
| `compare-builtin-renders.mjs` | ⚠️ 재실행하지 않음(착수 직전 커밋 worktree 필요). 검증 보고서 §2.2의 결과(42건 중 차이 13건, 모두 설계 결정에 따른 변화)를 인용 |
| 운영 실화면·운영 SQL | ⚠️ 확인 못 함(로그인·운영 DB 필요) — §5에 대장 확인 항목 |

---

## 1. Match Rate (일치율): **95%**

### 1.1 산정 방법

설계서의 검증 가능한 항목 97개를 하나씩 코드와 대조했다. 완전 일치 1점, 동작은 맞지만 설계서와 다르거나 일부 경로가 빠졌으면 0.5점, 없으면 0점.

| 영역 | 설계 근거 | 항목 수 | 점수 | 감점 사유 |
| --- | --- | --- | --- | --- |
| 신규 파일 | §1.2 | 11 | 11 | — (설계에 없던 신규 3개 `approval-template-source.ts`·`template-render-inputs.ts`·`download-error.ts`는 책임 분리 목적이라 가점·감점 없음) |
| 수정 파일 | §1.2 | 23 | 23 | — |
| 타입 계약 | §2.2 | 9 | 8 | `validateDocumentInputs` 3번째 인자 `previous`, `planDownload`의 `rerenderable` 입력·`stored.format: 'inline'`이 설계서에 없음(G-1·G-2) |
| 판정 규칙 R1~R6 | §2.3 | 1 | 1 | — |
| DB 076 | §2.4 | 6 | 6 | — (비문자열 거부 규칙은 설계서 §2.4-5에 반영됨 ✅) |
| INSERT 경계 N1 호출부 | §2.4 | 5 | 5 | — |
| 결재 규칙 L·D | §2.5 | 2 | 2 | — |
| 포맷 규칙 1~6 | §2.6 | 1 | 1 | — |
| 다운로드 분기 P1~P7 | §2.7 | 1 | 1 | — (P6' 추가는 G-2 문서 갭으로 따로 셈) |
| API 스펙 | §3.1~3.7 | 7 | 6 | §3.2 검증 상수·검증 범위가 설계서와 다름(G-1), §3.4 `storageExt`가 서버의 경로 검사를 안 거침(G-4) |
| 구현 단계 0~13 | §4 | 14 | 13 | 단계 11 "400이면 서버 문구" 경로 3개 중 1개 누락(G-5), 단계 13 프론트 교차수정 후 재검수 기록 없음(G-13) |
| 5대 원칙 | §5.1 | 5 | 4 | 단일 책임·중복: 판단 재료 생성식·`sameInputs` 화면·서버 복붙(G-6·G-7) |
| 테스트 | §5.2 | 7 | 6.5 | F3의 409/400 라우트 수준 테스트 없음(lib 수준만, G-12) |
| 결정 D1~D5 | §7 | 5 | 4.5 | D1의 "작성자 칸 변화는 대장 확인" 조건 미완료(⚠️ G-14) |
| **합계** | | **97** | **92** | **92 / 97 = 94.8% → 95%** |

> 주의: 95%는 **"코드가 설계대로 만들어졌는가"**의 수치다. 설계서 §4 끝의 배포·DDL 순서(§6 SQL-1~4 운영 확인 → 앱 배포 → 운영 실화면 → 076 적용)는 아직 하나도 실행되지 않았다. **배포 준비 완료 상태가 아니다**(§5).

---

## 2. Gap 목록 (설계 대비 누락·불일치)

### 2.1 코드 갭

| ID | 심각도 | 위치 | 내용 | 영향 |
| --- | --- | --- | --- | --- |
| G-4 | 낮음 | `src/app/api/documents/route.ts:131` ↔ `download/download-source.ts:212` | 목록 API는 `storageExtOf(d.storage_path)`를 그대로 내리고, 다운로드 서버는 `checkRowStoragePath` 통과 시에만 확장자를 쓴다. 같은 판단 재료가 두 곳에서 다른 규칙으로 계산된다(백엔드 LOW-3 = 프론트 LOW-5, **미반영** ✅확인). | 위조 경로 행에서만 화면 선택지와 서버 허용 목록이 달라 400. 054로 사용자 세션의 `storage_path` 쓰기가 막혀 있어 실발생 가능성은 낮다 |
| G-5 | 낮음 | `src/lib/documents/download-document.ts:43` | 설계 §4 단계 11 "400이면 서버 `error` 문구를 토스트로" — 뷰어(`use-document-viewer-actions.ts:186,211`)와 생성 직후(`use-generated-file-download.ts:45,89`)는 `downloadRejectedError`로 반영됐으나, 세 번째 경로 `downloadDocumentFile`(문서 상세·버전 패널 옛 버전·검색 결과)은 여전히 `'다운로드 실패'` 고정 문구(프론트 MED-3 **일부 반영**). | 이 경로는 형식을 지정하지 않아(제안서 제외) 400이 날 일은 거의 없다. 사유 전달 일관성 문제 |
| G-6 | 중간(구조) | `src/components/documents/use-download-formats.ts:15-38` ↔ `download/download-source.ts:203-215` | 다운로드 판단 재료(`DownloadFormatFacts`) 생성식(`isLabelContent` 등)이 화면·서버에 따로 있고, 순수 함수 `pickDownloadFormat`·`resolveDocumentDownloadFormats`가 훅 파일 안에 있으며 테스트가 0건(프론트 LOW-6, **미반영**). | 한쪽만 고치면 화면 선택지 ≠ 서버 허용 목록 → 400 회귀. 프론트 HIGH-1 같은 결함을 테스트로 못 잡는다 |
| G-7 | 낮음(구조) | `src/components/documents/document-input-editor.tsx:66-69` ↔ `src/app/api/documents/[id]/route.ts:189-192` | 입력값 동일 비교 `sameInputs`가 화면·서버에 같은 식으로 복붙(주석에 "서버 함수가 route 지역 함수라 화면에 같은 식을 둔다"). 검수는 lib으로 올리라고 권고. | 저장 게이트(화면)와 PATCH 검증(서버) 조건이 다시 갈릴 수 있는 지점 |
| G-8 | 낮음(성능) | `src/app/api/documents/[id]/download/route.ts:64-71` | `format`이 목록 밖(P1)이어도 `loadDownloadContext`(서명·직인·로고 Storage 다운로드)를 다 한 뒤 400(백엔드 LOW-2, **미반영**). | 잘못된 요청이 반복되면 Storage 호출 낭비 |
| G-9 | 낮음 | `src/lib/generation/context.ts:369` | 주석("휴가원은 서버 입력값에 이미 양식명이 있다")이 실제 동작(`templateName === undefined` → `null`, 양식명 삭제)과 반대로 읽힌다(백엔드 LOW-4, **미반영**). 동작은 맞음 ✅ | 다음 수정자 오해 |
| G-10 | 낮음 | `src/lib/templates/builtin.ts:151` | 부분 일치 판정 함수 `resolveBuiltinTemplateBundleByName`이 운영 코드 호출 0건, 테스트 4곳만 사용(✅ grep). 설계 §1.2는 "번들 조회기로만 유지"를 허용했으므로 **설계 위반은 아니다**. 검수 LOW-8 권고(삭제 또는 `…ForTestOnly`)는 미반영. | 누가 다시 판정에 쓰면 원래 결함(직접 작성 문서를 양식으로 오판)이 돌아온다 |
| G-11 | 낮음 | `supabase/migrations/076_document_template_resolution.sql:99-100` | 순수 판정 함수 2개에 `authenticated` 실행 권한. 설계 §2.4-2의 결론(`leave_approval_sync`가 SD가 아니라 남겨야 함)과는 **일치**한다. 검수 LOW-6은 "그 트리거를 사용자 세션이 일으킬 수 없으니 회수 가능"이라는 반론 — preview DB 시험 전까지 결론 보류. | 순수 함수라 노출 위험 없음(✅ 본문 확인) |
| G-12 | 낮음(테스트) | `src/lib/**/*.test.ts` | 설계 §5.2 F3의 "잠금 상태 입력값 변경 → 409", "필수 누락 PATCH → 400"이 라우트 수준이 아니라 lib 함수 수준으로만 확인된다. 프론트 훅·컴포넌트 테스트는 0건. | 라우트 연결(조회 컬럼·`previous` 전달)이 회귀해도 테스트가 통과 |
| G-15 | 낮음(접근성) | `document-input-editor.tsx` 오류 문구, `document-viewer-footer.tsx:89` | 오류 문구에 `role="alert"`, 포맷 `<select>`에 `aria-label` 없음, 허용 포맷이 1개(`['pdf']`)여도 드롭다운 표시(프론트 LOW-3, **미반영** ✅확인). 기존 패턴과 같은 수준이라 회귀는 아님. | — |

### 2.2 문서 갭 (코드는 타당, 설계서가 따라오지 않음)

| ID | 설계서 위치 | 설계서 내용 | 실제 구현 | 판정 |
| --- | --- | --- | --- | --- |
| G-1 | §2.2, §3.2 | 값당 10,000자, 추가 키 20개 / 입력값이 바뀌면 전체 검증 | `input-validation.ts:19-25` 짧은 칸 10,000자·긴 값 50,000자, 추가 키 50개. `validateDocumentInputs(form, values, previous?)` — 형식·길이는 **바뀐 칸만**, 키 개수는 늘릴 때만, 필수 누락은 전체(`:57-98`) | 백엔드 MED-3 교차수정으로 바뀐 타당한 완화. **설계서 미갱신**(백엔드 LOW-7 미반영) |
| G-2 | §2.7 | `planDownload({ requested, inline, facts, outputFormat })`, `stored.format: DownloadFormat`, P1~P7 | `download-plan.ts:16-58` `rerenderable` 입력 추가, `stored.format`에 `'inline'`, P6에 "PDF + 재렌더 가능이면 재렌더", P6'(비빌트인 저장 HTML + PDF → 저장본) 추가 | 현행 동작 보존 목적, 코드 주석에 근거 있음. **설계서 미갱신** |
| G-3 | §1.2, §2.4 | — | 076에 `document_inputs_of(jsonb, text)` 헬퍼 추가, preflight에 `prosecdef` 기대값 추가 | 둘 다 타당(백엔드 MED-5 반영). 설계서 §2.4-1에 `prosecdef` 미기재 |

---

## 3. 플랫폼 절대규칙 위반 점검

### 3.1 줄 수 (✅ `wc -l` 실측)

| 파일 | 줄 | 판정 |
| --- | --- | --- |
| `src/components/documents/document-viewer-page-sections.tsx` | **408** | ⚠️ 500 이하라 위반은 아님. 설계 조건 "순증 0"은 지킴(변경 전 408). 단 **400 초과 상태가 그대로** — 다음 수정 전에 분리 필요한 기존 부채 |
| `src/lib/generation/context.ts` | 398 | 400 직전. 다음 수정 시 분리 검토 대상 |
| `src/components/documents/document-viewer-modal.tsx` | 350 | ✅ 설계 조건 ≤356 충족 |
| `src/components/documents/use-documents-page.ts` | 349 | ✅ |
| `src/app/api/documents/route.ts` | 340 | ✅ |
| `src/app/api/documents/[id]/download/download-render.ts` | 279 | ✅ 설계 목표 ≤300 달성(317 → 279) |
| 신규 파일 21개 | 최대 306(076 SQL), TS 최대 179(테스트) | ✅ 설계 조건 "신규 ≤200"은 076(설계 예상 ~200 → 306)만 초과. SQL 마이그레이션이라 페이지 규칙 대상은 아님 |

### 3.2 5대 원칙

| 원칙 | 판정 | 근거 |
| --- | --- | --- |
| 1. 500줄 | ✅ 준수 | 위 표. 400 초과 1개(기존 부채) |
| 2. 단일 책임 | ⚠️ 부분 | ✅ 판정(lib/templates)·편집 정책(resolve-input-form)·검증(input-validation)·결재 규칙(lib/approval)·다운로드 결정(download-plan)/실행(download-render) 분리. `lib/templates/*`는 DB·React·`node:*` import 없음(✅). ❌ 순수 포맷 규칙이 훅 파일(`use-download-formats.ts`)에 있고 판단 재료 생성식이 서버와 복붙(G-6), `sameInputs` 복붙(G-7) |
| 3. 서버 검증·보안 | ✅ 준수 | PATCH 입력값 서버 검증(`[id]/route.ts:118-123,167-187`), `__template_name` 서버 소유(PATCH `:120`·apply-comments `:257`·INSERT `documents/route.ts:274`·`save-markdown.ts:98`·`context.ts:370` + 076 트리거 `before update`), 다운로드 포맷 서버 거부(P1·P3), 400 판정은 접근 확인(404) 뒤(`download/route.ts:57-64`), 미리보기 UUID 검증·IDOR 차단(`approvals/preview/route.ts:27,38-44`), 목록에 경로 비노출(확장자만). CSRF 게이트 미보호 0. 잔여: REST 직접 UPDATE는 필수·형식 검증을 우회(백엔드 LOW-1 — 양식명·문자열 형식은 트리거가 지킴, 영향은 본인 문서 렌더 품질뿐) |
| 4. 성능 | ✅ 준수(경미 1건) | 판정 순수 함수, PATCH 현재 행 조회 1회, 상신 템플릿 조회는 커스텀일 때만(`approval-template-source.ts:15`), 목록 라벨은 `useMemo`(`documents-list-section.tsx:54`), 뷰어 포맷은 `useMemo([viewDoc])`(`use-download-formats.ts:49`) — 프론트 MED-4 ✅해소. 잔여: G-8. ⚠️ 빌트인 다운로드는 항상 재렌더(PDF 변환 증가) — 설계 §6 SQL-3으로 규모 확인 필요 |
| 5. 폴더 구조 | ✅ 준수(권고 2건) | 신규 파일 위치는 설계 §1.2 표와 일치. 권고: `use-download-formats.ts`의 순수 함수 → `lib/`(G-6), `download-error.ts`는 순수 모듈이라 `lib/documents/` 쪽이 더 맞음. 근태 모듈 `uuid` 검증기 재사용(백엔드 LOW-9)은 기존 관행 |

### 3.3 서버 검증 누락 API

변경된 API 라우트 7개(`documents` GET/POST, `documents/[id]` PATCH, `apply-comments`, `download`, `approvals` POST, `approvals/preview` GET)를 전수 확인했다.

- ✅ 변이 라우트(PATCH·POST·apply-comments·approvals POST)는 모두 기존 `withMutation`(CSRF·인증) 유지, 새 변이 라우트 없음.
- ✅ 입력값 검증 누락 API 없음. 설계가 새로 요구한 서버 검증 3건(PATCH 입력값, 다운로드 `format`, 미리보기 `documentId` UUID)이 모두 들어갔다.

---

## 4. 교차검수 지적사항 해소 여부 (현재 코드 기준 재확인)

### 4.1 백엔드 검수 (`review-backend.md`)

| 지적 | 판정 | 근거(현재 코드) |
| --- | --- | --- |
| MED-1 비문자열 칸 거부가 옛 문서의 모든 UPDATE를 막음 | ✅ 해소 | `076:267-272` — `old.input_values -> e.key`와 다른(새로 넣거나 바꾼) 비문자열 값만 거부. SQL 스크립트 통과 재현 ✅. 설계서 §2.4-5에도 반영 ✅ |
| MED-2 커스텀 품의서·주간업무 결재 깊이 3→2 | ⚠️ 미결(데이터·결정 대상) | 코드는 설계 규칙 D 그대로(`approval-template-rules.ts:43-46`). 운영 SQL로 `approval_depth is null`인 해당 템플릿 확인 후 대장 결정 필요 |
| MED-3 옛 형식 값이 다른 칸 저장을 막음 | ✅ 해소 | `input-validation.ts:70,76,83,90,94` 바뀐 칸만 형식 검사, `[id]/route.ts:175` `previous` 전달, 테스트 "옛 형식 값은 그 칸을 고칠 때만" ✅. 단 설계서 미갱신(G-1) |
| MED-4 검증 스크립트 2종 없음 | ✅ 해소 | 두 스크립트 존재. `check-template-resolution-sql` 38건 통과 직접 재현 ✅. `compare-builtin-renders`는 보고서 결과 인용(⚠️ 재실행 안 함) |
| MED-5 preflight가 SD 드리프트를 못 봄 | ✅ 해소(코드) / ⚠️ 운영 | `076:35` `prosecdef` 비교 추가. 운영 함수 해시 대조(§6 SQL-4)는 대장 실행 필요 |
| LOW-1 REST 직접 UPDATE로 필수·형식 검증 우회 | ➖ 범위 밖 유지 | 설계서 "알려진 잔여"에 아직 명시 안 됨 |
| LOW-2 잘못된 format도 Storage 로드 후 400 | ❌ 미해소 | `download/route.ts:64-71` (G-8) |
| LOW-3 목록 `storageExt` 경로 검사 없음 | ❌ 미해소 | `documents/route.ts:131` (G-4) |
| LOW-4 context.ts 주석 반대로 읽힘 | ❌ 미해소 | `context.ts:369` (G-9) |
| LOW-5 TS↔SQL `-->` 줄 끝·`\s` 로캘 차이 | ⚠️ 미검증 | PGlite 로캘이 C라 스크립트로 확인 불가(검증 보고서 §2.1 한계). 사례표에도 두 경우 미추가 |
| LOW-6 판정 함수 `authenticated` 권한 | ⚠️ 보류 | 설계 결론과는 일치(G-11). preview DB 시험 전 결정 보류 |
| LOW-7 검증 상수 설계서 미갱신 | ❌ 미해소 | G-1 |
| LOW-8 `resolveBuiltinTemplateBundleByName` 운영 호출 0 | ❌ 미해소 | `builtin.ts:151` (G-10) |
| LOW-9 UUID 검증기 위치 | ➖ 별건 | 기존 관행 |

### 4.2 프론트 검수 (`review-frontend.md`)

| 지적 | 판정 | 근거(현재 코드) |
| --- | --- | --- |
| HIGH-1 옛 버전 다운로드가 항상 `format=docx` → 400 | ✅ 해소 | `use-document-viewer-actions.ts:228-237` 목록에 없는 옛 버전은 `downloadDocumentFile`(형식 미지정 → 서버 P4)로. 목록에 있으면 `handleDownload`. `page.tsx:189-192` 호출부 연결 ✅ |
| HIGH-2 저장·완료 게이트가 서버보다 엄격 | ✅ 해소 | `document-input-editor.tsx:78-85` `validateAgainstSaved` — 서버와 같은 `previous` 기반 검증 + 저장값과 같으면 통과. 서버 `[id]/route.ts:168`과 같은 조건. 단 비교 함수 복붙(G-7) |
| MED-1 화면 표시값과 검증값 불일치 | ✅ 실질 해소 | 바뀐 칸만 형식 검사하므로 옛 값이 남은 칸은 막지 않고, 사용자가 그 칸을 고치면 입력란이 숫자만 저장해 통과. 정규화 함수 공용화는 하지 않음 |
| MED-2 숨은 조건부 칸·키 개수 위반을 고칠 수 없음 | ✅ 해소 | 숨은 칸은 값이 안 바뀌면 검사 안 함(`input-validation.ts:76`), 키 개수는 늘릴 때만(`:90`), 화면 문구 분리(`document-input-editor.tsx:52-58`) |
| MED-3 생성 직후 다운로드가 400 사유를 버림 | ⚠️ 일부 해소 | `download-error.ts` 신설, 뷰어·생성 직후 경로 적용 ✅. `downloadDocumentFile` 경로 미적용(G-5). 공용 모듈 위치도 `components/`(검수 제안은 `lib/`) |
| MED-4 목록 렌더마다 JSON 재파싱 | ✅ 해소 | `documents-list-section.tsx:54-56` `useMemo` 맵, `use-download-formats.ts:49` `useMemo([viewDoc])`. 행당 2회 파싱 자체는 남음(선택 사항이었음) |
| LOW-1 영문 오류 원문 토스트 | ✅ 해소 | `download-error.ts:7,16-18` `DownloadRejectedError`만 사유 표시 |
| LOW-2 형식 오류를 "필수 입력값" 문구로 안내 | ✅ 해소 | `document-input-editor.tsx:111-118` 필수·형식·키 개수 문구 분리 |
| LOW-3 접근성 | ❌ 미해소 | G-15 |
| LOW-4 빌트인 목록 기본 DOCX → PDF | ⚠️ 대장 확인 | 설계 §2.6 "앞이 기본"의 결과. 사용자 체감 변화 |
| LOW-5 화면 `storageExt` 경로 검사 없음 | ❌ 미해소 | G-4 (백엔드 LOW-3과 같은 건) |
| LOW-6 프론트 포맷 규칙 테스트 부재·facts 복붙 | ❌ 미해소 | G-6 |

**집계**: 백엔드 14건 중 해소 4 · 미해소 5 · 보류·운영확인 3 · 범위 밖 2 / 프론트 12건 중 해소 7 · 일부 1 · 미해소 3 · 대장 확인 1. **HIGH 2건과 정상 사용자를 막던 MED(백엔드 MED-1·3, 프론트 MED-1·2)는 모두 해소**됐다. 남은 미해소는 모두 LOW·구조 개선이다.

---

## 5. 종합 의견 및 남은 수정 우선순위

### 5.1 종합 의견

- **핵심 목표는 설계대로 구현됐다(✅)**: "이 문서가 어떤 양식인가"를 `resolveDocumentTemplate` 하나가 답하고(`BUILTIN_FORM_TITLE_RE` 참조 0건), 같은 규칙을 076 SQL이 한 번 더 구현하며, 두 판정의 일치가 실제 Postgres(PGlite)에서 18개 사례로 확인됐다. 양식명 위조 4경로(PATCH 주석·REST UPDATE·칸 비우기·POST 본문)와 결재 대칭 경로 5곳(상신 앱·DB, 휴가 연결, 결재 생성 트리거, 휴가 상신 깊이, 미리보기)이 같은 규칙을 쓴다.
- **교차검수의 차단급 지적은 모두 닫혔다(✅)**: HIGH-1·HIGH-2, 정상 사용자가 막히던 MED 4건.
- **남은 것은 두 종류다**:
  1. **운영 확인(⚠️, 배포를 막음)** — 운영 데이터와 대장 판단이 필요한 항목. 코드로는 더 할 게 없다.
  2. **구조 정리(❌, 배포를 막지 않음)** — 서버·화면 복붙 2곳(G-6·G-7)은 다음에 한쪽만 고치면 400 회귀가 다시 생기는 자리라, 기능 회귀 위험 측면에서 LOW 중 가장 먼저 처리할 가치가 있다.
- **설계서 갱신 필요**: 교차수정으로 바뀐 규칙 3곳(G-1·G-2·G-3)이 설계서에 반영되지 않아, 다음 갭 분석에서 다시 불일치로 잡힌다.

### 5.2 남은 수정 우선순위

| 순위 | 항목 | 종류 | 누가 | 이유 |
| --- | --- | --- | --- | --- |
| **P0** | 운영 SQL 확인(읽기 전용, 건수만): 설계 §6 SQL-1~4, 백엔드 MED-2 결재 깊이 미설정 커스텀 템플릿, MED-5 함수 해시·SD 대조 | ⚠️ 운영 | 대장(SQL Editor) | SQL-1이 1건 이상이면 R3 회귀, SQL-4가 다르면 076 적용 불가, MED-2는 결재선 3→2단계 변화. 배포 전 필수 |
| **P0** | 대장 판단 3건: ① D1 작성자 칸(계정 이름 → 입력값 `author`, 품의서·업무일지·주간업무) ② 빌트인 목록 기본 다운로드 DOCX → PDF(프론트 LOW-4) ③ MED-2 결과에 따른 `approval_depth=3` 데이터 설정 여부 | ⚠️ 결정 | 대장 | 사용자 눈에 보이는 동작 변화라 설계 조건상 승인 대상. ①은 되돌리려면 `template-render-inputs.ts`의 분기 한 곳 변경 |
| **P1** | G-6 판단 재료 생성식 lib 단일화(서버 `downloadFactsOf`·화면 `downloadFactsOf` → 하나) + `pickDownloadFormat`·`resolveDocumentDownloadFormats`를 lib로 옮기고 테스트(PDF 전용 → `['pdf']`, content 없음, MOU 레거시) | ❌ 구조·테스트 | FE+BE | 화면 선택지 ≠ 서버 허용 목록이면 400 회귀. 프론트 HIGH-1 같은 결함을 테스트로 막는 장치가 현재 없음. G-4도 같은 함수에서 함께 해결됨(목록 API가 경로 검사 거친 값을 쓰도록) |
| **P1** | G-7 `sameInputs`를 `embedded-inputs.ts`로 올려 PATCH·편집기 공용 | ❌ 중복 | BE+FE | 저장 게이트와 서버 검증 조건이 다시 갈리는 것 방지(프론트 HIGH-2 재발 방지) |
| **P1** | 설계서 갱신 G-1·G-2·G-3 (+ 백엔드 LOW-1을 "알려진 잔여"에 명시) | ❌ 문서 | 설계 담당 | 다음 갭 분석 오탐 방지 |
| **P2** | G-5 `downloadDocumentFile`도 `downloadRejectedError` 사용, `download-error.ts`를 `lib/documents/`로 | ❌ 일관성 | FE | 세 다운로드 경로의 실패 안내 통일 |
| **P2** | G-12 PATCH 라우트 수준 테스트(필수 누락 400, 입력값 불변 본문 저장 통과, 양식명 위조 되돌림) | ❌ 테스트 | BE | lib만 테스트돼 라우트 연결 회귀를 못 잡음 |
| **P2** | 백엔드 LOW-5 사례표에 `-->` 뒤 글자·유니코드 공백 사례 추가, 운영 로캘에서 판정 일치 확인 | ⚠️ | BE + 대장 | TS·SQL이 갈리면 휴가원 상신이 막힐 수 있음(가능성 낮음) |
| **P3** | G-8(P1 거부를 `loadDownloadContext` 앞으로), G-9(주석), G-10(부분 일치 함수 삭제 또는 테스트 전용 이름), G-15(접근성), G-11(preview DB 시험 후 권한 회수 판단) | ❌ 정리 | BE/FE | 동작 영향 없음 또는 미미 |
| **P3** | `document-viewer-page-sections.tsx`(408) 분리 | 기존 부채 | FE | 400 초과 — 다음에 이 파일을 고칠 때 먼저 분리 |

### 5.3 배포 전 운영 실화면 확인 목록 (P0 이후, 대장)

1. 재직증명서 문서의 **옛 버전**을 버전 패널에서 다운로드 → PDF로 받아지는지(HIGH-1 수정 확인)
2. 필수 칸이 빈 표준근로계약서 초안에서 **본문만** 고쳐 "초안 저장" → 저장되는지(HIGH-2 수정 확인)
3. PDF 전용 양식(재직증명서·주식양수도계약서) 뷰어에 DOCX 선택지가 없는지(설계 단계 11 완료 조건)
4. 빌트인 문서 입력값을 고친 뒤 PDF·DOCX 다운로드가 **새 값**으로 나오는지(N-17·P5)
5. 076 적용 뒤: 휴가원 상신·연결 정상, REST로 `input_values.__template_name` 변경 시 되돌려지는지

---

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검 (template-engine-1130 전체 변경분)
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (500 초과 0. document-viewer-page-sections.tsx 408줄 — 400 초과 기존 부채, 순증 0)
2. 단일 책임           : ❌ use-download-formats.ts 훅 파일에 순수 포맷 규칙 동거 + 판단 재료 생성식 서버·화면 복붙(G-6), sameInputs 복붙(G-7)
3. 서버 검증·보안      : ✅ 준수 (PATCH 입력값·다운로드 format·미리보기 UUID/IDOR 서버 검증, 양식명 서버 소유 + DB 트리거, CSRF 미보호 0)
4. 성능 (중복·N+1)     : ✅ 준수 (경미: 잘못된 format도 Storage 로드 후 거부 G-8 / ⚠️ 빌트인 재렌더 증가분은 운영 SQL-3로 확인)
5. 폴더 구조           : ✅ 준수 (권고: 순수 함수·download-error.ts를 lib로)
─────────────────────────────────────────────────
위반 항목: 있음(2. 단일 책임 — 구조 중복 2건, P1) → 수정 후 재확인
배포 가능 여부: P0(운영 SQL·대장 판단) 완료 전에는 배포하지 않는다
─────────────────────────────────────────────────
```
