# template-engine-1130 백엔드 교차검수 (Codex 구현분)

> **검수자**: 크로미(Claude) / **작성일**: 2026-11-30 / **브랜치**: `feat/1130-backlog` (커밋 안 된 변경분)
> **기준**: 설계서 `docs/02-design/features/template-engine-1130.design.md`, 플랫폼 5대 원칙
> **범위**: `src/app/api/**`, `src/lib/**`, `supabase/migrations/076_*` (화면 파일은 판정 호출부만 참고)
> **표기**: ✅ 코드·실행으로 직접 확인 / ⚠️ 운영 데이터·DB 필요(미검증) / ❌ 결함 확정
> **방식**: 코드 수정 없이 리뷰만. "맞나?"가 아니라 "어떻게 깨지나"로 반증 검토.

---

## 0. 요약

| 구분 | 결과 |
| --- | --- |
| 단위 테스트 | ✅ `npx tsx --test src/lib/{templates,documents,settings}/*.test.ts src/lib/utils/inject-signature.test.ts` → **102 pass / 0 fail** |
| 타입체크 | ✅ `npx tsc --noEmit` 통과(exit 0) |
| 076 preflight 해시 | ✅ 070·066 마이그레이션 원문 본문의 `md5(공백 제거)`를 직접 계산 → 076에 적힌 기대값 6개와 **모두 일치**. ⚠️ 운영 DB 해시는 §6 SQL-4로 대장 확인 필요 |
| 076 ↔ 070/066 드리프트 | ✅ `diff` 결과 세 함수 모두 **휴가원 판정식 한 줄만** 바뀌었음(나머지 본문·`search_path`·권한 동일) |
| 판정 로직 TS ↔ SQL | ✅ 규칙 R1~R6, 레거시 정규식 7종(업무일지 `/i` ↔ `~*` 포함), ASCII trim, `{}` 칸 = 입력값 있음 처리까지 같음. 사소한 차이 2건은 LOW-5 |
| HIGH | **0건** |
| MED | **5건** (조건부 회귀 3 · 설계 완료조건 미충족 1 · 운영 적용 전 확인 1) |
| LOW | **9건** |

**결론**: 보안 핵심(양식명 서버 소유: PATCH·INSERT·DB 트리거·apply-comments service role 경로, 미리보기 IDOR·UUID 검증, 다운로드 포맷 서버 거부, 400 판정을 접근 확인 뒤에 둔 것)은 설계대로 구현됐고 우회 경로도 막혀 있다. 다만 **운영 데이터 상태에 따라 정상 사용자가 막힐 수 있는 조건부 회귀 3건(MED-1·2·3)**은 운영 SQL로 건수를 확인한 뒤 배포해야 하고, **설계가 완료 조건으로 정한 검증 스크립트 2종이 없다(MED-4)**.

---

## 1. 지적 사항

### MED

#### [MED-1] 076 트리거의 "문자열만 허용" 거부 — 기존 비문자열 칸 문서는 제목·상태 변경까지 전부 실패
- **위치**: `supabase/migrations/076_document_template_resolution.sql:262-266`
- **문제**: 설계 §2.4-5는 이름 보호 트리거를 "**거부하지 않고 되돌린다**"로 정했는데, 구현은 `new.input_values`에 문자열 아닌 값이 하나라도 있으면 `raise exception`(22023)한다(설계에 없는 추가 규칙). 이 검사는 **모든 사용자 세션 UPDATE**에 걸린다. 따라서 칸에 이미 숫자·객체 값이 들어 있는 문서는 입력값을 건드리지 않는 PATCH(제목 변경, `status` 변경)도 `new.input_values = old.input_values` 그대로라 예외가 나고, PATCH 라우트는 500을 돌려준다.
  - 그런 행이 생길 수 있는 경로: 059의 CHECK는 `jsonb_typeof = 'object'`만 본다(✅ `059:80-81`). 076 이전에 REST로 직접 넣은 값, 또는 059 이전·외부 경로로 들어간 값.
  - 방향 자체는 맞다(비문자열 값 하나로 앱·DB가 칸 전체를 "입력값 없음"으로 보게 만들어 휴가 연결 요구를 벗어나는 우회를 막음 — 주석 `:262`의 근거 ✅ 타당).
- **수정 제안**:
  1. 적용 전 운영 건수 확인(⚠️):
     ```sql
     select count(*) from documents
     where input_values is not null
       and exists (select 1 from jsonb_each(input_values) e where jsonb_typeof(e.value) <> 'string');
     ```
  2. 0건이면 현행 유지 가능. 1건 이상이면 (a) 검사를 "`new.input_values is distinct from old.input_values`일 때만"으로 좁히거나, (b) 076 앞에 해당 행 정리 SQL을 둔다. (a)가 기존 행을 건드리지 않아 비파괴적이라 권고.
  3. 설계서 §2.4-5에 "비문자열 값 거부"를 추가 규칙으로 반영(설계·구현 불일치 해소).

#### [MED-2] 커스텀 DB 템플릿 '품의서·주간업무' 문서의 결재 깊이 3 → 2로 바뀜(운영 데이터 의존)
- **위치**: `src/lib/approval/approval-template-rules.ts:41-46`, `src/app/api/approvals/route.ts:72-75`
- **문제**: 예전 상신은 제목 `/품의서|휴가원|주간업무|회의록/`이면 무조건 3이었다. 새 규칙 D③은 커스텀 템플릿이면 `approval_depth` 설정값, 없으면 **이름이 정확히 '회의록'일 때만** 3이다. 그래서 `approval_depth`가 비어 있는 커스텀 템플릿 '품의서'·'주간업무 보고' 같은 문서는 결재선이 **3단계 → 2단계**로 줄어든다(대표 결재가 빠짐). 설계 §2.5가 "의도된 변화"로 적었지만, 설계 전제 검증(§0.1 #3)은 회의록만 확인했고 품의서·주간업무 커스텀 템플릿은 보지 않았다.
  - '회의록' 판정도 `trim() === '회의록'` 정확 일치라 '주간 회의록'·'회의록(팀)' 같은 이름은 2가 된다.
- **수정 제안**: 배포 전 운영 확인(⚠️)
  ```sql
  select name, approval_depth, count(d.id) as docs
  from templates t left join documents d on d.template_id = t.id
  where t.name ~ '(품의서|휴가원|주간\s*업무|회의록)'
  group by 1, 2 order by 3 desc;
  ```
  `approval_depth is null`인 행이 있으면 (a) 해당 템플릿에 `approval_depth = 3`을 데이터로 설정(권고 — 규칙을 다시 제목·이름 정규식에 의존하게 만들지 않음), 또는 (b) 대장이 "2단계가 맞다"고 승인.

#### [MED-3] 서버 입력값 검증이 기존 저장값(옛 형식)을 막아, 다른 칸 수정까지 저장 불가
- **위치**: `src/lib/documents/input-validation.ts:27-32, 62-68`, `src/app/api/documents/[id]/route.ts:118-123, 167-186`
- **문제**: 입력값이 하나라도 바뀌면 **레코드 전체**를 검증한다. 화면 입력란은 금액을 숫자만 저장하지만(✅ `TemplateFieldInput.tsx:85-90` — `replace(/[^0-9]/g,'')`), AI 생성·이전 버전으로 저장된 값에 `'3,000,000원'`, `'월 300만원'`, `'010 1234 5678'`(공백) 같은 값이 있으면 currency·phone 규칙에 걸린다. 화면은 숫자만 추려 보여 주므로(`:85-86`) 사용자는 어디가 틀렸는지 모른 채, **다른 칸을 고쳐도** "입력값 형식을 확인해 주세요: 임금액"으로 400을 받는다. 같은 lib를 쓰는 화면 검증도 똑같이 막는다.
  - 설계 §3.2 ⚠️ 조항("구현 전에 7종 양식 샘플 입력으로 통과 확인, 떨어지면 완화")의 실행 흔적이 코드·테스트에 없다(샘플 비교 스크립트도 없음 — MED-4).
  - 해당 필드: `standard-labor-contract.ts:24 salary_amount`, `share-transfer.ts:28 price_per_share`(currency), phone 형식 필드.
- **수정 제안**:
  1. 형식 규칙(`fieldRuleViolation`)은 **이번 PATCH에서 값이 바뀐 키에만** 적용하고, 필수 누락 검사만 전체에 적용(필수는 기존 화면 규칙과 같음). `prev`가 이미 넘어오므로 `prev[key] !== next[key]`로 좁히면 된다.
  2. 운영 분포 확인(⚠️): `select count(*) from documents where input_values ? 'salary_amount' and input_values->>'salary_amount' !~ '^\d{1,3}(,\d{3})*$|^\d+$';` (price_per_share·전화 필드도 동일)

#### [MED-4] 설계가 완료 조건으로 정한 검증 스크립트 2종 미구현 — TS↔SQL 일치·렌더 회귀가 기계 검증되지 않음
- **위치**: 설계 §1.2 신규 파일 표, §4 단계 0·5·12 / 실제: `scripts/compare-builtin-renders.mjs`, `scripts/check-template-resolution-sql.mjs` **없음**(✅ `ls scripts` 확인)
- **문제**:
  - 사례표 `__fixtures__/template-resolution-cases.json`에 `sqlName` 열은 있으나, 이를 SQL 함수에 돌려 보는 스크립트가 없어 **TS 판정 = DB 판정이 실행으로 확인되지 않았다**. 이 검수에서는 정규식·분기를 눈으로 대조해 일치를 확인했지만(§0), 이것은 설계가 요구한 "적용·재적용(멱등)·preflight 거부 시험"을 대신하지 못한다.
  - 결정 D1(미리보기·다운로드 렌더 경로 통합)로 **빌트인 다운로드의 작성자 칸이 `signerName` → 저장된 `author`로** 바뀌었다(`template-render-inputs.ts:21-24`). 설계 D1이 "단계 0·12 비교 스크립트로 차이를 확인하고, 의도치 않은 변화면 대장 확인"을 조건으로 걸었는데 기준선이 없어 확인할 수 없다.
- **수정 제안**: 두 스크립트를 구현하고 preview/로컬 DB에서 실행 결과(사례표 전부 일치, 7종 diff 눈검사)를 `docs/03-analysis`에 남긴 뒤 커밋. 특히 `author` 변화는 대장에게 명시 보고.

#### [MED-5] 076 운영 적용 전 확인 — preflight 해시가 운영 본문과 같은지 미검증
- **위치**: `supabase/migrations/076_document_template_resolution.sql:26-30`
- **문제**: 기대 해시는 **마이그레이션 파일 원문 기준으로는 맞다**(✅ 이 검수에서 재계산, 6개 일치). 그러나 운영 DB의 `prosrc`가 파일과 다르면(SQL Editor 수동 수정 이력 등) preflight가 막는다 — 막히는 쪽이라 안전하지만, 배포 순서(§4 "앱 배포 → 076 적용")에서 076이 늦게 적용될 수 있다. 또 preflight는 `proconfig`만 보고 `prosecdef`(security definer 여부)는 보지 않는다. 066의 `leave_write`·`leave_approval_sync`는 SD가 아니고(✅) 076도 SD 없이 다시 만들므로 일치하지만, 운영에서 누가 SD로 바꿔 놨다면 076이 조용히 SD를 해제한다.
- **수정 제안**: (1) 적용 전 §6 SQL-4 실행해 대조(대장). (2) preflight에 `existing.prosecdef` 기대값(`submit_document_approval`=true, 휴가 함수=false)도 넣어 드리프트 검출을 완성.

---

### LOW

#### [LOW-1] PATCH 서버 검증은 REST 직접 UPDATE로 우회 가능
- **위치**: `src/app/api/documents/[id]/route.ts:118-123` ↔ `076:249-286`
- **문제**: 사용자 세션은 RLS상 자기 문서 `input_values`를 PostgREST로 직접 UPDATE할 수 있고, 076 트리거는 양식명·문자열 형식만 지킨다. 필수·형식 검증(F3-R5)은 API에만 있다. 영향은 본인 문서의 렌더 품질뿐(휴가 값은 제출 후 `leave_document_lock`이 잠금)이라 LOW.
- **수정 제안**: 이번 범위에선 설계서 "알려진 잔여"에 명시만. 근본은 `documents` UPDATE 권한을 서버 경로로 좁히는 별건.

#### [LOW-2] 잘못된 `format`도 서명·직인·로고 Storage 다운로드를 다 한 뒤에 400
- **위치**: `src/app/api/documents/[id]/download/route.ts:64-71`
- **문제**: `requested.ok === false`(P1)는 문서 사실(facts)이 필요 없는데, `loadDownloadContext`(서명·직인·로고 blob 다운로드 + 템플릿 조회)를 먼저 끝낸 뒤 거부한다. 잘못된 요청 반복에 Storage 호출이 낭비된다.
- **수정 제안**: 접근 확인 뒤, `loadDownloadContext` 전에 `if (!requested.ok) return 400`. (P3은 facts가 필요하므로 지금 자리 유지)

#### [LOW-3] 목록 API `storageExt`는 경로 위조 검사 없이 계산 — 서버 다운로드 판단과 어긋날 수 있음
- **위치**: `src/app/api/documents/route.ts:131` ↔ `download/download-source.ts:212`
- **문제**: 다운로드 쪽은 `checkRowStoragePath`를 통과할 때만 `storageExt`를 쓰고, 목록 쪽은 그냥 확장자를 내려준다. 054로 사용자 세션의 `storage_path` 쓰기가 막혀 있어 실제 불일치 가능성은 낮지만, 화면 선택지(예: xlsx만)와 서버 판단(저장 파일 없음 → 일반 포맷)이 다르면 400이 날 수 있다.
- **수정 제안**: 확장자 계산을 `storageExtOf(checkRowStoragePath(...) ? path : null)` 한 함수로 묶어 두 곳이 공유(중복 규칙 제거).

#### [LOW-4] 생성 경로 주석이 동작과 반대로 읽힘
- **위치**: `src/lib/generation/context.ts:369-370`
- **문제**: 주석은 "휴가원은 서버 입력값에 이미 양식명이 있다"인데 코드는 `templateName === undefined`면 `null`(양식명 **삭제**)이다. 실제로 `templateName` 없이 부르는 곳은 `contract-direct.ts:28`(라벨 본문·입력값 없음)뿐이라 동작 문제는 없음(✅). 다음 수정자가 오해할 수 있다.
- **수정 제안**: "templateName 없는 호출(계약서 직접 작성)은 입력값이 없어 양식명을 두지 않는다"로 주석 교정.

#### [LOW-5] TS ↔ SQL 판정의 사소한 차이 2건(기존 059 유래)
- **위치**: `src/lib/documents/embedded-inputs.ts:88` ↔ `059:38`; 레거시 정규식 `\s`
- **문제**: (1) TS는 첫 줄 `-->` 뒤에 글자가 더 있어도 주석으로 읽지만, SQL은 `-->`가 줄 끝이어야 한다. (2) JS `\s`는 유니코드 공백(U+3000 등)을 포함하고, PG `\s`는 로캘에 따라 다르다. 059 백필·동기화 트리거로 칸이 대부분 채워져 있어 실제로 갈리는 문서는 거의 없을 것으로 보이나(⚠️ 미측정), 갈리면 앱은 휴가 연결을 요구하고 DB `leave_write`는 연결을 거부해 사용자가 막힐 수 있다.
- **수정 제안**: 사례표에 두 경우를 추가해 MED-4 스크립트로 실제 결과를 확인. 갈리면 TS 쪽을 SQL에 맞춤(`-->` 줄 끝 고정, `[ \t]` 명시).

#### [LOW-6] 판정 전용 함수 권한이 설계보다 넓음
- **위치**: `076:95-98`
- **문제**: 설계 §2.4-2는 `authenticated`까지 회수한 뒤 필요할 때만 남기라 했다. 구현은 `authenticated`에 실행 권한을 준다. 두 함수는 데이터를 읽지 않는 순수 함수라 노출 위험은 없다(✅ 본문 확인). 결재 생성 트리거 `leave_approval_sync`를 부르는 쪽은 `submit_document_approval`(SD, ✅ `076:102`)과 `leave_submit`(SD 아님, ✅ `048:3`)인데, 둘 다 실행 권한이 `service_role`에만 있다(✅ `076:149`, `067:30-31`). `approval_requests`의 RLS 정책도 읽기 정책 하나뿐이라(✅ `040:43`, 마이그레이션 전수 grep에서 INSERT·UPDATE 정책 없음) 사용자 세션은 이 트리거를 일으킬 수 없다. 그래서 트리거는 소유자나 `service_role` 권한으로만 돌고, `authenticated` 권한은 필요 없다(✅ 코드 기준. 운영 정책이 마이그레이션과 같은지는 ⚠️ 미확인).
- **수정 제안**: preview DB에서 `authenticated` 권한을 뺀 상태로 휴가 상신·결재 생성 흐름을 시험해 통과하면 회수.

#### [LOW-7] 입력값 검증 상수가 설계값과 다름(설계서 갱신 필요)
- **위치**: `src/lib/documents/input-validation.ts:19-25`
- **문제**: 설계 §3.2는 값당 10,000자·추가 키 20개인데, 구현은 긴 값 50,000자·추가 키 50개다. 주석에 근거(빌트인 샘플 35~85키)는 적혀 있어 완화 자체는 타당하나 설계서가 갱신되지 않았다.
- **수정 제안**: 설계서 §3.2 수치를 구현값과 근거로 갱신(갭 분석에서 불일치로 다시 잡히지 않게).

#### [LOW-8] `resolveBuiltinTemplateBundleByName` 운영 코드 호출처 0건
- **위치**: `src/lib/templates/builtin.ts:151`
- **문제**: 테스트 외 호출처가 없다(✅ grep). 부분 일치 함수라 앞으로 누군가 판정에 다시 쓰면 직접 작성 문서가 양식으로 오판되는 원래 결함이 돌아온다(주석 경고만 있음).
- **수정 제안**: 테스트도 `resolveBuiltinTemplateBundle(id)`로 옮기고 함수 삭제(죽은 코드 정리 원칙). 남긴다면 이름을 `…ForTestOnly`로.

#### [LOW-9] UUID 검증기를 근태 모듈에서 가져옴
- **위치**: `src/app/api/approvals/preview/route.ts:6`(`@/lib/attendance/date`의 `uuid`)
- **문제**: 상신 라우트도 같은 import를 쓰는 기존 관행이라 이번 변경의 결함은 아니지만, 폴더 역할(원칙 5)상 공용 검증기는 `lib/validation` 등에 있어야 한다.
- **수정 제안**: 별건 정리 대상으로 기록만.

---

## 2. 보안 점검 (반증 시도 결과)

| 공격·우회 시나리오 | 결과 | 근거 |
| --- | --- | --- |
| PATCH 본문 주석으로 `__template_name` 바꾸기·지우기·새로 넣기 | ✅ 막힘 | `[id]/route.ts:120` `preserveServerOwnedInputs` + 076 트리거 |
| REST로 `input_values`만 직접 UPDATE(059 동기화 트리거 우회) | ✅ 막힘 | 076 트리거가 `before update`(컬럼 지정 없음) `:291-293` |
| 칸을 `null`로 비워 양식 벗어나기 | ✅ 막힘 | `076:279-280` 이전 이름 복원 |
| 비문자열 값 하나 섞어 칸 전체를 "입력값 없음"으로 만들기 | ✅ 막힘 | `076:263-266` (단 MED-1 부작용) |
| POST `/api/documents` 본문 주석에 양식명 위조 | ✅ 서버 값으로 덮음 | `documents/route.ts:274`, `context.ts:310` |
| apply-comments(service role, 트리거 미적용)로 양식명 바꾸기 | ✅ 막힘 | `apply-comments/route.ts:254-258` 같은 규칙 적용, 조회에 `input_values` 포함 ✅ `:98` |
| 결재선 미리보기로 남의 문서 결재선(이름·직급) 조회 | ✅ 막힘(404, 존재 비노출) | `approvals/preview/route.ts:41-48` |
| 다운로드 `format`으로 남의 문서 양식 종류 떠보기 | ✅ 접근 확인 뒤 판정 | `download/route.ts:60-69` |
| 다운로드 `format=exe` 등으로 다른 포맷 받기 | ✅ 400 `invalid_format` | `download-format.ts:19-22`, `download-plan.ts:33-35` |
| 빌트인 PDF 전용 양식을 DOCX로 받기 | ✅ 400 `format_not_allowed` | `output-format-rules.ts:38-39`, `download-plan.ts:43-45` |
| 저장 xlsx 문서를 docx로 요청해 엉뚱한 DOCX 받기(N-18) | ✅ 거부 / 원본 못 읽으면 500 | `output-format-rules.ts:44`, `download-render.ts:240-243` |
| 제목만 '휴가원'인 직접 작성 문서로 휴가 연결 강제/회피 | ✅ 의도대로(R2·R3) | `resolve-document-template.ts:43-51`, 076 세 함수 |
| CSRF | ✅ 새 변이 라우트 없음, 기존 `withMutation` 유지 | `approvals/route.ts:20`, PATCH 현행 |
| 목록 응답에 저장 경로 노출 | ✅ 확장자만 | `documents/route.ts:131` |

## 3. 성능 점검

| 항목 | 결과 |
| --- | --- |
| 판정 함수 | ✅ 순수, 추가 조회 없음 |
| 상신 | ✅ 템플릿 조회가 커스텀 문서일 때만으로 줄어듦(`approval-template-source.ts:15`) |
| 미리보기 | ✅ 조회 4회 내외(문서·권한·템플릿·연결 휴가), 필요한 컬럼만 |
| PATCH | ✅ 현재 행 조회 1회(컬럼만 확장) |
| 076 트리거 | ✅ 행당 O(키 수) — `parse_document_inputs`는 칸이 없을 때만 |
| 다운로드 | ⚠️ 빌트인은 항상 재렌더(PDF 변환 증가) — 설계 §6 SQL-3로 규모 확인 필요. LOW-2 낭비 1건 |
| N+1 | ✅ 없음 |

## 4. 설계 스펙 일치

| 설계 항목 | 판정 | 비고 |
| --- | --- | --- |
| §2.2 타입 계약(registry·resolve·validation·embedded·download-format·output-format·approval) | ✅ | `DownloadPlan.stored.format`에 `'inline'` 추가 — 비빌트인 inline 경로 표현용, 무해 |
| §2.3 판정 R1~R6 | ✅ | |
| §2.4 076(preflight·판정 함수·3함수 교체·트리거·순서·comment) | ✅ / ❌1 | 비문자열 거부 추가(MED-1), `document_inputs_of` 헬퍼 추가(타당) |
| §2.4 N1 INSERT 경계 호출부 전수 | ✅ | POST·save-markdown·persistCompletedRender·apply-comments 스냅샷(`undefined`)·versioning |
| §2.5 결재 규칙 L·D | ✅ | 운영 데이터 영향 MED-2 |
| §2.6 포맷 규칙 1~6 | ✅ | |
| §2.7 분기 P1~P7 | ✅ | P6에 "PDF + 재렌더 가능이면 재렌더"(기존 동작 보존), P6'(비빌트인 저장 HTML + PDF → 저장본) 추가 — 둘 다 현행 유지 목적, 주석에 근거 있음 |
| §3.1~3.6 API 응답 형식 | ✅ | |
| §3.2 검증 상수 | ❌ | LOW-7 |
| §1.2 신규 스크립트 2종 | ❌ | MED-4 |
| §5.1 500줄 | ✅ | `download-render.ts` 317→**279**(목표 ≤300 달성), 최대 `documents/route.ts` 340 |
| §1.2 단일 책임 경계 | ✅ | lib/templates는 DB·React 무의존(✅ import 확인). `approval-template-source.ts`는 DB 조회 헬퍼를 lib/approval에 둠 — lib/leave와 같은 관행이라 허용 범위 |

## 5. 배포 전 대장 확인 필요(운영 SQL, 읽기 전용)

1. MED-1 비문자열 칸 건수
2. MED-2 결재 깊이 미설정 커스텀 템플릿(품의서·주간업무·회의록 변형)
3. MED-3 금액·전화 필드 옛 형식 값 건수
4. MED-5 / 설계 §6 SQL-4 preflight 해시 대조
5. 설계 §6 SQL-1~3(아직 미실행이면)

---

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검 (백엔드 변경분)
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (최대 documents/route.ts 340줄)
2. 단일 책임           : ✅ 준수 (판정·검증·결재규칙·다운로드 결정/실행 분리)
3. 서버 검증·보안      : ⚠️ 보안 우회는 막혔으나 MED-1·MED-3이 정상 사용자를 막을 수 있음(운영 데이터 확인 필요), LOW-1 REST 검증 우회
4. 성능 (중복·N+1)     : ✅ 준수 (LOW-2 낭비 1건)
5. 폴더 구조           : ✅ 준수 (LOW-9 기존 관행)
─────────────────────────────────────────────────
위반 항목: MED 5건 — 운영 SQL 확인 + MED-3·MED-4 보완 후 재점검
─────────────────────────────────────────────────
```
