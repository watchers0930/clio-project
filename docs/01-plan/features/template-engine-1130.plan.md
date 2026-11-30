# CLIO 빌트인 양식 엔진 정리 기획서

- 작업 식별자: `template-engine-1130`
- 기준일: 2026-11-30 / 브랜치: `feat/1130-backlog` (HEAD `a81151f`, v7.107.0)
- 단계: 기획. 이번 변경물은 이 문서뿐이다. 기능 코드·마이그레이션 파일 작성·운영 DDL·배포는 하지 않는다.
- 대상 양식(빌트인 7종, `src/lib/templates/builtin.ts:40-46`): 재직증명서·휴가원·품의서·표준근로계약서·주간업무·업무일지·주식양수도계약서
- 근거 표기: ✅ 코드·로컬 실측으로 직접 확인 / ⚠️ 미검증(설계 단계에서 확인 방법 명시) / ❌ 결함 확정
- 마이그레이션 번호: `075_bulk_transfer_ledger_restrict.sql`은 이미 저장소에 있다(✅ `supabase/migrations/`). 이번 기능은 **076**부터 쓴다.

---

## 1. 기능 개요

빌트인 양식 문서는 `documents.template_id`가 FK 때문에 null로 저장된다(✅ `download-source.ts:160-162` 주석, `save-markdown.ts:75`). 그래서 "이 문서가 어떤 양식인가"를 화면·다운로드·결재·DB 함수가 **각자 제목 정규식과 `__template_name`을 섞어** 판정한다. 이 판정이 경로마다 달라서 오판·서명 정책 오적용·포맷 불일치가 생긴다. 이번 작업은 판정을 하나로 모으고(F1), 그 판정 위에서 입력값 편집(F3)과 다운로드 포맷(F4)을 같은 규칙으로 맞춘다. DOCX 변환 품질(F2)은 실측으로 평가만 하고 범위를 결정한다.

| ID | 기능 | 핵심 결과 | DB 변경 |
| --- | --- | --- | --- |
| F1 | 양식 판정 단일화 | 서버·화면·결재·DB가 같은 규칙으로 양식 판정. 직접 작성 문서 오판 제거. `__template_name` 위조 차단 | 076 |
| F3 | 생성 후 입력값 편집 확대 | 표준근로계약서·주식양수도계약서도 입력값 편집 → 미리보기·다운로드가 새 입력값으로 렌더 | 없음 |
| F4 | 다운로드 포맷 일관화 | 요청 포맷이 그 양식에 허용되지 않으면 400 거부, 허용이면 그 포맷으로 렌더. 화면 선택지도 같은 함수 | 없음 |
| F2 | HTML→DOCX 변환 평가 | 근본 수정 범위·회귀 평가 후 이번 범위 결정(권고: 이번엔 PDF 전용 유지) | 없음 |

---

## 2. 현황 분석 (전수 조사)

### 2.1 양식 판정이 흩어진 지점 — ✅ 전부 코드로 확인

| # | 위치 | 현재 판정 | 문제 |
| --- | --- | --- | --- |
| 1 | `src/app/api/documents/[id]/download/download-source.ts:164-171` | `__template_name`으로 번들 못 찾으면 **제목으로 다시** 찾음. 입력값 유무도 안 봄 | ❌ 직접 작성 문서(`__template_name='직접 작성 문서'`)·일반 문서(`'문서'`)도 제목에 '근로계약서' 등이 있으면 빌트인 번들 적용 → 빈 양식 PDF, `isPartySignedTemplateName`/`isCompanyIssuedTemplateName`(`:179-197`) 오적용(서명 제거·직인 삽입). 업로드 문서(입력값 없음)도 제목만으로 번들이 붙음 |
| 2 | `src/lib/documents/resolve-input-form.ts:31-75` | template_id → DB명/`__template_name` → 제목 폴백(4종만) | 판정과 "편집 대상 4종" 정책이 한 함수에 섞임. `__template_name`이 비빌트인이어도 `names.length && !candidate`일 때만 not-target이라, 규칙이 #1과 다름 |
| 3 | `src/lib/documents/inline-render.ts:211-219` | #2 결과로 4종만 최신 입력값 렌더 | 근로계약서·주식양수도는 이 경로를 못 탐(F3) |
| 4 | `src/components/documents/use-server-rendered-preview.ts:17,51-59` | `BUILTIN_FORM_TITLE_RE`(제목) **OR** #2 | ❌ 제목 정규식이 #1과 같은 오판을 화면에서 재현 |
| 5 | `src/components/documents/document-viewer-modal.tsx:114-120` | 같은 제목 정규식 OR #2 | 동일 |
| 6 | `src/components/documents/document-viewer-page-sections.tsx:323` | **제목 정규식만**(#2도 안 씀) | ❌ 요청서에 없던 추가 지점. 제목을 바꾼 빌트인 문서는 상세 페이지에서 마크다운으로 보임 |
| 7 | `src/lib/documents/weekly-report-document.ts:12-18` | `__template_name` 있으면 그 값만 신뢰 → 없으면 제목 → `work_rows`+`report_period` | 요구 규칙과 가장 가까운 구현. 단일 함수의 원형으로 삼는다 |
| 8 | `src/app/api/approvals/route.ts:58` | 제목 `/휴가원/` OR `__template_name==='휴가원'` → 휴가 연결 요구 | 제목에 '휴가원'만 있어도 상신 거부 |
| 9 | `src/app/api/approvals/route.ts:77` | 제목 `/품의서\|휴가원\|주간업무\|회의록/` → 3단계 | 제목 의존 |
| 10 | `src/app/api/approvals/preview/route.ts:38` | 제목 `/품의서\|휴가원/` → 3단계 | ❌ 요청서에 없던 추가 지점. **#9와 규칙이 다름**(주간업무·회의록 누락) → 결재선 미리보기와 실제 상신 결재선 단계 수가 다를 수 있다 |
| 11 | `supabase/migrations/070_delete_document_chain.sql:129-130` `submit_document_approval` | `doc.title ~ '휴가원'` | 제목에 휴가원만 들어가도 상신 거부 |
| 12 | `supabase/migrations/066_leave_functions_read_input_values.sql:44` `leave_write` | `template.name ~ '휴가원' or (template_id null and (title ~ '휴가원' or __template_name='휴가원'))` | ❌ 요청서에 없던 추가 지점. 휴가 문서 연결 허용 판정이 제목 의존 |
| 13 | 같은 파일 `:73` `leave_approval_sync` 트리거 | 위와 같은 식 | ❌ 추가 지점. 일반 결재 건 생성 차단 판정이 제목 의존 |
| 14 | `src/lib/documents/weekly-report-document.ts:22` `WEEKLY_REPORT_CANDIDATE_FILTER` | DB 1차 후보 필터(제목 ilike 포함) | 후보만 넓게 뽑고 최종은 #7로 판정 — 단일 함수로 교체하면 유지 가능 |

### 2.2 `__template_name`의 실제 값과 위조 가능성

- 생성 시 저장 조건: `templateName && (!templateId || templateId.startsWith('__builtin_'))` (✅ `save-markdown.ts:75-77`). `templateName`은 `tmpl?.name ?? (customStructure ? '직접 작성 문서' : '문서')` (✅ `lib/generation/context.ts:194`). 즉 **빌트인 7종 정식 이름 / '직접 작성 문서' / '문서'** 세 부류가 저장된다. 휴가 연결 경로는 `'휴가원'`을 직접 넣는다(✅ `lib/leave/leave-document.ts:57`).
- ❌ **위조 가능**: PATCH `/api/documents/[id]`는 클라이언트가 보낸 `<!--DOCUMENT_INPUTS:...-->`를 `splitInputsContent`로 떼어 `input_values`를 **통째로 교체**한다(✅ `app/api/documents/[id]/route.ts:112-116`, `embedded-inputs.ts:112-120`). 사용자 세션이 Supabase REST로 `content`를 바꿔도 059 동기화 트리거가 주석을 `input_values`로 옮긴다(✅ `059_document_input_values.sql:54-73`). 초안 문서는 052 잠금 대상이 아니다(✅ `052:42-46`).
- **새 규칙의 반례(가장 중요)**: 요구 규칙("`__template_name` 값이 있으면 그 값만 신뢰")을 그대로 적용하면, 사용자가 휴가원 초안의 `__template_name`을 `'문서'`로 바꿔 제목 검사(#8·#11)를 우회하고 휴가 신청 연결 없이 일반 결재로 상신할 수 있다. 지금은 제목 OR 이름이라 막힌다. → **F1은 `__template_name`을 서버 소유값으로 고정하는 것까지 포함해야 회귀가 없다**(§4 F1-R5). 1차 방어인 `leave_requests` 존재 검사(`070:129`)는 연결 전 문서에는 효과가 없다.

### 2.3 다운로드 경로 — ✅ 코드 확인

- 순서: `serveLatestInputForm`(inline + 편집 대상 4종만) → `serveStoredFile` → `renderFromContent` (✅ `download/route.ts:70-76`).
- `serveStoredFile`(`download-render.ts:57-175`):
  - 다운로드에서 `format==='pdf'` 이고 본문 50자 초과면 재렌더로 넘김(`:156-158`), **그 외에는 요청 format과 무관하게 저장 원본 확장자로 서빙**(`:159-173`). ❌ PDF 생성 문서에 `format=docx` 요청 → PDF 응답(파일명 `.pdf`), DOCX 생성 문서에 `format=pdf`이지만 본문 50자 이하 → DOCX 응답.
  - 저장 파일은 생성 시점 스냅샷이다(✅ `save-markdown.ts:136-170`, 이후 PATCH는 `storage_path`를 갱신하지 않음 — `route.ts:110-122`). → 입력값을 고쳐도 위 "원본 서빙" 분기를 타면 **옛 입력값 파일**이 나간다(F3의 핵심 위험).
- `renderFromContent`의 `hwpx` 분기는 `renderHwpx(content, title, theme)`로 **템플릿 번들 없이** 렌더한다(✅ `download-render.ts:269-271`). 빌트인 양식을 HWPX로 받으면 양식(표·결재란)이 없는 본문만 나온다.
- 포맷 결정: `resolveDownloadFormat(requested, output_format)` — 허용 목록만 보고 양식 규칙은 안 본다(✅ `lib/documents/download-format.ts:12-16`).
- 화면: 뷰어 다운로드 선택지 = 제안서면 `['pdf']`, 아니면 `['docx','hwpx','pdf']` 고정(✅ `document-viewer-modal.tsx:143`, `document-page-constants.ts:12`). PDF 전용 양식(`isPdfOnlyTemplateName`, ✅ `output-format-rules.ts:8-10`)도 DOCX·HWPX가 보인다. 새 문서 창은 이미 같은 함수로 PDF만 노출(✅ `document-output-formats.ts:19`), 생성 API도 거부(✅ `generate-document.ts:122`).

### 2.4 입력값 편집 경로 — ✅ 코드 확인

- 편집 대상: `matchingKinds` 4종(휴가원·주간업무·재직증명서·업무일지) (✅ `resolve-input-form.ts:20-27`).
- 편집 UI: `document-input-editor.tsx`(186줄)가 `resolved.form.fields`로 공용 폼(`DocumentInputFields`, 섹션 group 공용)을 그린다. 저장은 `buildContentWithInputs` → PATCH.
- 잠금: 앱 `userDocumentUpdateViolation`(✅ `document-status.ts:42-57`) + DB 052 트리거(✅). 휴가 연결 문서는 059의 `leave_document_lock`이 추가로 막는다(✅ `059:86-100`).
- 편집 화면 표시 조건: 초안일 때만(✅ `document-viewer-modal.tsx:129-133`).

### 2.5 F2 실측 — 빌트인 7종 빈 입력 PDF(HTML) vs DOCX 텍스트 비교 (✅ 로컬 실행, 2026-11-30)

`renderPdf`/`renderDocx`를 빈 입력으로 호출하고, PDF용 HTML 텍스트의 한글 2자 이상 어절 중 DOCX(mammoth 추출 텍스트)에 없는 어절 수를 셌다. 레이아웃(굵기·상자·정렬)은 측정하지 않은 **텍스트 손실 하한**이다.

| 양식 | PDF 어절 | DOCX 어절 | DOCX 누락 | 누락 예시 | 현재 정책 |
| --- | --- | --- | --- | --- | --- |
| 재직증명서 | 26 | 18 | 8 | 회사명·대표이사·사업자등록·주소 | PDF 전용 |
| 휴가원 | 23 | 22 | 3 | 결재란 '담당·관리·대표' | DOCX 허용 |
| 품의서 | 20 | 20 | 0 | — | DOCX 허용 |
| 표준근로계약서 | 128 | 128 | 1 | 회사명 | DOCX 허용 |
| 주간업무 | 13 | 13 | 0 | — | DOCX 허용 |
| 업무일지 | 14 | 13 | 1 | '업무일지'(제목) | DOCX 허용 |
| 주식양수도계약서 | 283 | 238 | 45 | 조항 제목 '(양도 대상과 매매대금)'·'(거래종결의 조건)' 등 | PDF 전용 |

- 원인(✅ `lib/renderers/docx/html-utils.ts:50-81,84-128`): 전용 빌더가 없는 양식은 `buildGenericHtmlTemplateDocxChildren`이 `<table>`과 `h1~h3·p`만 문단으로 옮기고 `div`·`span` 블록은 버린다. 휴가원·품의서·주간업무·회의록·MOU만 전용 빌더가 있다(✅ `docx/forms/index.ts`).
- ⚠️ 휴가원 결재란 라벨·재직증명서 회사 정보가 DOCX에서 빠지는 것은 이번 실측에서 처음 드러났다. 휴가원은 DOCX 허용 양식이므로 F2 결정 시 함께 판단한다(텍스트 누락이 실제 화면 누락인지 Word로 열어 눈검사 필요).

---

## 3. 사용자 스토리

1. **작성자로서**, 제목에 '근로계약서 검토'가 들어간 직접 작성 문서를 열고 받을 때, 내가 쓴 본문 그대로 보이길 원한다(빈 근로계약서 양식이 아니라). — F1
2. **작성자로서**, 빌트인 양식의 제목을 내 보고서 제목으로 바꿔도 미리보기·상세 페이지·다운로드가 같은 양식으로 보이길 원한다. — F1
3. **결재자로서**, 결재선 미리보기에서 본 단계 수와 실제 상신된 결재선 단계 수가 같길 원한다. — F1
4. **관리자로서**, 휴가원을 휴가 신청 연결 없이 일반 결재로 올리는 우회(양식명 바꿔치기)가 서버와 DB 모두에서 막히길 원한다. — F1
5. **작성자로서**, 표준근로계약서·주식양수도계약서의 금액·주소를 잘못 넣었을 때 문서를 다시 만들지 않고 입력값만 고쳐서, 미리보기와 받은 PDF 모두 새 값으로 나오길 원한다. — F3
6. **작성자로서**, 결재 중이거나 승인된 계약서의 입력값은 고칠 수 없길 원한다(증적 보존). — F3
7. **작성자로서**, 다운로드 포맷을 DOCX로 골랐으면 DOCX가 받아지고, 그 양식이 DOCX를 지원하지 않으면 선택지에 아예 없거나 이유가 보이길 원한다(PDF가 몰래 받아지지 않게). — F4

---

## 4. 기술 요구사항

### F1. 양식 판정 단일화

**F1-R1 단일 판정 함수(순수, 서버·클라이언트 공용)** — 신규 `src/lib/templates/resolve-document-template.ts`

```
resolveDocumentTemplate(doc: { title; templateId?; inputValues?/content }) →
  | { kind: 'builtin'; id; name; source: 'template_id' | 'stored-name' | 'legacy-title' | 'legacy-keys' }
  | { kind: 'custom'; templateId }                 // DB 템플릿
  | { kind: 'none'; reason: 'named-non-builtin' | 'no-inputs' | 'no-match' }
```

판정 순서(요구 규칙 + 반례 보강):
1. `templateId`가 빌트인 ID면 builtin, 그 밖의 값이면 custom(이름·제목 무시). — 현 `resolve-input-form.ts:46-48`과 동일.
2. `input_values`에 `__template_name` **키가 있고 값이 비어 있지 않으면 그 값만 신뢰**: 빌트인 7종 **정식 이름과 정확히 일치**(`builtin.ts`의 `*_TEMPLATE_NAME` 상수)할 때만 builtin, 아니면 `none/named-non-builtin`으로 확정(제목 폴백 금지). 부분일치 정규식을 쓰지 않는 이유: 저장값은 항상 정식 이름이고(§2.2), 부분일치는 '근로계약서 검토' 같은 값을 다시 양식으로 만든다.
3. 키가 **아예 없을 때만** 레거시 폴백. 단 **입력값이 있는 문서**(`readDocumentInputs(doc).hasInputs`)에 한한다 — 제목 → (주간업무) `work_rows`+`report_period` 키. 입력값이 없으면 `none/no-inputs`(업로드·라벨 문서가 제목만으로 양식이 되는 문제 차단, §2.1 #1).
4. 레거시 제목 폴백이 2종 이상에 걸리면 `none/no-match`(현 `ambiguous`와 같은 보수적 처리).

- `resolveBuiltinTemplateBundleByName`(`builtin.ts:139-152`)은 번들 조회기로만 남기고 "판정" 용도로 직접 부르지 않는다.
- 위치: 판정은 양식 정의(`builtin.ts`) 소유라 `lib/templates/`에 둔다. 클라이언트 번들 크기 영향은 설계에서 확인(⚠️ `builtin.ts`가 7개 양식 모듈 전체를 끌어온다 — 화면은 지금도 `resolve-input-form.ts`로 이미 import 중이라 증가분은 없을 가능성이 높음).

**F1-R2 소비처 교체** — §2.1 #1~#10, #14 전부를 F1-R1로 교체한다.
- `download-source.ts:164-171` → builtin일 때만 번들, `templateName` 확정. 서명 정책(`:179-197`)은 이 확정된 이름으로만 판단.
- `resolve-input-form.ts` → 판정부를 F1-R1 호출로 바꾸고, 이 파일은 "편집 대상 정책(F3)·필드·UI 플래그"만 담당(단일 책임).
- `use-server-rendered-preview.ts`·`document-viewer-modal.tsx`·`document-viewer-page-sections.tsx` → `BUILTIN_FORM_TITLE_RE` 삭제, `kind==='builtin'`으로 판정. `BUILTIN_FORM_TITLE_RE`는 빌트인 추가 체크리스트 6번 항목이므로, 제거 후 체크리스트가 한 곳 줄어든다(메모리 갱신은 구현 후).
- `weekly-report-document.ts` → `resolveDocumentTemplate(...).name === WEEKLY_REPORT_TEMPLATE_NAME` 래퍼로 축소(호출처·`WEEKLY_REPORT_CANDIDATE_FILTER` 유지).
- 결재: `approvals/route.ts:58,77`과 `approvals/preview/route.ts:38`을 공용 함수 `lib/approval/approval-template-rules.ts`(신규, 예: `requiresLeaveLinkage(doc)`, `approvalDepthFor(doc, templateDepth)`)로 모아 **미리보기와 상신이 같은 단계 수**를 쓰게 한다.
  - ⚠️ `회의록`은 빌트인이 아니다(`builtin.ts`에 없음). 현재 3단계 근거가 제목뿐이다. 운영 `templates`의 회의록 `approval_depth` 값을 조회해, 값이 있으면 그 값을 쓰고 제목 규칙은 제거, 없으면 설계에서 대장 확인 후 결정(지금 제거하면 회의록 결재가 2단계로 바뀌는 회귀).

**F1-R3 DB 판정 규칙(076)** — `supabase/migrations/076_document_template_resolution.sql`
- 공용 SQL 함수 `public.document_builtin_template_name(p_template_id, p_title, p_inputs jsonb) returns text`(immutable): TS F1-R1과 같은 순서(템플릿 ID null 조건 → `p_inputs ? '__template_name'`이면 그 값만 → 키 없고 입력값 있을 때만 제목). 세 함수가 같은 식을 반복하지 않게 한다.
- `submit_document_approval`: `doc.title ~ '휴가원'` → `document_builtin_template_name(...) = '휴가원'`. **070이 함수 본문 md5 preflight로 드리프트를 거부하는 패턴**(✅ `070:3-20`)을 따라 076도 070 본문 해시를 기대값으로 검사한 뒤 `create or replace`한다.
- `leave_write`·`leave_approval_sync`(066): 같은 식으로 맞출지 설계에서 결정. 권고는 **함께 맞춤**(같은 원인을 공유하는 대칭 경로 — 상신만 바꾸고 휴가 연결 판정을 제목에 두면 '휴가원' 제목 직접 작성 문서가 휴가 문서로 연결될 수 있음). 단 066 변경은 휴가 결재 회귀 시험(연결·승인·반려) 필수.
- 제약: `create or replace`만, DROP 없음, 운영 DDL은 대장이 SQL Editor로 실행. 트리거 생성은 `create or replace trigger`(PG14+) — ⚠️ 운영 PG 버전 미확인, 적용 전 `select version()`.

**F1-R4 옛 문서 보정(데이터 마이그레이션) 판단** — **권고: 이번엔 하지 않는다.**
- 근거: ① F1-R1의 "키 없을 때만 + 입력값 있을 때만" 폴백이 옛 12건(주간업무 11·품의서 1)을 지금과 같게 판정한다. ② 보정 대상 중 결재 잠금 문서는 052가 사용자 세션만 막으므로(✅ `052:21-23`) 마이그레이션(postgres 권한)은 통과하지만, **승인된 결재 증적 행의 `input_values`를 사후 변경**하게 된다. ③ 휴가 연결 문서는 `leave_document_lock`이 `input_values` 변경을 막는다(✅ `059:91-93`) — 보정 SQL이 일부 행에서 실패할 수 있다.
- 보정을 하면 얻는 것: 레거시 제목 폴백 자체를 지울 수 있다(판정 규칙이 더 단순). 이 이득이 필요해지면 후속으로 "초안 문서만 보정 + 잠금 문서는 폴백 유지"를 검토.
- ⚠️ 전제 확인(설계 단계, 읽기 전용 SQL): 옛 12건이 모두 `input_values`를 갖는지(`input_values is not null and not (input_values ? '__template_name')`), 상태 분포(draft/approved 등), 제목 폴백 결과가 현재 판정과 같은지 건별 눈검사. 입력값이 없는 건이 있으면 F1-R1 3번(입력값 필수)이 그 문서를 텍스트 렌더로 바꾸는 회귀이므로 재판단.

**F1-R5 `__template_name` 서버 소유화(위조 차단, F1 회귀 방지 필수)**
- 앱: PATCH `/api/documents/[id]`가 `input_values`를 교체할 때 `__template_name`은 **DB 현재값으로 덮어쓴다**(현재값이 없으면 클라이언트가 새로 넣은 키도 제거). 같은 처리를 공용 함수(`embedded-inputs.ts`에 `preserveServerOwnedInputs(prev, next)`)로 두고, 입력값이 바뀌는 다른 서버 경로(`apply-comments` 등 `splitInputsContent` 사용처 전수)도 같은 함수를 쓴다.
- DB(076): 054 `protect_storage_path_columns` 패턴(✅)대로, 사용자 세션(`auth.uid() is not null`) UPDATE 시 `new.input_values->'__template_name'`을 `old` 값으로 되돌리는(또는 거부하는) BEFORE UPDATE 트리거. **059 동기화 트리거 뒤에 실행되도록 이름 정렬**(PG는 같은 시점 트리거를 이름순 실행 — `documents_sync_input_values`보다 뒤인 `trg_...` 접두사). INSERT 시 사용자 세션이 넣는 `__template_name`도 제거할지는 설계에서 결정(⚠️ 생성은 서버 경로인데, 사용자 세션 INSERT가 실제로 있는지 `supabase.from('documents').insert` 호출처 확인 필요 — `app/api/documents/route.ts:271`은 사용자 세션 클라이언트).

### F3. 생성 후 입력값 편집 확대

- **F3-R1** 편집 대상에 `standard-labor-contract`·`share-transfer` 추가(`resolve-input-form.ts`의 `InputFormKind`·정책 표). 판정은 F1-R1을 쓴다.
- **F3-R2 미리보기**: `inline-render.ts`의 `renderLatestInputForm`이 6종 모두 처리. 서명 정책은 현재와 같게 — 근로계약서는 회사 직인(`isCompanyIssuedTemplateName`), 주식양수도는 서명·직인 없음(`download-source.ts:190`에서 이미 비움). 파생값(총액·한글 금액)은 `template-render-data.ts` 공용 함수만 사용(체크리스트 함정 — 중복 구현 금지).
- **F3-R3 다운로드가 새 입력값으로 렌더**: 권고안 = **빌트인 양식 문서(F1 builtin)는 저장 파일(storage_path)을 다운로드에 쓰지 않고 항상 입력값으로 재렌더**한다(`serveStoredFile`을 builtin에서 건너뜀). 이유: 저장 파일은 생성 시점 스냅샷이라 편집 후 낡는다(§2.3). 재렌더는 PDF 경로에서 이미 기본 동작이다(`:156-158`).
  - 탈락안 A "편집 저장 시 storage_path 재생성": PATCH가 PDF 변환(puppeteer, `maxDuration` 60초)을 동기로 해야 하고, 옛 blob 삭제·실패 시 불일치(파일과 입력값이 서로 다른 시점) 수명주기가 새로 생긴다. 같은 결과를 더 큰 비용·위험으로 얻는 안.
  - 탈락안 B "편집 후 storage_path를 null로": 서버가 service role로 컬럼을 비우고 blob을 지워야 하며(054), 버전 스냅샷이 부모 storage_path를 빌려 쓰는 경로(`download-source.ts:95-111`)와 얽힌다.
  - ⚠️ 권고안의 성능 영향: 빌트인 다운로드마다 PDF 변환이 돈다. 현재도 `format=pdf`·본문 50자 초과면 이미 재렌더하므로 증가분은 "본문 50자 이하 빌트인 문서"와 DOCX뿐일 가능성이 높다. 빌트인 문서 본문 길이 분포는 설계에서 운영 읽기 전용 SQL로 확인.
  - 고아 blob: 권고안은 storage_path를 남기므로 삭제 경로(`delete_document_chain`이 storage_path 반환 → 앱이 blob 삭제, ✅ `070:100-101`)는 그대로 유효하다.
- **F3-R4 잠금 유지**: 앱 `userDocumentUpdateViolation` + DB 052 + `leave_document_lock` 그대로. 편집 버튼은 초안에서만. 결재 잠금 문서에 PATCH → 409 회귀 테스트 추가.
- **F3-R5 서버 입력 검증**: 현재 PATCH는 `validateDocumentUpdate`로 형태만 본다. 입력값 편집 저장 시 필수 필드·형식(`integer`·`currency`·`phone`) 검증을 서버에서도 하는지 ⚠️ 미확인 — 화면(`getInputValidationState`)만이라면 공용 검증 함수를 서버 PATCH에도 적용(5대 원칙 3). 범위가 커지면 대장 확인.

### F4. 다운로드 포맷 일관화

- **F4-R1 허용 포맷 단일 함수** — `lib/templates/output-format-rules.ts`에 `allowedDownloadFormats(resolved)` 추가. 화면(뷰어 선택지)·서버(다운로드 라우트)·생성(`document-output-formats.ts`)이 같은 함수를 쓴다.
  - 권고 규칙: PDF 전용 양식(재직증명서·주식양수도) = `['pdf']` / 그 밖의 빌트인 = `['pdf','docx']` / 제안서 = `['pdf']`(현행) / 비빌트인 = 현행 `['docx','hwpx','pdf']`.
  - 빌트인 HWPX 제외 근거: 다운로드 HWPX는 번들 없이 본문만 렌더해 양식이 없다(✅ `download-render.ts:269-271`). ⚠️ **행동 변경**이다 — 운영에서 빌트인 문서를 HWPX로 받는 사용이 있는지(audit_logs `document.download`에 포맷이 남는지 포함) 설계에서 확인 후 대장 승인.
- **F4-R2 서버 동작**: 요청 포맷이 허용 목록에 없으면 **400 + 사유**("이 양식은 PDF로만 받을 수 있습니다") — 몰래 다른 포맷으로 주지 않는다. 허용 포맷이면 그 포맷으로 렌더. 형식 미지정이면 `output_format` → 허용 목록 첫 값.
- **F4-R3 저장 파일 서빙 규칙**: 비빌트인 문서도 "저장 파일 확장자 ≠ 요청 포맷"이면 저장 파일을 주지 않고 content 재렌더로 넘긴다(현재 `:159-173`의 포맷 무시 버그를 비빌트인에도 고침). 업로드 원본처럼 재렌더할 content가 없는 경우는 원본 포맷만 허용 목록으로 둔다(⚠️ 파일 기반 문서 판정 `isFileBased` 기준을 설계에서 확인).
- **F4-R4 화면**: `document-viewer-modal.tsx:143`의 선택지를 F4-R1 결과로. 현재 선택된 포맷이 허용 목록에 없으면 첫 허용 포맷으로 보정(`use-documents-page`의 `downloadFormat` 상태).

### F2. HTML→DOCX 변환 — 평가와 결정

- 근본 수정안: `buildGenericHtmlTemplateDocxChildren`이 블록 `div`(조항 제목·안내 상자)·`grid`(서명란 2열)를 문단/표로 옮기도록 확장.
- 회귀 범위: 이 함수는 전용 빌더가 없는 모든 html-template 양식이 공유한다 — 빌트인 중 재직증명서·표준근로계약서·업무일지·주식양수도와 **같은 경로를 타는 DB 템플릿 전부**(⚠️ 운영 `templates` 중 html-template 수 미확인). 기존 DOCX 허용 양식에서 지금 잘 나오는 표준근로계약서(누락 1어절)가 바뀔 위험이 가장 크다.
- **권고: 이번엔 PDF 전용 유지(F2 구현 보류)**. 근거: ① 주식양수도 DOCX 손실 45어절은 레이아웃 재현 문제라 div 텍스트 추출만으로는 조항 번호·서명란 배치가 복원되지 않는다(Word 눈검사 필요). ② 공용 변환기 변경은 DB 템플릿까지 회귀 범위가 넓다. ③ F4로 PDF 전용 양식이 화면·서버 모두에서 DOCX를 노출하지 않게 되면 사용자 피해 경로가 닫힌다.
- 이번에 같이 할 것: §2.5에서 새로 드러난 **휴가원 DOCX 결재란 라벨 누락(3어절)** 을 Word로 열어 눈검사 → 실제 누락이면 F4 규칙에서 휴가원 DOCX 허용 여부를 대장과 결정(전용 빌더 `docx/forms/leave.ts` 수정은 별건).

### 공통 요구사항

- **500줄 제한**: `download-render.ts` 317줄·`document-viewer-modal.tsx` 356줄·`document-viewer-page-sections.tsx` 408줄(✅ `wc -l`). page-sections는 이미 400줄 초과 — 수정이 순증이면 분리 먼저 보고. `download-render.ts`는 F3-R3·F4-R3 분기 추가로 늘어날 수 있어 포맷 결정을 `download-format.ts`로 빼는 방향. `scripts/check-file-length.mjs` 통과.
- **CSRF**: 상태 변경 라우트(PATCH documents·POST approvals)는 기존 `withMutation`을 유지. 새 변이 라우트는 만들지 않는다. `scripts/check-csrf-guard.mjs` 통과.
- **테스트(`npm test` = `tsx --test`)** — 모두 수정을 빼면 실패해야 한다:
  - F1: `__template_name='직접 작성 문서'` + 제목 '표준근로계약서 검토' → `none`(현 download-source 로직이면 builtin으로 판정되어 실패). 키 없음 + 입력값 없음 + 제목 '근로계약서' → `none`. 키 없음 + `work_rows`·`report_period` → 주간업무. 정식 이름 외 값('근로계약서 초안') → `none`.
  - F1-R5: PATCH에 `__template_name` 바꾼 주석 → 저장된 값 유지(서버 보존 함수 단위 테스트).
  - 결재: 미리보기 depth == 상신 depth(같은 함수) 테스트. 휴가원 제목 직접 작성 문서는 휴가 연결 요구 안 함.
  - F3: 근로계약서·주식양수도가 `resolveDocumentInputForm` ok. 잠금 상태 입력값 변경 → violation.
  - F4: PDF 전용 양식 `format=docx` → 거부, 비빌트인 저장 PDF에 `format=docx` → 저장 파일 서빙 안 함(재렌더 분기 선택 함수 단위 테스트).
- **회귀 비교 스크립트(신규)**: `scripts/compare-builtin-renders.mjs`(이름 가안) — 빌트인 7종 × {PDF(HTML), DOCX} × {빈 입력, 샘플 입력}을 변경 전후로 렌더해 HTML 정규화 diff·DOCX 텍스트 어절 diff를 출력. 기준선은 구현 착수 직전 커밋에서 생성. ✅ 현재 저장소에 이 스크립트는 없다(`scripts/` 확인). §2.5 실측 방법을 그대로 쓴다.
- **DB 076 검증(커밋까지)**: 로컬/preview DB가 있으면 적용·롤백 시험(트리거 순서, 052·059·054·`leave_document_lock`과 공존, 휴가 결재 전 흐름). 없으면 SQL 리뷰 + 대장 SQL Editor 실행 후 운영 실화면 확인을 배포 단계 체크리스트로 남긴다.
- **교차검증(반증)**: 구현 후 독립 리뷰 에이전트에 "판정 우회·위조·대칭 경로 누락"을 깨라고 요청(특히 F1-R5 트리거 순서, F4 400 거부가 기존 다운로드 링크(버전 목록·검색 결과 — 형식 미지정 호출)를 깨지 않는지).

---

## 5. 우선순위와 순서

| 순위 | 항목 | 이유 |
| --- | --- | --- |
| P0 | F1-R1·R2(판정 함수 + 서버·화면 소비처) | 오판으로 빈 양식 PDF·서명 정책 오적용이 지금 운영에서 일어날 수 있는 결함. F3·F4가 이 판정 위에 선다 |
| P0 | F1-R5(`__template_name` 서버 소유화, 앱+076 트리거) | F1 규칙 변경이 만드는 휴가원 우회 회귀를 막는 필수 짝. F1과 같은 커밋 단위로 묶는다 |
| P1 | F1-R3(076 DB 함수: 상신·휴가 연결) + 결재 depth 공용화 | 결재 판정 대칭 경로. 운영 DDL은 대장 실행이라 앱 변경과 배포 순서 조율 필요(앱이 먼저 나가도 현행 DB 규칙과 충돌하지 않게 설계) |
| P1 | F4(허용 포맷 단일 함수 + 서버 거부 + 화면) | 잘못된 포맷 응답은 현재 결함. F3-R3(빌트인 재렌더)과 같은 파일을 건드리므로 F3과 함께 |
| P2 | F3(근로계약서·주식양수도 편집) | 신규 기능. F1·F4 이후에 해야 저장 파일 낡음 문제가 없다 |
| P3 | F2 | 이번엔 평가·결정만(PDF 전용 유지). 휴가원 DOCX 결재란 눈검사 결과에 따라 후속 |
| — | F1-R4 옛 문서 보정 | 권고: 하지 않음(폴백 유지). 전제 SQL 확인 결과로만 재판단 |

구현 순서: 회귀 비교 기준선 생성 → F1(R1·R2·R5 앱) → 076 SQL(R3·R5 DB) → F4 → F3 → 비교 스크립트·테스트·lint·build → 독립 리뷰 → 커밋.

---

## 6. 설계 단계로 넘기는 미검증 전제 (⚠️ — 확인 방법 포함)

| # | 전제 | 영향 | 확인 방법 |
| --- | --- | --- | --- |
| 1 | 옛 12건 모두 `input_values` 보유 | F1-R1 3번(입력값 필수)이 옛 문서를 텍스트 렌더로 바꾸는지 | 운영 읽기 전용 SQL(대장 실행 또는 서비스 키 로컬 조회) + 건별 눈검사 |
| 2 | 운영 `__template_name` 값 분포(정식 7종·'문서'·'직접 작성 문서' 외 값 존재 여부) | F1-R1 2번 "정식 이름 정확 일치"가 기존 문서를 떨어뜨리는지 | `select input_values->>'__template_name', count(*) ... group by 1` |
| 3 | 회의록 템플릿 `approval_depth` | 제목 규칙 제거 시 결재 단계 회귀 | `select name, approval_depth from templates where name ~ '회의록'` |
| 4 | 운영 PG 버전(`create or replace trigger`) | 076 문법 | `select version()` |
| 5 | 빌트인 문서를 HWPX로 받는 실사용 | F4 HWPX 제외 행동 변경 | audit_logs 다운로드 기록 포맷 필드 유무 확인 |
| 6 | 빌트인 문서 본문 길이(50자 이하 비율) | F3-R3 재렌더 증가분 | 운영 읽기 전용 SQL |
| 7 | 서버 PATCH에 입력값 필수·형식 검증 유무 | F3-R5 범위 | `validateDocumentUpdate` 코드 확인 |
| 8 | 사용자 세션 INSERT 경로의 `__template_name` | F1-R5 INSERT 처리 | `app/api/documents/route.ts` POST 흐름 확인 |
| 9 | 휴가원 DOCX 결재란 라벨 실제 누락 | F2·F4 휴가원 DOCX 허용 | 로컬 DOCX를 Word로 열어 눈검사 |

## 7. 범위 밖

- HTML→DOCX 변환기 근본 개선(F2 구현), 휴가원 DOCX 전용 빌더 수정
- 빌트인 template_id FK 구조 자체 변경(빌트인을 DB `templates` 행으로 등록) — 근본적이지만 생성·목록·다운로드·결재 전체를 바꾸는 별건. 이번 단일 판정 함수가 그 전환 시 한 곳만 바꾸면 되도록 만든다
- 배포·운영 DDL 실행(커밋까지만)
