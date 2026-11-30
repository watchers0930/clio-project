# CLIO 빌트인 양식 엔진 정리 설계서 (template-engine-1130)

> **역할**: 백엔드(Codex)와 프론트엔드(Claude)가 각자 구현할 때 따르는 **공용 계약서**.
> **기획서**: [template-engine-1130.plan.md](../../01-plan/features/template-engine-1130.plan.md) (2026-11-30, 브랜치 `feat/1130-backlog`, HEAD `a81151f`, v7.107.0)
> **작성일**: 2026-11-30 / **작성자**: 크로미 / **상태**: Draft
> **범위**: 설계·스펙만 담는다. 구현 코드·마이그레이션 실행·운영 DDL·배포는 범위 밖이다. TS 타입·SQL 시그니처는 "계약"이라 적었고, 본문 로직은 규칙(표·의사코드)으로만 적었다.
> **표기**: ✅ 이번에 코드로 직접 확인 / ⚠️ 미검증(운영 데이터 필요 — §6 점검 SQL) / ❌ 결함 확정 / 🆕 기획서에 없던 새 발견

---

## 0. 설계 전제 검증 (2026-11-30, 로컬 코드 기준)

### 0.1 기획서 §6 미검증 전제의 처리 결과

| # | 전제 | 결과 | 설계 반영 |
| --- | --- | --- | --- |
| 1 | 옛 12건 모두 `input_values` 보유 | ⚠️ 운영 DB 필요. 로컬 env에 Supabase 접속값이 없다(✅ `.env.local` 변수 목록 확인) | §6 SQL-1. 결과에 따라 갈리는 처리는 §2.3 규칙 R3에 분기로 적어 둠 |
| 2 | 운영 `__template_name` 값 분포 | ⚠️ 운영 DB 필요 | §6 SQL-2. 정식 7종·'문서'·'직접 작성 문서' 밖의 값이 있으면 구현 전에 대장 보고 |
| 3 | 회의록 템플릿 `approval_depth` | ⚠️ 운영 DB 필요. 다만 **회의록 문서는 `template_id`를 가진 DB 템플릿 문서**(✅ `transcribe/route.ts:167`)라, 제목 대신 템플릿 이름 '회의록'으로 판정하면 SQL 결과와 상관없이 지금 동작(3단계)이 유지된다 | §2.5 규칙 D. 진행을 막는 전제에서 뺌 |
| 4 | 운영 PG 버전(`create or replace trigger`) | **불필요해짐**. 076은 054 패턴(`drop trigger if exists` + `create trigger`, 트랜잭션 안, ✅ `054:50-58`)을 쓴다. 테이블·함수 DROP은 없다 | §2.4 |
| 5 | 빌트인 문서 HWPX 실사용 | ✅ **측정 불가 확정**: 다운로드 라우트는 `audit_logs`를 남기지 않는다(`document.download` grep 0건) | 실사용 근거 없이 정책으로 정함 → 결정 D2(대장 승인) |
| 6 | 빌트인 본문 50자 이하 비율 | ⚠️ 운영 DB 필요 | §6 SQL-3(성능 영향 확인용. 진행을 막지 않음) |
| 7 | 서버 PATCH의 입력값 검증 | ✅ **없음**: `validateDocumentUpdate`는 `content/title/status`가 문자열인지만 본다(`schemas/document-update.ts:13-17`). 필수·형식 검증은 컴포넌트 파일 안에만 있다(`document-input-editor.tsx:64-85`) | F3-R5를 범위에 넣음(§3.2) |
| 8 | 사용자 세션 INSERT의 `__template_name` | ✅ **위조 가능**: POST `/api/documents`는 클라이언트가 보낸 `content`를 그대로 쓰고(`documents/route.ts:146,204-205`), `buildDocumentInsertPayload`가 주석의 입력값을 통째로 칸에 넣는다(`context.ts:307-311`). 사용자 세션 INSERT다(`:271`) | §2.4 규칙 N1(INSERT 경계에서 서버 값으로 확정) |
| 9 | 휴가원 DOCX 결재란 라벨 실제 누락 | ⚠️ Word 눈검사 필요(대장) | 결정 D3. 확인 전까지 현행(휴가원 DOCX 허용) 유지 |

### 0.2 🆕 설계 단계에서 새로 확인한 사실 (기획서에 없음)

| # | 위치 | 사실 | 영향 |
| --- | --- | --- | --- |
| N-15 | `src/lib/leave/leave-approval.ts:40` | 휴가 결재선 깊이도 제목 `/휴가원/`으로 3 고정 | 결재 깊이 공용 함수(§2.5)로 함께 교체 |
| N-16 | `src/components/documents/use-document-viewer-actions.ts:176` | ❌ `effectiveDownloadFormat = doc.outputFormat ?? …` — **문서에 `output_format`이 있으면 사용자가 고른 포맷을 무시**한다 | 사용자 스토리 7("DOCX를 골랐는데 PDF가 받아짐")의 화면 쪽 원인. F4-R4에서 함께 고침 |
| N-17 | `download-render.ts:161-172` | ❌ `format=pdf` + 저장 파일 `.html`이면 **생성 시점 HTML을 그대로** 내보낸다(본문 길이 조건 없음) | 빌트인 PDF 문서는 저장 파일이 대개 `.html`이라, 입력값을 고쳐도 다운로드는 옛 값. F3-R3의 실제 경로 |
| N-18 | `download-render.ts:262-303` | ❌ `format=xlsx·pptx`이고 저장 파일이 없거나 확장자가 다르면 `default` 분기로 **DOCX를 만들어 보낸다** | F4 허용 목록 규칙에 포함(§2.6) |
| N-19 | `src/app/api/approvals/preview/route.ts:21-27` | ❌ 문서 접근 권한 검사 없이 아무 문서 id나 받아 작성자 기준 결재선(이름·직급)을 돌려준다. `documentId` UUID 검증도 없다 | 이번에 이 파일을 고치므로 함께 막을지 결정 D4(권고: 함께) |
| N-20 | `documents_sync_input_values`(059) | `before insert or update of content` — **본문을 바꿀 때만** 동작. 사용자 세션이 `input_values`만 직접 UPDATE하면 이 트리거는 돌지 않는다(✅ `059:71-73`) | 이름 보호 트리거는 `update of content`가 아니라 **모든 UPDATE**에 걸어야 한다(§2.4) |
| N-21 | `document-input-fields.tsx:54` | 근로계약서 비밀유지 서약 칸을 이름 정규식으로 켠다. 입력값 편집기는 확정된 양식명(`resolved.form.templateName`)을 넘기므로 F3에서 그대로 동작 | 변경 불필요(확인만) |

---

## 1. 아키텍처 및 컴포넌트 구조

### 1.1 판정 흐름 (변경 후)

```
                ┌─────────────────────────────────────────────────────────┐
                │ lib/templates/resolve-document-template.ts (순수, 공용)  │
                │   resolveDocumentTemplate(doc) → ResolvedDocumentTemplate │
                └───────▲───────────────▲───────────────▲─────────────────┘
                        │               │               │
   서버(다운로드·결재·PATCH)      화면(미리보기·뷰어·상세)     lib(편집 정책·포맷 정책)
   download-source.ts            use-server-rendered-preview  resolve-input-form.ts (F3)
   approvals/route.ts            document-viewer-modal        output-format-rules.ts (F4)
   approvals/preview/route.ts    document-viewer-page-sections approval-template-rules.ts
   leave-approval.ts                                          weekly-report-document.ts
                        │
                        ▼  같은 규칙을 SQL로 한 번 더(076)
   public.document_builtin_template_name(...) → submit_document_approval · leave_write · leave_approval_sync
```

원칙: **"이 문서가 어떤 양식인가"는 위 함수 하나만 답한다.** 제목 정규식(`is*TemplateName`)은 이 함수 안의 레거시 폴백에서만 쓴다. `BUILTIN_FORM_TITLE_RE`와 판정 목적의 `resolveBuiltinTemplateBundleByName` 직접 호출은 모두 없앤다.

### 1.2 파일 분리 계획 (✅ 현재 줄 수는 `wc -l` 실측)

**신규 파일**

| 파일 | 책임 | 예상 줄 수 | 담당 |
| --- | --- | --- | --- |
| `src/lib/templates/builtin-registry.ts` | 빌트인 7종의 `key·id·정식 이름·레거시 이름 판정기` 표(번들 생성 없음) | ~50 | BE |
| `src/lib/templates/resolve-document-template.ts` | 단일 판정 함수(F1-R1) | ~80 | BE |
| `src/lib/approval/approval-template-rules.ts` | 휴가 연결 필요 여부·결재 깊이 규칙 | ~40 | BE |
| `src/lib/documents/input-validation.ts` | 입력값 필수·형식 검증(서버·화면 공용, F3-R5) | ~90 | BE |
| `src/lib/documents/weekly-work-rows.ts` | `parseWorkRows`를 컴포넌트 파일에서 lib로 이동(서버 검증이 써야 함) | ~40 | BE |
| `src/app/api/documents/[id]/download/download-plan.ts` | 다운로드 분기 결정(거부/저장 파일/재렌더) 순수 함수 | ~70 | BE |
| `supabase/migrations/076_document_template_resolution.sql` | DB 판정 함수·상신·휴가 함수 교체·이름 보호 트리거 | ~200 | BE |
| `src/lib/templates/__fixtures__/template-resolution-cases.json` | TS·SQL 판정 일치 시험용 공용 사례표 | — | BE |
| `scripts/compare-builtin-renders.mjs` | 변경 전후 렌더 비교(기획서 §4 공통) | ~150 | BE |
| `scripts/check-template-resolution-sql.mjs` | 사례표를 preview/로컬 DB의 SQL 함수에 돌려 TS 결과와 비교 | ~60 | BE |
| `src/components/documents/use-download-formats.ts` | 뷰어의 허용 포맷·선택값 보정 훅 | ~40 | FE |

**수정 파일**

| 파일 | 현재 | 변경 | 줄 수 위험 | 담당 |
| --- | --- | --- | --- | --- |
| `src/lib/templates/builtin.ts` | 152 | `resolveBuiltinTemplateBundleByName`은 **번들 조회기로만** 유지(주석 갱신). id 상수는 registry로 이동 후 재수출 | 감소 | BE |
| `src/lib/documents/resolve-input-form.ts` | 76 | 판정부를 F1-R1 호출로 교체. 편집 대상 6종 정책·필드·UI 플래그만 담당 | 감소(~50) | BE |
| `src/lib/documents/weekly-report-document.ts` | 22 | 판정 함수 래퍼로 축소. `WEEKLY_REPORT_CANDIDATE_FILTER` 유지 | 동일 | BE |
| `src/lib/documents/embedded-inputs.ts` | 120 | `preserveServerOwnedInputs` 추가 | ~140 | BE |
| `src/lib/generation/context.ts` | (확인) | `buildDocumentInsertPayload`에 `serverTemplateName` 인자 추가 | 소폭 | BE |
| `src/lib/templates/output-format-rules.ts` | 10 | `allowedDownloadFormats`·`defaultDownloadFormat` 추가 | ~60 | BE |
| `src/lib/documents/download-format.ts` | 16 | `parseDownloadFormat`(엄격 파싱)으로 교체, 포맷 상수 공용화 | 동일 | BE |
| `src/lib/documents/inline-render.ts` | 282 | `renderLatestInputForm` 제거 또는 축소(결정 D1) | 감소 | BE |
| `src/app/api/documents/[id]/download/download-source.ts` | 205 | `:164-171` 번들 결정을 판정 함수로 | 동일 | BE |
| `src/app/api/documents/[id]/download/download-render.ts` | 317 | 분기 결정을 `download-plan.ts`로 빼고 실행만 남김 | **감소 목표 ≤300** | BE |
| `src/app/api/documents/[id]/download/route.ts` | 80 | 계획 함수 호출·400 응답 | ~90 | BE |
| `src/app/api/documents/[id]/route.ts` (PATCH) | 152 | 현재 행 조회에 `input_values·title·template_id·content` 추가, 이름 보존·입력값 검증 | ~175 | BE |
| `src/app/api/documents/route.ts` (GET/POST) | (확인) | 목록 항목에 `storageExt` 추가, POST에 `serverTemplateName` 전달 | 소폭 | BE |
| `src/app/api/approvals/route.ts` | 116 | `:58,:69-77` 공용 규칙으로 | 동일 | BE |
| `src/app/api/approvals/preview/route.ts` | 53 | 공용 규칙 + (D4) 접근 검사 | ~65 | BE |
| `src/lib/leave/leave-approval.ts` | (확인) | `:30-40` 깊이를 공용 규칙으로 | 동일 | BE |
| `src/components/documents/use-server-rendered-preview.ts` | 101 | `BUILTIN_FORM_TITLE_RE` 삭제, `kind==='builtin'` | 감소 | FE |
| `src/components/documents/document-viewer-modal.tsx` | 356 | 제목 정규식 삭제, 포맷 선택지를 훅으로 | **증가 금지(≤356)** | FE |
| `src/components/documents/document-viewer-page-sections.tsx` | **408** | `:323` 판정 교체만. **순증 0줄 이하**. 순증이 생기면 분리부터 대장 보고 | 400 초과 상태 | FE |
| `src/components/documents/document-input-editor.tsx` | 186 | 검증을 lib 호출로 바꿔 줄 수 감소 | 감소 | FE |
| `src/components/documents/use-document-viewer-actions.ts` | (확인) | `:176` 선택 포맷 무시 버그 수정 | 동일 | FE |
| `src/components/documents/use-documents-page.ts` | (확인) | `:62,:144-147` 포맷 상태 보정을 훅으로 이관 | 감소 | FE |
| `src/components/documents/page-types.ts` | 40 | `DocumentItem.storageExt` 추가 | +1 | FE |
| `src/components/documents/WeeklyWorkRowsEditor.tsx` | (확인) | `parseWorkRows`를 lib에서 import | 동일 | FE |

**단일 책임 경계**
- `lib/templates/*` = 양식 정의·판정·포맷 정책(순수, DB·React 없음). 서버·클라이언트 모두 import 가능해야 한다 → `next/server`, Supabase, `node:*` import 금지.
- `lib/approval/approval-template-rules.ts` = 결재 규칙(순수). DB 조회는 라우트가 하고 결과 값만 넘긴다.
- `download-plan.ts` = "무엇을 할지" 결정(순수, 단위 테스트 대상). `download-render.ts` = "실행"(Storage·렌더러 호출).
- 화면 컴포넌트는 판정·검증 로직을 갖지 않는다. 훅(`use-download-formats.ts`)이 lib 함수를 부르고 컴포넌트는 결과만 그린다.

---

## 2. 데이터 모델

### 2.1 DB 스키마 변경 — 컬럼 추가 없음

| 객체 | 변경 | 비고 |
| --- | --- | --- |
| `documents.input_values` | 구조 변경 없음. **`__template_name` 키를 서버 소유값으로 지정**(앱 + 076 트리거) | 기존 CHECK `documents_input_values_object` 유지(✅ `059:80-81`) |
| `public.document_builtin_template_name(uuid, text, jsonb)` | 신규 함수 | §2.4 |
| `public.submit_document_approval(uuid,uuid,jsonb,text)` | 본문 1줄 교체(제목 → 판정 함수) | 070 본문 해시 preflight |
| `public.leave_write(...)`·`public.leave_approval_sync()` | 휴가원 판정식 교체 | 066 본문 해시 preflight |
| `public.protect_document_template_name()` + 트리거 `trg_protect_template_name` | 신규 | §2.4 |
| 데이터 보정(F1-R4) | **하지 않음**(기획서 권고 유지) | 레거시 폴백으로 옛 문서 판정 유지 |

### 2.2 공용 타입 계약 (TS)

```ts
// src/lib/templates/builtin-registry.ts
export type BuiltinTemplateKey =
  | 'employment-certificate' | 'leave-application' | 'approval-request'
  | 'standard-labor-contract' | 'weekly-report' | 'worklog' | 'share-transfer';

export interface BuiltinTemplateDescriptor {
  key: BuiltinTemplateKey;
  id: `__builtin_${string}__`;          // 기존 BUILTIN_*_TEMPLATE_ID 값 그대로
  name: string;                          // 정식 이름: 기존 *_TEMPLATE_NAME 상수 그대로
  matchesLegacyName: (text: string) => boolean; // 기존 is*TemplateName (레거시 제목 폴백 전용)
}
export const BUILTIN_TEMPLATES: readonly BuiltinTemplateDescriptor[]; // 7개, 순서 고정
export function builtinById(id: string | null | undefined): BuiltinTemplateDescriptor | null;
export function builtinByExactName(name: string | null | undefined): BuiltinTemplateDescriptor | null; // trim 후 정확 일치

// src/lib/templates/resolve-document-template.ts
export type TemplateResolutionSource = 'template_id' | 'stored-name' | 'legacy-title' | 'legacy-keys';
export type ResolvedDocumentTemplate =
  | { kind: 'builtin'; key: BuiltinTemplateKey; id: string; name: string; source: TemplateResolutionSource }
  | { kind: 'custom'; templateId: string }
  | { kind: 'none'; reason: 'named-non-builtin' | 'no-inputs' | 'no-match' | 'ambiguous-title' };

/** 서버 행(input_values)과 화면 항목(주석 합성 content) 모두 받는다 — readDocumentInputs와 같은 입력 */
export interface TemplateResolutionInput {
  title: string | null | undefined;
  template_id?: string | null;
  content?: string | null;
  input_values?: unknown;
}
export function resolveDocumentTemplate(doc: TemplateResolutionInput): ResolvedDocumentTemplate;
```

화면 항목(`DocumentItem`)은 필드명이 `templateId`라서, 호출부가 `{ title, template_id: item.templateId, content: item.content }`로 넘긴다(어댑터를 따로 만들지 않는다).

```ts
// src/lib/documents/resolve-input-form.ts (기존 타입 확장)
export type InputFormKind =
  | 'leave' | 'weekly' | 'employment-cert' | 'worklog'
  | 'standard-labor-contract' | 'share-transfer';          // F3 추가
// ResolvedInputForm·ResolveInputFormResult 모양은 유지(화면 호환). 입력 인자에 input_values?: unknown 추가.

// src/lib/documents/input-validation.ts
export interface InputValidationResult {
  valid: boolean;
  missingLabels: string[];                                  // 필수 누락(보이는 필드만)
  invalidFields: { key: string; label: string; rule: 'currency' | 'integer' | 'phone' | 'select' | 'checkbox' | 'length' | 'weekly-rows' }[];
}
export function validateDocumentInputs(form: ResolvedInputForm, values: Record<string, string>): InputValidationResult;
export function isFieldVisible(field: TemplateFieldDefinition, values: Record<string, string>): boolean; // 컴포넌트에서 이동

// src/lib/documents/embedded-inputs.ts (추가)
export const SERVER_OWNED_INPUT_KEYS: readonly ['__template_name'];
/** prev에 키가 있으면 prev 값으로 덮고, 없으면 next에서 지운다 */
export function preserveServerOwnedInputs(prev: Record<string, string> | null, next: Record<string, string>): Record<string, string>;

// src/lib/documents/download-format.ts (교체)
export const DOWNLOAD_FORMATS: readonly ['pdf', 'docx', 'hwpx', 'xlsx', 'pptx'];
export type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number];
/** 미지정(null/'') → { ok:true, format:null } / 목록 밖 값 → { ok:false } */
export function parseDownloadFormat(raw: string | null): { ok: true; format: DownloadFormat | null } | { ok: false };

// src/lib/templates/output-format-rules.ts (추가)
export interface DownloadFormatFacts {
  resolved: ResolvedDocumentTemplate;
  templateName: string | null;        // 커스텀 DB 템플릿 이름(제안서 판정용). 빌트인은 resolved.name 사용
  storageExt: string | null;          // 저장 파일 확장자(소문자), 없으면 null
  isLabelContent: boolean;            // 업로드·파일 기반 라벨 문서(첫 줄 '[…]' && 입력값 없음)
}
export function allowedDownloadFormats(facts: DownloadFormatFacts): DownloadFormat[];   // 비어 있지 않음 보장
export function defaultDownloadFormat(facts: DownloadFormatFacts, outputFormat: string | null): DownloadFormat;
export function downloadFormatRejection(facts: DownloadFormatFacts): string;            // 400 사유 문구

// src/lib/approval/approval-template-rules.ts
export const DEFAULT_APPROVAL_DEPTH = 2;
export function requiresLeaveLinkage(resolved: ResolvedDocumentTemplate, dbTemplateName: string | null): boolean;
export function approvalDepthFor(input: {
  resolved: ResolvedDocumentTemplate;
  dbTemplateName: string | null;       // templates.name (template_id 있을 때만)
  dbTemplateDepth: number | null;      // templates.approval_depth
  leaveLinked: boolean;
}): number;

// src/components/documents/page-types.ts (추가)
export interface DocumentItem { /* 기존 필드 … */ storageExt?: string | null; }
```

### 2.3 판정 규칙 (F1-R1) — TS와 SQL이 반드시 같은 결과

입력값 읽기는 기존 `readDocumentInputs(doc)`(칸 우선, 없으면 본문 주석)를 그대로 쓴다. `hasInputs`도 그 함수의 정의를 따른다.

| 순서 | 조건 | 결과 |
| --- | --- | --- |
| R1 | `template_id`가 빌트인 id | `builtin / source:'template_id'` |
| R1' | `template_id`가 그 밖의 비어 있지 않은 값 | `custom`(이름·제목 무시) |
| R2 | `inputs`에 `__template_name` 키가 있고 trim 후 비어 있지 않음 | 정식 7종 이름과 **정확 일치**면 `builtin / 'stored-name'`, 아니면 `none / 'named-non-builtin'`(**제목 폴백 금지**) |
| R3 | 키가 없거나 빈 값이고 `hasInputs === false` | `none / 'no-inputs'` |
| R4 | 키가 없고 `hasInputs === true` → 제목에 `matchesLegacyName`을 7종 모두 적용 | 1종이면 `builtin / 'legacy-title'`, 2종 이상이면 `none / 'ambiguous-title'` |
| R5 | R4에서 0종이고 `inputs`에 `work_rows`·`report_period` 키가 모두 있음 | `builtin(weekly-report) / 'legacy-keys'` |
| R6 | 그 밖 | `none / 'no-match'` |

- 빈 문자열 `__template_name`(`''`·공백)은 "키 없음"으로 본다(현행 `weekly-report-document.ts:15`의 `?.trim()` 동작 유지).
- ⚠️ R3의 회귀 조건: §6 SQL-1에서 옛 12건 중 `input_values`도 본문 주석도 없는 건이 나오면, 그 문서는 지금 제목으로 양식 렌더되다가 텍스트 렌더로 바뀐다. 0건이면 그대로 진행, 1건 이상이면 대장에게 건별 목록을 보고하고 결정(옵션: 그 건만 R3 예외 없이 진행 / 보정 SQL).
- 서명·직인 정책(`isCompanyIssuedTemplateName`·`isPartySignedTemplateName`)은 **확정된 이름**에만 적용한다: 빌트인은 `resolved.name`, 커스텀은 지금처럼 DB 템플릿 이름(커스텀 동작 불변). `none`이면 템플릿 이름 없음(`''`) → 빌트인 서명 정책이 걸리지 않는다.

### 2.4 DB 076 계약 (`supabase/migrations/076_document_template_resolution.sql`)

전체를 `begin; … commit;` 한 트랜잭션으로. 순서:

1. **preflight(드리프트 거부)** — 070의 패턴(✅ `070:3-24`) 그대로. 대상과 기대 해시:
   - `public.submit_document_approval(uuid,uuid,jsonb,text)` — 070이 만든 본문의 `md5(regexp_replace(prosrc,'\s+','','g'))`
   - `public.leave_write(…)`·`public.leave_approval_sync()` — 066이 만든 본문의 같은 해시
   - 기대 해시 값은 구현자가 preview/로컬 DB에 070·066까지 적용한 상태에서 계산해 적는다. **대장이 운영에 적용하기 전 같은 SELECT로 운영 해시를 먼저 확인**한다(§6 SQL-4). 다르면 076을 실행하지 않는다.
   - `leave_write`의 정확한 인자 시그니처는 066 본문에서 확인해 `to_regprocedure`에 적는다.
2. **판정 함수**
   ```sql
   create or replace function public.document_builtin_template_name(
     p_template_id uuid, p_title text, p_inputs jsonb
   ) returns text language sql immutable set search_path = public
   ```
   - 반환: 빌트인 정식 이름 7종 중 하나 또는 `null`. 규칙은 §2.3 R1~R6과 같다(R1: `p_template_id`가 not null이면 `null` — DB 템플릿 판정은 호출부가 `templates.name`으로 따로 한다. 빌트인 id는 FK 때문에 DB에 저장되지 않으므로 SQL에서는 R1 빌트인 분기가 없다).
   - `p_inputs`는 호출부가 `coalesce(doc.input_values, public.parse_document_inputs(doc.content))`로 만들어 넘긴다(`hasInputs` = `p_inputs is not null`).
   - 레거시 제목 정규식은 TS `matchesLegacyName`과 같아야 한다: `휴가원` / `품의서` / `재직\s*증명서` / `근로계약서` / `주간\s*업무` / `(업무일지|업무\s*일지|work\s*log)`(대소문자 무시 `~*`) / `주식\s*양수도\s*계약서`. 두 종 이상 일치하면 `null`.
   - 권한: `revoke all … from public, anon, authenticated;` 후 트리거·security definer 함수가 쓰므로 소유자 권한으로 충분. ⚠️ 단 `leave_approval_sync`는 security definer가 아니다(✅ `066:71` 선언에 없음) — 호출자 권한으로 이 함수를 부르므로 `authenticated`에 execute를 남겨야 한다. 데이터를 읽지 않는 순수 함수라 노출 위험 없음(`parse_document_inputs`와 같은 판단, ✅ `059` 끝 주석).
3. **`submit_document_approval` 교체** — `or doc.title ~ '휴가원'`만
   `or public.document_builtin_template_name(doc.template_id, doc.title, coalesce(doc.input_values, public.parse_document_inputs(doc.content))) = '휴가원'`
   으로 바꾼다. 나머지 본문·`security definer`·`search_path`·grant는 070과 동일.
4. **`leave_write`·`leave_approval_sync` 교체** — 휴가원 판정식만:
   `coalesce(tmpl,'') ~ '휴가원' or (doc.template_id is null and public.document_builtin_template_name(null, doc.title, inputs) = '휴가원')`
   (DB 템플릿 이름 판정 `tmpl ~ '휴가원'`은 유지 — 커스텀 템플릿 동작 불변). 나머지 본문은 066과 동일.
5. **이름 보호 트리거**
   ```sql
   create or replace function public.protect_document_template_name() returns trigger
     language plpgsql security definer set search_path = public
   -- drop trigger if exists trg_protect_template_name on public.documents;
   -- create trigger trg_protect_template_name before update on public.documents
   --   for each row execute function public.protect_document_template_name();
   ```
   - `auth.uid() is null`(서버 service role·마이그레이션)이면 그대로 통과.
   - `old_name := coalesce(old.input_values, parse_document_inputs(old.content)) -> '__template_name'`
   - `old_name`이 있으면: `new.input_values := coalesce(new.input_values,'{}'::jsonb) || jsonb_build_object('__template_name', old_name)` (칸을 비워 양식을 벗어나는 우회도 막음)
   - 없으면: `new.input_values := new.input_values - '__template_name'` (`new.input_values`가 null이면 null 유지)
   - **거부하지 않고 되돌린다**: 앱이 같은 값을 보존해 보내므로 정상 경로는 영향이 없고, 위조만 무효가 된다.
   - **추가 규칙(구현 반영, 검수 MED-1)**: 칸에 **새로 넣거나 바꾼** 비문자열 값은 거부(22023)한다 — 숫자·객체 하나로 칸 전체를 '입력값 없음'으로 만들어 휴가 연결 요구를 벗어나는 우회 차단. 이미 비문자열 값이 있던 옛 문서는 그 값을 그대로 두는 한 제목·상태·다른 칸 수정이 된다(판정 상태가 이전과 같음). 검증: `scripts/check-template-resolution-sql.mjs`.
   - **실행 순서**: PG는 같은 시점 트리거를 이름순으로 실행한다. `documents_sync_input_values` < `trg_protect_template_name`(`d` < `t`) → 본문 주석이 칸으로 옮겨진 **뒤에** 보호가 적용된다. 같은 `trg_protect_*` 중 `trg_protect_document_workflow_status`(052) < `trg_protect_storage_path`(054) < `trg_protect_template_name` 순서도 무해(052는 잠금 문서 변경을 거부하므로 순서와 무관).
   - `before update`(컬럼 지정 없음)로 건다 — N-20 때문에 `update of content`로 걸면 칸 직접 수정을 놓친다.
   - INSERT에는 걸지 않는다(규칙 N1의 근거 참조).
6. 끝에 `comment on function …`으로 "판정 규칙 = `resolve-document-template.ts`와 동일, 바꿀 때 함께" 명시.

**규칙 N1 — INSERT 경계(앱)**: `buildDocumentInsertPayload`가 `serverTemplateName`을 받아 `input_values.__template_name`을 **서버가 확정**한다(`undefined`면 기존 값 유지 — 버전 복사·코멘트 반영 스냅샷용, `null`이면 키 삭제, 문자열이면 그 값). 호출부 전수:

| 호출부 | 세션 | 넘길 값 |
| --- | --- | --- |
| `documents/route.ts` POST (`:258`) | 사용자 | 빌트인 id면 정식 이름, 그 밖(DB 템플릿)이면 `null` |
| `generation/save-markdown.ts` (`:86`) | 서버 | 기존 규칙(`templateName && (!templateId \|\| builtin)`)의 값, 해당 없으면 `null` |
| `documents/[id]/apply-comments` 스냅샷 (`:117`) | 서버 | `undefined`(부모 값 복사) — 구현 시 payload 구성 확인 |
| `versioning.ts` (`:57`) | 호출부 따라 | `undefined`(부모 값 복사) |
| `transcribe/route.ts` (`:164`) | 서버 | 입력값 칸 없음 — 변경 불필요(확인만) |

DB INSERT 트리거를 두지 않는 근거: 사용자 세션 정상 경로(POST)가 INSERT로 `__template_name`을 넣으므로 DB에서 일괄 제거하면 정상 경로가 깨진다. REST로 직접 INSERT해 이름을 넣는 것은 "그 양식으로 새 문서를 만드는 것"과 같아 권한 상승이 없다(누구나 빌트인 양식을 생성할 수 있음). 위험의 본체는 **이미 만들어진 문서의 양식을 바꿔치기**(UPDATE)이며 그것은 트리거가 막는다.

### 2.5 결재 규칙 (F1-R2 결재 부분)

| 규칙 | 내용 |
| --- | --- |
| L (휴가 연결 필요) | `resolved.kind==='builtin' && key==='leave-application'` 또는 `custom && dbTemplateName ~ /휴가원/` (DB 템플릿 쪽은 066과 같은 현행 규칙) |
| D (깊이) | ① `leaveLinked` → `dbTemplateDepth ≥ 1`이면 그 값, 아니면 3 (현행 `leave-approval.ts:30-40`과 같은 값) ② 빌트인 결재란 3칸 양식(`approval-request`·`leave-application`·`weekly-report`) → 3 ③ `custom` → `dbTemplateDepth ≥ 1`이면 그 값, 아니면 `dbTemplateName === '회의록'`이면 3, 아니면 2 ④ 그 밖 → 2 |

- 미리보기(`approvals/preview`)와 상신(`approvals` POST)과 휴가 상신(`leave-approval.ts`)이 **같은 함수**를 쓴다 → 단계 수 불일치(기획 #10) 해소.
- 행동 변경(의도된 것): 직접 작성 문서·커스텀 문서의 **제목**에 '품의서·휴가원·주간업무·회의록'이 있어도 더는 3단계로 바뀌지 않는다. 커스텀 템플릿에 `approval_depth`가 설정돼 있으면 제목 규칙이 그 값을 덮던 동작도 사라진다(설정값 우선).
- 미리보기는 상신과 같은 판단을 하려면 `content, input_values`와 `templates(name, approval_depth)`, 연결 휴가 여부(`linkedLeave`)를 조회해야 한다 — 조회 컬럼을 필요한 것만 추가.

### 2.6 다운로드 포맷 규칙 (F4-R1)

`allowedDownloadFormats(facts)`:

| 순서 | 조건 | 허용 목록(앞이 기본) |
| --- | --- | --- |
| 1 | 라벨 문서(`isLabelContent`)이고 저장 파일 있음 | `[storageExt]` (원본만 — 재렌더할 본문 없음) |
| 2 | 제안서(`isProposalTemplateName(templateName)`) | `['pdf']` (현행) |
| 3 | 빌트인 + PDF 전용(`isPdfOnlyTemplateName(resolved.name)`) | `['pdf']` |
| 4 | 빌트인 그 밖 | `['pdf','docx']` (HWPX 제외 — 결정 D2) |
| 5 | 저장 파일이 `xlsx`·`pptx` | `[storageExt]` (N-18: 재렌더 불가 포맷) |
| 6 | 그 밖(커스텀·일반 문서) | `['docx','hwpx','pdf']` (현행 화면 목록과 같음) |

`defaultDownloadFormat(facts, outputFormat)` = `outputFormat`이 허용 목록에 있으면 그것, 아니면 허용 목록 첫 값.

알려진 잔여(범위 밖, 후속): 커스텀 html-template 문서의 HWPX도 번들 없이 렌더된다(✅ `download-render.ts:264`). 규칙 6이 현행을 유지하므로 이번에 악화되지는 않는다.

### 2.7 다운로드 분기 결정 (F3-R3·F4-R2·F4-R3) — `download-plan.ts`

```ts
export type DownloadPlan =
  | { kind: 'reject'; status: 400; code: 'invalid_format' | 'format_not_allowed'; error: string; allowedFormats: DownloadFormat[] }
  | { kind: 'stored'; format: DownloadFormat }          // 저장 파일 그대로(서명 주입 포함 기존 동작)
  | { kind: 'render'; format: DownloadFormat | 'inline' }; // 본문·입력값으로 렌더
export function planDownload(input: {
  requested: { ok: true; format: DownloadFormat | null } | { ok: false };
  inline: boolean;
  facts: DownloadFormatFacts;
  outputFormat: string | null;
}): DownloadPlan;
```

| 순서 | 조건 | 결과 |
| --- | --- | --- |
| P1 | `requested.ok === false` | `reject invalid_format` |
| P2 | `inline` | 빌트인 → `render inline` / 라벨 문서·저장 파일 있음 → `stored`(기존 미리보기 경로) / 그 밖 → 현행 순서 유지(저장 HTML 양식 → 본문 렌더) |
| P3 | 형식 지정됨 + 허용 목록 밖 | `reject format_not_allowed` (사유: `downloadFormatRejection`, 예: "이 양식은 PDF로만 받을 수 있습니다.") |
| P4 | 형식 미지정 | `format = defaultDownloadFormat(...)` (거부하지 않음 — 버전 목록·검색 결과 호출 호환) |
| P5 | 빌트인(`resolved.kind==='builtin'`)이고 라벨 문서가 아님 | **항상 `render`** — 저장 파일은 생성 시점 스냅샷이라 입력값 편집 후 낡는다(N-17) |
| P6 | 저장 파일 있음 + `storageExt === format` | `stored` |
| P7 | 그 밖 | `render`(저장 확장자 ≠ 요청 포맷이면 저장 파일을 주지 않는다 — F4-R3) |

- P2의 비빌트인 inline 분기는 **현행 동작을 바꾸지 않는다**(회귀 범위 축소. 비빌트인 미리보기는 이번 결함과 무관).
- ⚠️ 함정: 첫 줄이 `[…]` 라벨이지만 입력값을 가진 빌트인 문서(HWPX로 만든 휴가원 등, ✅ `document-viewer-page-sections.tsx:84` 주석)는 `isLabelContent=false`라 빌트인 렌더로 간다. 그런데 현행 `renderFromContent` inline 분기는 본문이 라벨이면 오류 HTML을 돌려준다(✅ `download-render.ts:225-232`). D1로 경로를 합칠 때 **빌트인은 이 라벨 검사를 건너뛰고 번들+입력값으로 렌더**해야 한다(지금은 `serveLatestInputForm`이 먼저 받아서 드러나지 않음). 테스트 사례에 포함.
- 고아 blob: `storage_path`는 그대로 두므로 삭제 경로(`delete_document_chain` 반환 → 앱 blob 삭제, ✅ `070:100-101`)는 계속 유효하다. 새 blob을 만들지 않는다.

---

## 3. API 스펙

새 엔드포인트는 없다. 변이 라우트는 기존 `withMutation`(CSRF·인증)을 유지한다. 응답 형태는 각 라우트의 **현행 형식을 따른다**(다운로드 = `{ error }`, 문서·결재 = `{ success, error }`).

### 3.1 `GET /api/documents/[id]/download` — 변경

- **인증**: 필요(세션). 접근 판정은 현행 유지(본인/접근 가능/결재자/주간업무 열람권자, ✅ `download-source.ts:40-113`).
- **Query**

| 이름 | 타입 | 규칙 |
| --- | --- | --- |
| `format` | `pdf \| docx \| hwpx \| xlsx \| pptx` (선택) | **변경**: 목록 밖 값은 400(`invalid_format`). 미지정은 `defaultDownloadFormat` |
| `inline` | `'true'` (선택) | 현행. `inline=true`면 `format`의 허용 검사를 하지 않는다(미리보기는 항상 HTML) |
| `font` | `FONT_MAP` 키 (선택) | 현행(목록 밖이면 '맑은 고딕') |

- **성공**: 현행과 같다. 바이너리(`Content-Type`: 해당 MIME, `Content-Disposition: attachment; filename*=UTF-8''<제목>.<ext>`) 또는 inline HTML. 응답 확장자 = 요청(또는 기본) 포맷과 **항상 일치**(제안서 PDF가 HTML로 나가는 현행 예외는 유지 — 화면이 인쇄창으로 처리, ✅ `use-document-viewer-actions.ts:191-199`).
- **실패**

| 상태 | 본문 | 조건 |
| --- | --- | --- |
| 400 | `{ error: '지원하지 않는 다운로드 형식입니다.', code: 'invalid_format', allowedFormats }` | P1 |
| 400 | `{ error: '<양식명>은(는) <허용 포맷>로만 받을 수 있습니다.', code: 'format_not_allowed', allowedFormats: DownloadFormat[] }` | P3 |
| 401 | `{ error: '인증이 필요합니다.' }` | 현행 |
| 403 | `{ error: '사용자 정보가 없습니다.' }` | 현행 |
| 404 | `{ error: '문서를 찾을 수 없습니다.' }` | 현행 |
| 500 | `{ error: '파일 변환 중 오류' }` | 현행 |
| 503 | `{ error: 'DB 미설정' }` | 현행 |

- 400 판정은 접근 확인(404) **뒤에** 한다 — 남의 문서 id로 양식 종류를 떠보지 못하게.

### 3.2 `PATCH /api/documents/[id]` — 변경

- **인증**: 필요(`withMutation`: CSRF + 세션). 권한 `canManageDocument` 현행.
- **Request body**: 현행 `{ content?: string; title?: string; status?: 'draft' | 'completed' }` (스키마 변경 없음). `content`는 `'<!--DOCUMENT_INPUTS:{…}-->\n본문'` 형식 가능(현행).
- **서버 처리 추가 (순서)**
  1. 현재 행 조회를 `select('status, title, template_id, content, input_values')`로 확장(한 번만 조회).
  2. 잠금 판정 `userDocumentUpdateViolation` 현행(409).
  3. `splitInputsContent` 결과 입력값이 있으면 `preserveServerOwnedInputs(현재 입력값, 새 입력값)` 적용(F1-R5).
  4. 새 입력값이 **현재 입력값과 다르고**, 현재 문서가 `resolveDocumentInputForm` ok(편집 대상 6종)이면 `validateDocumentInputs` 실행 → 실패 시 400. (입력값이 바뀌지 않은 본문·제목 저장은 검증하지 않는다 — 기존 미완성 문서의 본문 저장이 막히는 회귀 방지)
- **검증 규칙(`validateDocumentInputs`)** — 화면과 같은 함수
  - 필수: `required && isFieldVisible && !value.trim()` → `missingLabels`(현행 화면 규칙 이동)
  - `format:'currency'`: 값이 있으면 `/^\d{1,3}(,\d{3})*$|^\d+$/`
  - `format:'integer'`: `/^\d+$/`
  - `format:'phone'`: `/^[0-9-]{7,20}$/` (하이픈 표준 — 기존 `formatPhoneNumber` 출력과 호환)
  - `type:'select'`: 값이 있으면 `options`에 포함
  - `type:'checkbox'`: 쉼표로 나눈 각 값이 `options`에 포함(✅ 직렬화 = `next.join(',')`, `TemplateFieldInput.tsx:57`)
  - 길이: 값 1개당 최대 10,000자, 키 수는 양식 필드 수 + 서버 소유 키 + 20 이하
  - 주간업무: `parseWorkRows(values.work_rows).ok` (현행 화면 규칙 이동)
  - ⚠️ 정규식 값은 구현 전에 7종 양식 샘플 입력(회귀 비교 스크립트의 샘플 입력)으로 통과를 확인한다. 기존 정상 값이 떨어지면 규칙을 완화한다.
- **성공 200**: 현행 `{ success: true, data: { …row, content: composeInputsContent(…) } }`
- **실패**

| 상태 | 본문 | 조건 |
| --- | --- | --- |
| 400 | `{ success:false, error:'필수 입력값을 완성해야 합니다: …', code:'invalid_inputs', missingLabels: string[], invalidFields: {key,label,rule}[] }` | 신규(4) |
| 400 | 현행 `{ success:false, error }` | JSON·스키마 오류 |
| 401/403/404 | 현행 | |
| 409 | 현행 `{ success:false, error }` | 잠금(앱 판정 또는 DB 052·`leave_document_lock`) |
| 500/503 | 현행 | |

- 감사 로그 `details: { ...updates }`는 현행 유지(이번 범위 아님).

### 3.3 `POST /api/documents` — 변경(응답 불변)

- **인증**: 필요(`withMutation`). Request·Response 현행.
- **변경**: INSERT 직전 `buildDocumentInsertPayload({ …, serverTemplateName })` — 규칙 N1. 클라이언트 `content` 주석에 든 `__template_name`은 서버 값으로 덮이거나 지워진다.

### 3.4 `GET /api/documents` (목록) — 변경

- **인증**: 필요. Query·정렬·캐시 헤더 현행.
- **Response 항목 추가**: `storageExt: string | null` — `storage_path`의 확장자(소문자)만. **경로 자체는 내려주지 않는다**(저장 경로 비노출 유지).
- `select('*, …')`라 추가 조회 없음.

### 3.5 `POST /api/approvals` — 변경(응답 불변)

- **인증**: 필요(`withMutation`). Request `{ documentId: uuid }` 현행.
- **변경**
  - `:58` 휴가 연결 요구 → `requiresLeaveLinkage(resolveDocumentTemplate(doc), dbTemplateName)` → 409 `{ success:false, error:'휴가 신청 연결 후 상신해 주세요.' }`(문구·상태 현행).
  - `:69-77` 깊이 → `approvalDepthFor(...)`. `templates` 조회를 `select('name, approval_depth')`로.
  - DB `submit_document_approval`도 같은 규칙(076)으로 2중 방어. 앱이 먼저 배포되고 076이 늦게 적용되는 동안에는 DB가 **현행 제목 규칙**을 계속 쓴다 → 그 사이 '휴가원' 제목 직접 작성 문서는 앱은 통과시키고 DB가 `leave_linkage_required`로 거부(현행과 같은 결과 — 회귀 아님, §4 배포 순서 참조).
- **응답**: 현행 `{ success:true, requestId, line }` / 400·401·403·404·409.

### 3.6 `GET /api/approvals/preview` — 변경

- **인증**: 필요(세션).
- **Query**: `documentId` — **변경**: UUID 형식 검증(아니면 400 `{ success:false, error:'문서 id가 필요합니다.' }`).
- **변경**
  - 깊이 → `approvalDepthFor(...)` (상신과 같은 입력. 연결 휴가면 `leaveLinked:true`)
  - (결정 D4, 권고 채택) 접근 검사: 문서 작성자 본인이거나 `canAccessDocument` 통과일 때만. 아니면 404 `{ success:false, error:'문서를 찾을 수 없습니다.' }`(존재 여부 비노출).
- **응답**: 현행 `{ success:true, depth, line, complete }`.

### 3.7 그 밖에 판정만 바뀌는 서버 경로(스펙 불변)

| 경로 | 변경 |
| --- | --- |
| `GET /api/weekly-reports/overview` | `isWeeklyReportDocument`가 판정 함수 래퍼가 됨. 1차 필터 현행. 결과 동일해야 함(테스트) |
| `POST /api/leave/*`의 상신(`leave-approval.ts`) | 깊이 공용 함수 |
| `download-source.ts` 주간업무 열람권 판정(`:79`) | 래퍼 경유 — 결과 동일 |

---

## 4. 구현 순서 (백엔드 → UI)

각 단계는 이전 단계의 테스트가 통과한 뒤 진행한다. **BE = Codex, FE = Claude.**

| 단계 | 담당 | 작업 | 완료 조건 |
| --- | --- | --- | --- |
| 0 | BE | 착수 직전 커밋에서 `scripts/compare-builtin-renders.mjs` 기준선 생성(7종 × {PDF HTML, DOCX} × {빈 입력, 샘플 입력} × {inline, download}) | 기준선 파일 생성, 기획서 §2.5 수치 재현 |
| 1 | BE | `builtin-registry.ts` + `resolve-document-template.ts` + 사례표 JSON + 단위 테스트 | §5 테스트 F1 전부 통과, 수정을 빼면 실패 |
| 2 | BE | `resolve-input-form.ts`·`weekly-report-document.ts`·`download-source.ts`를 판정 함수로 교체 | 기존 테스트 + 주간업무 overview 결과 동일 |
| 3 | BE | `preserveServerOwnedInputs` + PATCH 적용 + `buildDocumentInsertPayload(serverTemplateName)` 호출부 전수 | F1-R5 테스트 |
| 4 | BE | `approval-template-rules.ts` + 상신·미리보기·휴가 상신 교체 (+D4) | 미리보기 depth == 상신 depth 테스트 |
| 5 | BE | `076` SQL 작성 + `check-template-resolution-sql.mjs`로 preview/로컬 DB에서 TS 사례표와 일치 확인 + 적용·재적용(멱등)·preflight 거부 시험 | 사례표 전부 일치. 휴가 결재 연결·승인·반려 흐름 정상 |
| 6 | BE | `download-format.ts`·`output-format-rules.ts`·`download-plan.ts` + 라우트·`download-render.ts` 정리 (+D1) | F4 테스트, `download-render.ts` ≤ 300줄 |
| 7 | BE | `input-validation.ts`·`weekly-work-rows.ts` 이동 + PATCH 검증, F3 편집 대상 6종 | F3 테스트 |
| 8 | BE | 목록 API `storageExt` | 응답에 경로 없음 확인 |
| 9 | FE | `use-server-rendered-preview`·`document-viewer-modal`·`document-viewer-page-sections` 판정 교체, `BUILTIN_FORM_TITLE_RE` 삭제 | page-sections 순증 0 |
| 10 | FE | `document-input-editor`가 lib 검증 사용, 근로계약서·주식양수도 편집 화면 확인(그룹 섹션·서약 칸·금액 포맷) | 화면에서 저장 → 미리보기·PDF 새 값 |
| 11 | FE | `use-download-formats.ts` + 뷰어 선택지 + `handleDownload`의 선택 무시(N-16) 수정 + `use-documents-page` 보정 이관. 400 응답이면 서버 `error` 문구를 토스트로 | PDF 전용 양식에서 DOCX 선택지 없음 |
| 12 | BE | 회귀 비교 스크립트 실행(기준선 대비 diff 눈검사), `npm test`·lint·build·`check-file-length`·`check-csrf-guard` | diff는 의도한 변화만 |
| 13 | 공통 | 독립 리뷰 에이전트로 반증 검토(§5.3) → 커밋 | 지적 사항 해소 |

**배포·DDL 순서(커밋 이후, 대장 실행)**: §6 SQL-1~4 확인 → 앱 배포 → 운영 실화면 확인 → 076을 SQL Editor로 적용 → 휴가원 상신·연결·이름 위조(REST UPDATE) 차단을 운영에서 확인. 앱을 먼저 내보내도 DB는 현행 규칙으로 계속 동작하며 더 엄격한 쪽(제목 휴가원 거부)만 남는다 — 상신이 새로 뚫리는 구간이 없다. 반대로 076을 먼저 적용하면 앱은 아직 이름을 보존하지 않지만 트리거가 되돌리므로 역시 안전하다.

---

## 5. 절대규칙 준수 체크리스트

### 5.1 플랫폼 5대 원칙

| 원칙 | 설계 반영 | 확인 방법 |
| --- | --- | --- |
| 1. 500줄 | 신규 파일 모두 ≤200줄. `document-viewer-page-sections.tsx`(408)는 순증 금지, `document-viewer-modal.tsx`(356)는 증가 금지, `download-render.ts`(317)는 분기 결정 분리로 ≤300 | `node scripts/check-file-length.mjs` + 파일 저장 직후 `wc -l` |
| 2. 단일 책임 | 판정(lib/templates) · 편집 정책(resolve-input-form) · 검증(input-validation) · 결재 규칙(lib/approval) · 다운로드 결정(download-plan)/실행(download-render) · 화면 상태(use-download-formats) 분리 | 리뷰에서 컴포넌트 안 판정·검증 로직 0건 |
| 3. 서버 검증·보안 | PATCH 입력값 서버 검증 신설, `__template_name` 서버 소유(앱 PATCH·INSERT + DB 트리거), 다운로드 포맷 서버 거부, 미리보기 UUID·접근 검사(D4), 400 판정은 접근 확인 뒤, 목록에 저장 경로 비노출. CSRF는 기존 `withMutation`, 새 변이 라우트 없음 | 테스트 + `check-csrf-guard.mjs` + REST 위조 시험 |
| 4. 성능 | 판정은 순수 함수(조회 추가 없음). PATCH 현재 행 조회 1회(컬럼만 확장). 미리보기 조회는 필요한 컬럼만. ⚠️ 빌트인 다운로드 재렌더 증가(PDF 변환) — SQL-3로 규모 확인, 기존에도 `content>50`이면 재렌더였음 | SQL-3 결과 보고 |
| 5. 폴더 | lib = 순수 규칙, components = UI, 훅 = `use-*.ts`, app/api = 라우트, migrations = SQL | 파일 위치 표(§1.2) 대조 |

### 5.2 테스트 (모두 "수정을 빼면 실패"해야 함)

- **F1 판정**: `__template_name='직접 작성 문서'` + 제목 '표준근로계약서 검토' → `none/named-non-builtin` / 키 없음 + 입력값 없음 + 제목 '근로계약서' → `none/no-inputs` / 키 없음 + `work_rows`·`report_period` → `weekly-report/legacy-keys` / '근로계약서 초안' → `none` / 정식 이름 + 바뀐 제목 → 그 양식 / 제목 '휴가원 품의서'(키 없음, 입력값 있음) → `ambiguous-title` / 커스텀 template_id + 제목 '휴가원' → `custom`.
- **TS·SQL 일치**: 같은 사례표 JSON을 TS 테스트와 `check-template-resolution-sql.mjs`가 함께 쓴다.
- **F1-R5**: `preserveServerOwnedInputs` — 바꾼 값 → 원래 값 / 없던 키 추가 → 제거 / 칸 비우기 → 이름 유지. POST에서 `content`에 넣은 `__template_name` → 서버 값.
- **결재**: 미리보기 depth == 상신 depth(같은 입력 표) / '휴가원' 제목 직접 작성 문서 → 휴가 연결 요구 안 함 / 정식 휴가원 → 요구 / 회의록 DB 템플릿(`approval_depth` null) → 3.
- **F3**: 근로계약서·주식양수도 `resolveDocumentInputForm` ok / 잠금 상태 입력값 변경 → violation(409) / 필수 누락 PATCH → 400 / 입력값 불변 본문 저장 → 검증 안 함.
- **F4**: PDF 전용 양식 `format=docx` → `reject format_not_allowed` / 비빌트인 저장 PDF + `format=docx` → `render`(저장 파일 아님) / 빌트인 저장 `.html` + `format=pdf` → `render`(N-17) / `format=exe` → `invalid_format` / 형식 미지정 → 거부 안 함 / 저장 xlsx + `format=docx` → 거부(N-18) / 라벨 본문 + 입력값 보유 휴가원 inline → 양식 렌더(오류 HTML 아님).
- **회귀 비교**: 7종 diff — 의도한 변화(빌트인 다운로드가 최신 입력값) 외 0건.

### 5.3 견고성 4문 (규칙 0-5)

| 질문 | 설계 답 |
| --- | --- |
| 규모 | 판정은 O(1) 순수 함수. 목록 API는 행마다 확장자 계산만(조회 없음). 재렌더 증가분은 SQL-3로 측정 |
| 수명주기 | 새 blob을 만들지 않음. `storage_path` 유지로 삭제 경로 불변. 이름 키는 생성(N1)·수정(트리거)·복사(버전·스냅샷 `undefined`) 경로를 모두 정의 |
| 비정상 경로 | 위조: PATCH 주석·REST UPDATE·칸 비우기·POST 본문 주석 4경로. 대칭: 상신(앱·DB)·휴가 연결(leave_write)·결재 생성 트리거(leave_approval_sync)·휴가 상신 깊이·미리보기. 경합: 052 잠금이 그대로 막음. 형식 미지정 링크 호환(P4) |
| 적대적 자문 | 단계 13 독립 리뷰 요청 문구: "판정 우회(제목·이름·키·칸 비우기), 트리거 순서로 보호가 무력화되는 경우, TS와 SQL 판정이 갈리는 입력, 400 거부가 기존 다운로드 링크(버전 목록·검색 결과·새 문서 창)를 깨는 경우를 찾아라" |

---

## 6. 구현 전 확인 (운영 읽기 전용 SQL — 대장 SQL Editor 실행)

값이 아니라 **건수·분포만** 본다(개인정보 비노출).

```sql
-- SQL-1: 옛 문서(양식명 없음) 중 입력값 없는 건 — R3 회귀 여부
select count(*) filter (where input_values is null and public.parse_document_inputs(content) is null) as no_inputs,
       count(*) as legacy_total, status
from documents
where template_id is null
  and not (coalesce(input_values, public.parse_document_inputs(content), '{}'::jsonb) ? '__template_name')
  and title ~ '(휴가원|품의서|재직\s*증명서|근로계약서|주간\s*업무|업무\s*일지|주식\s*양수도\s*계약서)'
group by status;

-- SQL-2: 저장된 양식명 분포
select input_values->>'__template_name' as name, count(*)
from documents where input_values ? '__template_name' group by 1 order by 2 desc;

-- SQL-3: 빌트인 문서의 저장 파일 확장자·본문 길이 분포(재렌더 증가분)
select split_part(storage_path, '.', -1) as ext, (length(content) <= 50) as short_body, count(*)
from documents
where template_id is null and input_values ? '__template_name'
  and input_values->>'__template_name' in ('재직증명서','휴가원','품의서','표준근로계약서','주간업무','업무일지','주식양수도계약서')
group by 1, 2;

-- SQL-4: 076 preflight 대상 함수의 현재 본문 해시(구현자가 적은 기대값과 대조)
select p.oid::regprocedure, md5(regexp_replace(p.prosrc, '\s+', '', 'g'))
from pg_proc p where p.proname in ('submit_document_approval','leave_write','leave_approval_sync');
```

(선택) SQL-5: `select name, approval_depth from templates where name ~ '회의록';` — 규칙 D가 결과와 무관하게 현행을 유지하므로 참고용.

---

## 7. 결정 필요 사항 (대장 승인 대상)

| ID | 질문 | 권고 | 탈락안과 이유 |
| --- | --- | --- | --- |
| D1 | 빌트인 렌더 경로를 하나로 합칠지 | **합침**: 빌트인은 inline·다운로드 모두 `renderFromContent`의 번들 경로 하나로 렌더하고 `serveLatestInputForm`/`renderLatestInputForm`을 제거. 단 두 경로의 현재 차이(`author` 덮어쓰기, `appendSignatureHtml`)를 단계 0·12 비교 스크립트로 확인해, 차이가 미리보기에서 의도치 않은 변화를 만들면 대장 확인 | 탈락: "`serveLatestInputForm`을 7종으로 넓히기" — 같은 일을 하는 렌더 경로 두 벌이 남아 미리보기와 다운로드가 계속 갈릴 수 있음(중복 구현) |
| D2 | 빌트인 HWPX 다운로드 제외 | **제외**: 번들 없이 본문만 렌더돼 양식이 사라짐(✅ `download-render.ts:264`). 실사용은 로그가 없어 측정 불가(✅) | 탈락: "유지" — 양식이 없는 파일을 정상처럼 내줌. 탈락: "HWPX 양식 렌더 구현" — HWPX 렌더러가 번들을 지원하지 않아 별건 규모 |
| D3 | 휴가원 DOCX 허용 유지 | **Word 눈검사 전까지 유지**(현행). 결재란 라벨 누락이 실제면 휴가원을 PDF 전용으로 옮기는 것은 `isPdfOnlyTemplateName` 한 줄 | 탈락: "지금 PDF 전용으로" — 확인 전 행동 변경 |
| D4 | 결재선 미리보기의 접근 검사·UUID 검증(N-19)을 이번에 함께 | **함께**: 같은 파일·같은 커밋에서 고치는 인접 보안 결함. 작성자 기준 조직도 정보 노출 | 탈락: "별건" — 이미 고치는 파일의 알려진 IDOR를 남김 |
| D5 | F2(DOCX 변환기 근본 개선) | **보류**(기획서 권고 유지). F4가 PDF 전용 양식의 DOCX 노출을 화면·서버 모두에서 막음 | 기획서 §4 F2 참조 |

---

## 8. 범위 밖

- HTML→DOCX 변환기 개선(F2 구현), 휴가원 DOCX 전용 빌더 수정, 커스텀 html-template HWPX 양식 렌더
- 빌트인을 DB `templates` 행으로 등록하는 구조 변경(이번 단일 판정 함수가 전환 시 바꿀 곳을 한 곳으로 줄임)
- 옛 문서 데이터 보정(F1-R4)
- 다운로드 감사 로그 신설
- 배포·운영 DDL 실행(커밋까지)

---

## 부록 — 구현 반영 사항 (2026-11-30, 갭분석 G-1·G-2·G-3 및 후속 정리)

교차수정·후속 정리로 설계와 달라진 규칙. 구현이 기준이다.

| 항목 | 설계 원안 | 구현 | 근거 |
| --- | --- | --- | --- |
| 입력값 검증 한도(G-1) | 값당 10,000자·추가 키 20개, 입력값이 바뀌면 전체 검증 | 짧은 칸 10,000자·긴 값 50,000자·추가 키 50개. 형식·길이는 **바뀐 칸만**, 키 개수는 늘릴 때만, 필수 누락은 전체(`lib/documents/input-validation.ts`) | 기존 문서의 옛 값 때문에 본문 저장이 막히던 문제(백엔드 MED-3) |
| 다운로드 계획(G-2) | `planDownload({ requested, inline, facts, outputFormat })` P1~P7 | `rerenderable` 입력 추가, `stored.format` 에 `'inline'`, P6(PDF+재렌더 가능 → 재렌더)·P6'(비빌트인 저장 HTML+PDF → 저장본) | 현행 동작 보존 |
| 076 헬퍼(G-3) | — | `document_inputs_of(jsonb, text)` 추가, preflight 에 `prosecdef` 기대값 | 백엔드 MED-5 |
| 판단 재료 단일 출처(G-6) | 화면·서버 각각 생성 | `lib/documents/download-facts.ts` `buildDownloadFacts`·`isLabelDocument`·`resolveDownloadFormats`·`pickFormat` 을 화면 훅·다운로드 서버가 공용. 저장 확장자는 `files-bucket.safeStorageExt`(다운로드 서버·목록 API 같은 경로 검사, G-4) | 한쪽만 고치면 400 회귀 |
| 입력값 비교(G-7) | 화면·서버 복사 | `embedded-inputs.sameInputs` 공용 | 저장 게이트·PATCH 조건 일치 |
| 번들 조회기(G-10) | 부분 일치 조회기 유지 | 삭제 → `builtinTemplateBundleByExactName`(정확 일치, 테스트·샘플 전용) | 판정 오용 시 오판 재발 방지 |
| 다운로드 실패 안내(G-5) | 400 이면 서버 문구 | 세 경로(뷰어·생성 직후·상세/버전/검색) 모두 `lib/documents/download-error` | 일관성 |
| 남긴 것 | G-8(잘못된 포맷 요청도 서명·직인 로드 후 400) | 미반영 — 화면은 허용 포맷만 보내 실발생 거의 없음, 준비 함수 분리 회귀 위험 대비 이득 작음 | 다음 다운로드 경로 수정 때 |
