# template-engine-1130 프론트엔드 교차검수 (codex 대체 검수)

> **대상**: `feat/1130-backlog` 미커밋 변경 중 프론트 파일(`src/components/documents/*`, `src/app/(app)/documents/page.tsx`, 신규 `use-download-formats.ts`)
> **기준**: 설계서 `docs/02-design/features/template-engine-1130.design.md` §1.2·§2.6·§2.7·§3.1·§3.2·§4 단계 9~11, 플랫폼 5대 원칙
> **검수일**: 2026-11-30 / **검수자**: 크로미(codex 대신 — 반례 중심)
> **표기**: ✅ 코드로 직접 확인 / ⚠️ 가능성(운영 데이터·실화면 확인 필요) / 확인 못 함은 따로 적음

## 0. 실행한 검증

| 항목 | 결과 |
| --- | --- |
| `npx tsc --noEmit` | ✅ 오류 0건 |
| `tsx --test src/lib/documents/** src/lib/templates/**` | ✅ 93/93 통과 (lib만 대상. 프론트 훅·컴포넌트 테스트는 없음) |
| 서버·화면 판단 재료 대조 | ✅ `use-download-formats.ts:21-31` ↔ `download-source.ts` `downloadFactsOf` (아래 §3) |
| 다운로드 호출처 전수 | ✅ `use-document-viewer-actions.ts:189,214`, `use-generated-file-download.ts:38,85`, `lib/documents/download-document.ts:42`, `documents/[id]/page.tsx:81`, `use-server-rendered-preview.ts:61` |
| 운영 실화면 | ❌ 확인 못 함(로컬 미리보기 자동 실행 금지 규칙, 로그인 필요). §5에 대장 확인 항목 |

---

## 1. 지적 사항

### [HIGH-1] 옛 버전 다운로드가 항상 `format=docx`로 나가 PDF 전용·xlsx/pptx 문서에서 400

- **위치**: `src/app/(app)/documents/page.tsx:196` → `src/components/documents/use-document-viewer-actions.ts:182` → `src/components/documents/use-download-formats.ts:41-44`
- **문제**: 버전 패널에서 목록에 없는 문서(최신이 아닌 옛 버전 — 목록 API는 루트별 최신만 내려줌, ✅ `api/documents/route.ts` `latestRowsByRoot`)를 받으면 `{ id, title, template: '', … }`처럼 **`content`·`templateId`·`storageExt`·`outputFormat`이 없는 가짜 항목**으로 `handleDownload`를 부른다. `pickDownloadFormat`은 이 항목을 `resolveDocumentTemplate` → `none/no-inputs`로 판정해 허용 목록을 일반 문서용 `['docx','hwpx','pdf']`로 보고 `docx`를 **명시적으로** 보낸다.
  - 재직증명서·주식양수도계약서(서버 허용 `['pdf']`)의 옛 버전 → 서버 P3 `format_not_allowed` 400.
  - 저장 파일이 xlsx·pptx인 문서의 옛 버전(서버 허용 `[xlsx]`/`[pptx]`) → 400.
  - 변경 전에는 같은 경로가 `downloadFormat` 상태(`'docx'`)로 받아졌다(형식은 틀렸어도 파일은 내려받아졌음) → **회귀**.
- **설계 위반**: 설계 §2.7 P4는 "형식 미지정 → 거부하지 않음 — 버전 목록·검색 결과 호출 호환"을 전제로 한다. 그런데 화면은 판단 재료를 모를 때도 형식을 지정해 이 호환 장치를 우회한다.
- **수정 제안**: 판단 재료를 모르는 호출은 형식을 보내지 않아 서버 P4(문서 기본 포맷)에 맡긴다. 가장 효율적인 안은 버전 패널의 폴백 경로를 이미 있는 단일 경로 `downloadDocumentFile`(`lib/documents/download-document.ts:38` — 주석상 "문서 상세·버전 목록·검색 결과가 함께 쓰는 단일 경로", 형식 미지정 + 응답 기반 확장자)로 바꾸는 것이다. 대안으로 `pickDownloadFormat`이 `content === undefined`이면 `null`을 돌려주고 `handleDownload`가 `format` 파라미터를 빼는 방법이 있지만, 다운로드 구현이 두 벌로 남는다.
- **테스트**: "content 없는 항목 + 서버 허용 `['pdf']`" 사례가 수정을 빼면 실패해야 한다(현재 프론트 테스트 0건 — LOW-6).

### [HIGH-2] 뷰어의 "초안 저장"·"완료 문서로 전환" 게이트가 서버보다 엄격 — 입력값을 건드리지 않은 문서도 막음

- **위치**: `src/components/documents/document-input-editor.tsx:59-77` (`getInputValidationState`) → `document-viewer-modal.tsx:134-139` → `document-viewer-footer.tsx:65,82` (`disabled={… || !inputValid}`)
- **문제**: 화면 게이트는 **항상** `validateDocumentInputs` 전체 결과(필수 + 형식 + select/checkbox + 길이 + 키 개수)로 판정한다. 서버 PATCH는 **입력값이 바뀐 경우에만** 검증한다(✅ `api/documents/[id]/route.ts` `inputsViolation` 첫 줄 `if (prev && sameInputs(prev, next)) return null`). 설계 §3.2-4도 "입력값이 바뀌지 않은 본문·제목 저장은 검증하지 않는다 — 기존 미완성 문서의 본문 저장이 막히는 회귀 방지"라고 정했다.
  - 이번 변경으로 편집 대상이 4종 → 6종으로 늘었다(✅ `git show HEAD:…/resolve-input-form.ts:9` 4종, 현재 `:11-13` 6종). 표준근로계약서(필수 9칸)·주식양수도계약서(필수 10칸)의 **기존 초안** 중 필수 칸이 빈 문서는 지금까지 게이트 대상이 아니었는데, 이제 본문만 고쳐도 "초안 저장"·"완료 문서로 전환"이 비활성화된다.
  - 기존 4종도 새 형식 규칙(금액·정수·전화·select·checkbox·키 개수)이 추가돼, 형식에 안 맞는 옛 값이 하나라도 있으면 같은 증상.
  - 결과: 서버는 허용하는 저장을 화면이 막는다(화면·서버 규칙 불일치).
- **수정 제안**: 화면 게이트도 서버와 같은 조건을 쓴다 — `viewDoc`의 저장된 입력값과 `editContent`의 입력값이 같으면 검증하지 않는다(`valid:true`). 비교는 서버의 `sameInputs`를 lib(`embedded-inputs.ts` 등)로 올려 서버·화면이 함께 쓰게 해 중복 구현을 피한다. "입력값 저장" 버튼(`DocumentInputEditor` 안의 `canSave`)은 입력값을 바꾸는 경로이므로 지금처럼 전체 검증 유지.
- ⚠️ **실데이터 영향 범위 미확인**: 6종 초안 중 필수 누락·형식 위반 건수는 운영 DB로만 알 수 있다(§5 SQL 예시).

### [MED-1] 화면에 보이는 값과 검증하는 값이 다름 — "형식 오류"인데 칸에는 정상 숫자가 보임

- **위치**: `src/components/documents/TemplateFieldInput.tsx:85-87,103` (표시) ↔ `src/lib/documents/input-validation.ts:43-46` (검증) ↔ `document-input-editor.tsx:186-188` (문구)
- **문제**: 금액·정수 칸은 저장값에서 숫자만 뽑아 `toLocaleString`으로, 전화 칸은 `formatPhoneNumber`로 **정규화해서 보여준다**. 검증은 **원래 저장값**에 정규식을 건다. 저장값이 `3,000,000원`·`010 1234 5678`처럼 들어와 있으면(옛 데이터·AI 자동채움 경로) 칸에는 `3,000,000`·`010-1234-5678`이 보이는데 "임금액(형식 오류)"가 뜨고, 사용자는 무엇을 고쳐야 할지 알 수 없다(다시 타이핑해야 숫자만 저장됨).
- ⚠️ 이런 저장값이 실제로 있는지는 확인 못 함(운영 데이터 필요. `useFieldExtraction` 결과가 숫자만 넣는지도 미확인).
- **수정 제안**: 근본 위치는 값이 들어오는 경계다. ① 검증 전에 입력폼과 같은 정규화(숫자만 추출)를 lib 한 곳에서 적용하거나, ② 편집기를 열 때 형식 필드 값을 정규화해 상태에 넣는다. 두 경우 모두 화면·서버가 같은 정규화 함수를 써야 한다. 표시만 고치는 안은 서버 400과 다시 어긋나므로 탈락.

### [MED-2] 숨겨진 조건부 필드와 "입력값 개수" 위반은 사용자가 고칠 수 없는데도 저장을 막음

- **위치**: `src/lib/documents/input-validation.ts:62-67` (형식 검증은 `visible` 여부와 무관), `:77-80` (`__keys` 길이 위반) → `document-input-editor.tsx:114-116` (`formatErrorLabels`)
- **문제**:
  - `showWhen`으로 숨겨진 칸(✅ 근로계약서 `employment_period_start/end`, `standard-labor-contract.ts:13-14`)은 필수 검사는 건너뛰지만 형식 검사는 그대로 한다. 지금 형식 칸 중 조건부 칸은 없어 **잠재 결함**이지만, 숨은 칸의 오류는 화면에서 고칠 방법이 없다.
  - 키 개수 초과(`label: '입력값 개수'`)는 "입력값 개수(형식 오류)"로 표시되는데 편집기에서 키를 지울 수단이 없다 → 저장 영구 불가.
- **수정 제안**: 숨은 칸은 형식 검증도 건너뛰거나(서버도 같은 lib이므로 한 곳 수정), 화면에서 "고칠 수 없는 오류"는 다른 문구로 분리한다. 키 개수 규칙은 HIGH-2 수정(입력값 불변이면 검증 안 함)으로 기존 문서는 풀리지만, 새로 편집할 때도 막히므로 상한을 넘는 기존 문서 수를 운영에서 먼저 확인한다(⚠️).

### [MED-3] 생성 직후 다운로드 경로는 400 사유를 버림 (대칭 경로 누락)

- **위치**: `src/components/documents/use-generated-file-download.ts:42,79,86,90-91`
- **문제**: 설계 §4 단계 11은 "400 응답이면 서버 `error` 문구를 토스트로"인데, 이번 변경은 `handleDownload`(`use-document-viewer-actions.ts:8-14`)에만 적용됐다. 새 문서 생성 결과 화면의 다운로드는 `format=${outputFormat}`을 그대로 보내고 실패 시 일반 문구("다운로드에 실패했습니다.")만 보인다. 생성 화면 허용 포맷(`document-output-formats.ts:17-29`, 예: 템플릿 파일 없는 문서 `['docx','pdf','xlsx','pptx']`)과 다운로드 허용 포맷(§2.6, 저장 파일 없는 일반 문서 `['docx','hwpx','pdf']`)이 **다른 규칙**이라, 저장 파일 없이 xlsx/pptx를 고른 경우 서버 400이 날 수 있다(⚠️ 생성 시 저장 파일이 항상 만들어지는지는 확인 못 함).
- **수정 제안**: `downloadErrorMessage`를 `use-document-viewer-actions.ts` 안 지역 함수에서 `lib`(예: `lib/documents/download-document.ts`)로 옮겨 세 다운로드 경로(뷰어·생성 직후·`downloadDocumentFile`)가 함께 쓴다. `downloadDocumentFile:43`의 `'다운로드 실패'`도 같은 함수로.

### [MED-4] 목록 렌더마다 모든 문서의 입력값 JSON을 다시 파싱

- **위치**: `src/components/documents/documents-list-section.tsx:25-27,147` (`downloadLabel` → `pickDownloadFormat` → `readDocumentInputs` 2회: `use-download-formats.ts:23,25`)
- **문제**: 목록 행마다, 렌더마다 `readDocumentInputs`가 주석 JSON을 **두 번**(facts 계산 + `resolveDocumentTemplate` 내부) 파싱한다. 목록은 페이지네이션 없이 전체 최신 문서를 그리고(⚠️ `loadDocs`의 limit 여부는 확인 못 함), 선택 체크·탭 전환·검색 입력마다 다시 렌더된다. 주간업무 `work_rows`처럼 큰 주석이 많으면 비용이 커진다(규모 ×100 관점).
- 같은 이유로 `useDownloadFormats(viewDoc)`(`use-documents-page.ts:142`)도 뷰어에서 **키 입력마다**(`editContent`가 같은 훅의 상태) 재계산되고 `downloadFormatOptions` 배열이 매번 새로 만들어진다.
- **수정 제안**: 목록은 `filteredDocs` `useMemo` 안에서 `doc.id → 라벨` 맵을 함께 만들고, `useDownloadFormats`는 `useMemo([viewDoc])`로 감싼다. `downloadFactsOf`는 `readDocumentInputs` 결과를 `resolveDocumentTemplate`에 재사용할 수 없으니(시그니처상 doc을 받음) 파싱 1회로 줄이려면 `resolveDocumentTemplate`이 미리 읽은 입력값을 받는 오버로드가 필요 — 이건 BE lib 변경이라 선택 사항.

### [LOW-1] 네트워크 오류 원문(영문)이 토스트로 노출

- **위치**: `src/components/documents/use-document-viewer-actions.ts:218-220`
- **문제**: `catch (e)`가 모든 `Error`의 `message`를 그대로 보여준다. 서버 사유뿐 아니라 `fetch` 실패(`TypeError: Failed to fetch`)·`res.blob()` 오류도 영문 원문이 토스트에 뜬다.
- **수정 제안**: 서버 사유만 전용 오류 클래스(예: `DownloadRejectedError`)로 던지고, 그 밖은 기존 일반 문구로.

### [LOW-2] 형식 오류가 "필수 입력값을 완성해야 합니다"로 안내됨

- **위치**: `document-input-editor.tsx:71-76` → `document-viewer-modal.tsx:137-139`
- **문제**: `missingLabels`에 형식 오류(`…(형식 오류)`)·손상 데이터까지 합쳐, 버튼 툴팁이 "필수 입력값을 완성해야 합니다: 임금액(형식 오류)"가 된다.
- **수정 제안**: `getInputValidationState`가 `missingLabels`와 `formatErrors`를 나눠 돌려주고 모달이 문구를 조합. (편집기 하단 문구 `:180-193`는 이미 분리돼 있음 — 같은 기준으로.)

### [LOW-3] 접근성 — 오류 문구 알림·포맷 선택 라벨

- **위치**: `document-input-editor.tsx:180-193`, `document-viewer-footer.tsx:89-91`
- **문제**: 새 형식 오류 문구(`<p className="text-xs text-danger">`)가 `role="alert"`/`aria-live`가 없어 스크린리더에 알려지지 않고, 어떤 칸이 틀렸는지 `aria-invalid`로 연결되지 않는다. 포맷 `<select>`에 `aria-label`이 없고, 이제 허용 포맷이 1개(`['pdf']`)인 문서가 생기는데 선택지 1개짜리 드롭다운이 그대로 보인다. (기존 패턴과 같은 수준이라 이번 회귀는 아님.)
- **수정 제안**: 오류 묶음에 `role="alert"`, select에 `aria-label="다운로드 형식"`, 허용 포맷 1개면 select 대신 고정 라벨.

### [LOW-4] 목록 라벨 동작 변경 — "다운로드" → 포맷명, 빌트인 기본이 DOCX → PDF

- **위치**: `documents-list-section.tsx:24-27`, `use-download-formats.ts:34-38`
- **문제(의도 확인 필요)**: `output_format`이 없는 빌트인(예: 휴가원·품의서) 문서는 목록에서 예전엔 DOCX로 받아졌으나 이제 PDF(인쇄 창)로 열린다. 설계 §2.6 "앞이 기본" 규칙의 결과라 설계와는 일치하지만 사용자 체감 변화라 릴리스 노트·대장 확인 대상.

### [LOW-5] 화면 `storageExt`는 서버의 경로 허용 검사를 거치지 않음

- **위치**: `api/documents/route.ts` 목록 `storageExt: storageExtOf(d.storage_path)` ↔ 서버 `download-source.ts` `downloadFactsOf`(`checkRowStoragePath` 통과 시에만)
- **문제**: 허용되지 않은 저장 경로(위조 행)면 화면은 저장 파일 있음, 서버는 없음으로 본다 → 선택지 불일치 가능. 위조 행에서만 생기므로 실영향은 작다.
- **수정 제안**: 목록 API에서도 같은 검사를 거친 값만 내려준다(BE 범위).

### [LOW-6] 프론트 포맷 규칙 테스트 부재

- **위치**: `src/components/documents/use-download-formats.ts` 전체
- **문제**: `pickDownloadFormat`·`resolveDocumentDownloadFormats`는 순수 함수인데 테스트가 없다. HIGH-1(판단 재료 없는 항목)과 MOU 레거시 폴백(`:18,36`), 선택값의 문서별 격리(`:50-57`)가 회귀 감지 없이 남는다. 순수 함수 두 개는 훅 파일이 아니라 `lib/documents/`(또는 `lib/templates/`)로 옮기면 서버 `downloadFactsOf`와 **같은 facts 생성 함수**를 공유할 수 있어(현재 `isLabelContent` 식이 두 곳에 복붙, ✅ `use-download-formats.ts:29` ↔ `download-source.ts` `downloadFactsOf`) 중복도 없어진다.
- **수정 제안**: facts 생성(`{ content, templateId, template, storageExt } → DownloadFormatFacts`)을 lib 하나로 합치고 서버·화면이 함께 쓴다. 테스트: PDF 전용 빌트인 → `['pdf']`, content 없음 → (HIGH-1 수정안 기준) 형식 미지정, MOU 레거시 → pdf.

---

## 2. 설계 스펙 일치 점검

| 설계 항목 | 결과 | 근거 |
| --- | --- | --- |
| 단계 9: `BUILTIN_FORM_TITLE_RE` 삭제, 판정 함수 사용 | ✅ | `use-server-rendered-preview.ts:42-46`, `document-viewer-modal.tsx:115-118`, `document-viewer-page-sections.tsx:283`. 저장소 전체에 `BUILTIN_FORM_TITLE_RE` 참조 0건(diff 기준) |
| 단계 9: page-sections 순증 0 | ✅ | 408줄 유지(변경 전 408) — 단 400 초과 상태는 그대로(분리 필요, 기존 부채) |
| modal 줄 수 ≤356 | ✅ | 352줄 |
| 단계 10: 편집기가 lib 검증 사용 | ✅ 동작 / ❌ 조건 불일치 | lib 호출은 맞으나 저장·완료 게이트 조건이 §3.2-4와 다름 → HIGH-2 |
| 단계 11: `use-download-formats.ts` + 선택지 | ✅ | `document-viewer-modal.tsx:324`, `page.tsx:77` |
| 단계 11: N-16(선택 포맷 무시) 수정 | ✅ | `use-document-viewer-actions.ts:182` `pickDownloadFormat(doc, format)` — 허용 목록 안이면 사용자 선택 우선 |
| 단계 11: `use-documents-page` 보정 이관 | ✅ | 제안서 effect 삭제, 파생 상태로 대체(`use-documents-page.ts:140-143`) — effect 내 setState 제거는 개선 |
| 단계 11: 400이면 서버 문구 토스트 | 부분 | 뷰어 경로만. 생성 직후·`downloadDocumentFile` 경로 누락 → MED-3 |
| §3.4 목록 `storageExt`(경로 비노출) | ✅ | `page-types.ts:16-17`, 목록 API는 확장자만 |
| §2.6 규칙을 화면이 서버와 같은 facts로 계산 | ✅(정상 항목) / ❌(가짜 항목) | facts 식은 서버와 같음. 단 판단 재료 없는 항목에서 어긋남 → HIGH-1 |
| §2.7 P4 "형식 미지정 호환" | ❌ | 화면은 항상 형식을 지정 → HIGH-1 |

## 3. 서버·화면 판정 일치 대조 (반례 탐색 결과)

| 재료 | 화면 (`use-download-formats.ts`) | 서버 (`download-source.ts` `downloadFactsOf`) | 판정 |
| --- | --- | --- | --- |
| resolved | `resolveDocumentTemplate({title, template_id, content(주석 합성)})` | `resolveDocumentTemplate(doc 행)` (input_values 우선) | ✅ 같음 — 목록 content가 `composeInputsContent`로 칸 값을 주석으로 합침 |
| templateName | `doc.template` (목록 = `templates.name` 조인, 없으면 `'기본'`) | `storedTemplateName` (커스텀 DB 템플릿 이름, 없으면 null) | ✅ 실질 같음(`'기본'`은 제안서 판정에 안 걸림) |
| storageExt | 목록의 `storageExtOf` | `checkRowStoragePath` 통과 시에만 | LOW-5 |
| isLabelContent | `!hasInputs && body.startsWith('[') && body.length < 200` | 같은 식 | ✅ (복붙 — LOW-6) |
| outputFormat | `outputFormat ?? (MOU ? 'pdf' : null)` | `doc.output_format` | ⚠️ 화면만 MOU 레거시 폴백 → 형식 지정 요청이라 서버는 허용 목록 검사만 하므로 결과 충돌은 없음 |

## 4. 플랫폼 5대 원칙 점검 (프론트 변경분)

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (최대 document-viewer-page-sections.tsx 408줄 — 400 초과 기존 부채, 순증 0)
2. 단일 책임           : ❌ use-download-formats.ts 훅 파일에 순수 포맷 규칙(pick/resolve) 동거 + 서버와 facts 식 복붙(LOW-6)
3. 서버 검증·보안      : ✅ 서버 검증은 BE에 있음 / ❌ 화면 게이트가 서버 규칙과 불일치(HIGH-2)
4. 성능 (중복·N+1)     : ❌ 목록 렌더마다 행별 JSON 2회 파싱, 뷰어 키 입력마다 재계산(MED-4)
5. 폴더 구조           : ✅ 준수 (단 순수 함수는 lib로 옮기는 것을 권고)
─────────────────────────────────────────────────
위반 항목: 있음 → HIGH-1·HIGH-2 수정 후 재검수 필요
─────────────────────────────────────────────────
```

## 5. 확인 못 한 것 / 대장 확인 필요

1. **운영 실화면** — 로그인 필요. 수정 후 확인 순서: ① 재직증명서 문서의 옛 버전을 버전 패널에서 다운로드(HIGH-1) ② 필수 칸 빈 표준근로계약서 초안에서 본문만 고쳐 "초안 저장"(HIGH-2) ③ PDF 전용 양식 뷰어에서 DOCX 선택지가 없는지(단계 11 완료 조건).
2. **운영 데이터(읽기 전용, 건수만)** — HIGH-2·MED-1·MED-2 영향 범위:
   ```sql
   -- 6종 초안 중 형식 칸 값에 숫자·하이픈 외 문자가 있는 건
   select input_values->>'__template_name' as name, count(*)
   from documents
   where status = 'draft'
     and input_values->>'__template_name' in ('표준근로계약서','주식양수도계약서')
     and (coalesce(input_values->>'salary_amount','') ~ '[^0-9,]'
       or coalesce(input_values->>'price_per_share','') ~ '[^0-9,]'
       or coalesce(input_values->>'employee_contact','') ~ '[^0-9-]'
       or coalesce(input_values->>'transferee_contact','') ~ '[^0-9-]')
   group by 1;
   ```
3. `loadDocs`가 목록을 상한 없이 가져오는지(MED-4 규모) — 이번 검수에서 확인 못 함.
4. 새 문서 생성 시 xlsx/pptx를 골라도 저장 파일이 항상 생기는지(MED-3) — 확인 못 함.
