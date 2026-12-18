# 관리비 고지서 PDF 불러오기 — 설계서 (공용 계약서)

> 기획: `docs/01-plan/features/fee-bill-import.plan.md`
> 대상: 백엔드(Codex) · 프론트엔드(Claude)가 각자 구현할 때 따르는 **단일 계약**. 이 문서와 코드가 어긋나면 문서를 먼저 고친다.
> 작성 기준: 2026-12-18, 브랜치 `feat/fee-bill-import` (HEAD `a8a7136`)

---

## 0. 설계 전 확인한 사실 (계약의 전제)

| # | 사실 | 근거 | 설계 반영 |
|---|---|---|---|
| F1 | 실제 고지서(`__fixtures__/bill-2026-11.pdf`, 460KB, `%PDF-` 헤더) 텍스트층은 **줄바꿈 0개**, 글자 사이에 **`\u0001` 제어문자**가 끼어 있다 (`부\u0001가\u0001세`). 그대로는 "부가세"가 검색되지 않는다 | ✅ `extractText`로 직접 추출 | 파서 1단계에서 제어문자 제거 (§3.2) |
| F2 | 항목은 구분자 없이 붙는다: `…85,940 과 기본전기료 18,370 과일반관리비(비) 3,090 비…` | ✅ 동일 | 쌍 정규식이 과/비 표지를 소비한 뒤 다음 이름 시작 |
| F3 | 합계는 항목 구간 끝에 `공급가액 146,980 부가세 14,700 비과세 13,150과세합 161,680 기타항목 0` 로 나온다. **비과세합 라벨은 "비과세"**(합 없음), 부가세 뒤 `비`가 **항목 쌍처럼 보인다**(`부가세 14,700 비`) | ✅ 동일 | 항목 구간을 `공급가액 <금액>` 앞에서 끊어 합계 라벨이 항목으로 오인되지 않게 (§3.2) |
| F4 | 머리말에도 `공급가액부가세과세합비과세합기타항목146,98014,700161,68013,150…` 이 있으나 숫자가 **붙어 있어 분리 불가** | ✅ 동일 | 라벨 바로 뒤 숫자가 오는 출현만 채택 → 머리말은 자연히 제외 |
| F5 | **"당월부과액계" 라벨이 텍스트층에 없다.** `2026년11월분174,83000174,830일할계산…` 처럼 월분 바로 뒤 첫 금액이 당월부과액 | ✅ 동일 | 당월부과액계 = `YYYY년M월분` 직후 쉼표 묶음 금액 (§3.2, 위험 R1) |
| F6 | 전기 지침: `전기 26553.3 26818 264.7 135.30 …` (전월·당월 지침·사용량). 26818 − 26553.3 = 264.7 | ✅ 동일 | 사용량은 `당월 − 전월 = 사용량`이 맞을 때만 채택 (자기검증) |
| F7 | 11월분 검산: 과세 85,940+18,370−13,760+40,660+15,770 = 146,980 / +14,700 = 161,680 / 비과세 3,090+4,050+3,590+2,420 = 13,150 / 161,680+13,150 = 174,830 | ✅ 직접 계산 | 테스트 정답값 |
| F8 | `extractText`의 OCR 폴백은 `budgetedFetch`를 쓰며 **AI 예산 스코프(`runAiBudget`) 밖이면 503**으로 실패한다 | ✅ `src/lib/ai/extract-text.ts:131`, `src/lib/http/ai-budget-context.ts:62-66` | import 라우트는 `runAiBudget({bucket:'ai:ocr'})`로 감싼다. 과금은 실제 OCR 호출 때만 발생(`ai-budget-context.ts:14-15`) |
| F9 | pdfjs를 쓰는 라우트는 `next.config.ts`의 `HEAVY_ROUTES`에 **반드시 등록**해야 운영 번들에 포함된다. 누락 시 **로컬은 되고 운영만 런타임 오류** | ✅ `next.config.ts:3-36` | `/api/maintenance-fees/import` 등록 필수 (§5 체크리스트) |
| F10 | Vercel 함수 요청 본문 기본 한도 **4.5MB**(초과 시 413 `FUNCTION_PAYLOAD_TOO_LARGE`) | ✅ Vercel 문서(functions/limitations) | 업로드 상한 **4MB** (기획의 "20MB 이하"를 만족하면서 운영 한도 안) |
| F11 | PDF 매직바이트 검사 공용 함수는 **없다**. `validateFile`은 50MB·MIME/확장자만 본다 | ✅ `src/lib/utils/sanitize.ts:52`, 저장소 전체 검색 | 신규 `src/lib/utils/file-signature.ts` (재사용 가능 위치) |
| F12 | 서명 토큰 선례: `csrf.ts`가 `CSRF_SECRET || JWT_SECRET` HMAC-SHA256 + `timingSafeEqual` | ✅ `src/lib/csrf.ts:6-50` | 같은 시크릿 체인에서 **용도 분리 키 파생** (§3.4) |
| F13 | 운영에 `CSRF_SECRET` 또는 `JWT_SECRET`이 있다 | ⚠️ 간접 확인 — 운영 관리비 변이 API가 동작한다는 것은 CSRF 서명이 동작한다는 뜻(없으면 전 변이 503). env 직접 조회는 승인 대기로 못 함 | 배포 전 크로미가 `vercel env ls`로 이름 존재 재확인 |
| F14 | 테스트 러너는 **vitest가 아니라 `tsx --test`(node:test)** | ✅ `package.json:13` | 테스트는 `node:test`/`node:assert` 로 작성 |
| F15 | fixture PDF는 `.git/info/exclude`로 제외됨(로컬 전용) | ✅ `git check-ignore -v` | 통합 테스트는 파일 없으면 skip. `.gitignore` 수정 불필요 |
| F16 | 관리비 화면 탭 키는 `'monthly'`(라벨 **당월집계**) / `'yearly'`(라벨 **월별**) | ✅ `maintenance-fees-view.tsx:17,93` | 성공 후 이동 탭은 §6 Q1 확인 필요 |

---

## 1. 아키텍처 및 컴포넌트 구조

### 1.1 흐름

```
[모달] 파일 선택 ─(multipart, csrfFetch)→ POST /api/maintenance-fees/import
         │                                   feeMutationGate → readBillUpload(4MB·%PDF-) → runAiBudget(ai:ocr){ extractText }
         │                                   → parseBill → verifyBill → DB 읽기(항목 전체·대상월 기록) → matchRows
         │                                   → 서명 토큰(추출값+스냅샷) 발급 → BillImportPreview 반환 (저장 없음)
         ▼
[모달] 검산 결과 · 매핑 · 이름 변경 · 기존값→새값 · 덮어쓰기 동의
         │  (클라이언트는 공용 순수함수 checkDecisions 로 저장 버튼 활성 판단)
         ▼
POST /api/maintenance-fees/import/commit  { token, decisions, overwrite }
         feeMutationGate → verifyPreviewToken(서명·만료·사용자) → verifyBill 재실행
         → DB 재조회 + checkDecisions 재실행(서버 단일 기준) → RPC import_maintenance_fee_bill (한 트랜잭션)
         → 409(충돌) / 400 / 200
         ▼
[화면] 모달 닫기 → 대상 연·월로 이동 → 같은 연도면 reload(), 다른 연도면 연도 변경이 재조회
```

### 1.2 파일 분리 계획 (모두 400줄 이하 목표)

| 구분 | 파일 | 책임 | 예상 줄 | 담당 |
|---|---|---|---|---|
| lib(순수·공용) | `src/lib/maintenance-fees/bill-import-types.ts` | 이 기능의 타입 계약(§2.2). 서버·화면 공용 | ~110 | Codex |
| lib(순수) | `src/lib/maintenance-fees/bill-import.ts` | `normalizeBillText` · `parseBill` · `verifyBill` (텍스트 → 추출값 → 검산) | ~250 | Codex |
| lib(순수·공용) | `src/lib/maintenance-fees/bill-match.ts` | `itemKey` · `matchRows` · `checkDecisions` (매핑 후보·결정 검증 — **서버와 화면이 같은 함수**) | ~220 | Codex |
| lib(서버 전용) | `src/lib/maintenance-fees/preview-token.ts` | `signPreviewToken` / `verifyPreviewToken` (HMAC, node:crypto) | ~90 | Codex |
| lib(서버 전용) | `src/lib/maintenance-fees/bill-import-service.ts` | `buildPreview(db, text, userId)` · `commitImport(db, userId, body)` — DB 읽기·RPC 호출·오류 문구 변환 | ~250 | Codex |
| lib(서버) | `src/lib/maintenance-fees/bill-upload.ts` | `readBillUpload(request)` — formData·`validateFile`·PDF 형식·크기·매직바이트 | ~60 | Codex |
| lib(공용 유틸) | `src/lib/utils/file-signature.ts` | `hasPdfSignature(bytes)` (다른 업로드에서도 재사용 가능) | ~15 | Codex |
| lib(수정) | `src/lib/maintenance-fees/validate.ts` | 내부 `optNum`·상한 상수 **export만 추가**(금액·사용량 범위 단일 기준 재사용) | +3 | Codex |
| API | `src/app/api/maintenance-fees/import/route.ts` | 가드 → 업로드 → 예산 스코프 → service 호출 | ~50 | Codex |
| API | `src/app/api/maintenance-fees/import/commit/route.ts` | 가드 → 본문 → service 호출 | ~30 | Codex |
| DB | `supabase/migrations/088_maintenance_fee_bill_import.sql` | RPC `import_maintenance_fee_bill` (§2.1.2) | ~180 | Codex (적용은 크로미·대장 승인 후) |
| 설정(수정) | `next.config.ts` | `HEAVY_ROUTES`에 `'/api/maintenance-fees/import'` 1줄 추가 (F9) | +1 | Codex |
| 테스트 | `src/lib/maintenance-fees/bill-import.test.ts` | 파서·검산 (§4.1) | ~250 | Codex |
| 테스트 | `src/lib/maintenance-fees/bill-match.test.ts` | 매칭·결정 검증 | ~200 | Codex |
| 테스트 | `src/lib/maintenance-fees/preview-token.test.ts` | 서명·변조·만료·사용자 | ~80 | Codex |
| 테스트 | `src/lib/maintenance-fees/bill-import.pdf.test.ts` | fixture 있을 때만 `extractText`→`parseBill`→`verifyBill` | ~40 | Codex |
| hooks | `src/hooks/use-fee-bill-import.ts` | 단계(상태 기계)·업로드·결정·동의·저장 호출 | ~180 | Claude |
| components | `src/components/maintenance-fees/bill-import/bill-import-modal.tsx` | 단계별 화면 조립(공용 `Modal` size `xl`) | ~150 | Claude |
| components | `.../bill-import/bill-upload-step.tsx` | 파일 선택·분석 중 표시 | ~80 | Claude |
| components | `.../bill-import/bill-check-panel.tsx` | 월·합계·네 식 결과·실패 사유·경고 | ~110 | Claude |
| components | `.../bill-import/bill-mapping-table.tsx` | 행별 매핑 선택·이름 변경 체크·기존값→새값 | ~200 | Claude |
| components | `.../bill-import/bill-overwrite-notice.tsx` | 덮어쓰기 대상 요약 + 동의 체크 | ~60 | Claude |
| components(수정) | `src/components/maintenance-fees/maintenance-fees-view.tsx` | "PDF에서 불러오기" 버튼·모달 마운트·성공 후 이동 (171 → ~195줄) | +25 | Claude |

- 라우트는 **얇게**: 가드·입력·응답만. DB 접근과 오류 변환은 `bill-import-service.ts` 하나로 모은다(라우트 2개가 같은 일을 두 벌 갖지 않게).
- 매칭·결정 검증(`checkDecisions`)은 **한 벌**: 화면은 버튼 활성화에, 서버는 거부 판단에 같은 함수를 쓴다. 서버 판단이 최종이다.
- `extract-text.ts`, OCR 모델, 기존 관리비 API 5개는 **수정하지 않는다**.

---

## 2. 데이터 모델

### 2.1 DB

#### 2.1.1 기존 테이블 (변경 없음)

- `maintenance_fee_items` (056·065): `id, name(btrim 1~50, uq btrim(name)), unit, default_unit_price, tax_type('taxable'|'exempt'|'vat', 부가세는 숨김 포함 1개 uq), sort_order, is_active, created_by, created_at, updated_at(트리거)`
- `maintenance_fee_entries` (056): `id, item_id(FK restrict), month 'YYYY-MM', usage numeric(15,3), unit_price numeric(15,2), amount numeric(15,0), amount_overridden, memo, created_by, updated_by, created_at, updated_at(트리거), unique(item_id, month)`
- 두 테이블 모두 RLS on + 사용자 정책 0개 → **service role 전용**. 새 테이블 없음.

#### 2.1.2 신규 RPC — `088_maintenance_fee_bill_import.sql`

```
public.import_maintenance_fee_bill(
  p_month    text,    -- 'YYYY-MM'
  p_user     uuid,    -- 작업자(created_by/updated_by)
  p_payload  jsonb    -- 아래 구조 (서버가 검증을 마친 값만 넣는다)
) returns jsonb       -- { created_item_ids: uuid[], renamed: int, inserted: int, updated: int }
language plpgsql  set search_path = public
revoke all ... from public, anon, authenticated;  grant execute ... to service_role;   (065 방식)
```

`p_payload`:
```jsonc
{
  "new_items":  [{ "ref": "n0", "name": "세대전기료", "tax_type": "taxable" }],
  "renames":    [{ "id": "<uuid>", "name": "세대전기료" }],
  "expected_items":   [{ "id": "<uuid>", "updated_at": "<ts>", "tax_type": "taxable" }],   // 연결·이름변경 대상 기존 항목 전부
  "expected_entries": [{ "item_id": "<uuid>", "updated_at": "<ts>" | null }],            // 쓰기 대상 기존 항목의 미리보기 시점 상태(null=부재)
  "entries": [{ "item": { "id": "<uuid>" } | { "ref": "n0" },
                "usage": 264.7 | null, "unit_price": null, "amount": 40660, "amount_overridden": false }]
}
```

트랜잭션 순서(어느 단계든 실패 시 **전체 롤백**):
1. `lock table public.maintenance_fee_items in share row exclusive mode` — 동시 항목 생성·이름 변경을 직렬화(200 상한·이름 충돌 보호).
2. `expected_items` 각각 `select … for update` → 없음/`is_active=false`/`updated_at` 다름/`tax_type` 다름 → `raise … using errcode='MF002'`(항목 변경·숨김).
3. 대상 월 쓰기 대상 기록 `select … for update` → `expected_entries`와 비교: 있었는데 없음·`updated_at` 다름, 없었는데 생김 → `MF001`(기록 충돌).
4. 상한: `count(*) + cardinality(new_items) > 200` → `MF003`.
5. 이름 충돌(비교 키 = `regexp_replace(btrim(name), '\s', '', 'g')`, 앱이 NFC로 저장하므로 DB에서 normalize 불필요): 새 이름·변경 이름이 **숨김 포함** 다른 항목의 키와 같거나, 요청 안에서 서로 같으면 `MF004`. (`btrim` 유일 인덱스 위반은 23505로 자연 발생 → 기존 `itemUniqueMessage`로 변환)
6. `renames` 적용 → `new_items` insert(`sort_order = max+1`부터 순서대로, `created_by = p_user`) — 부가세 중복은 23505(`uq_maintenance_fee_items_vat`).
7. `entries` upsert: 기존 행은 `usage, unit_price=null, amount, amount_overridden=false, updated_by` **갱신(메모는 보존)**, 없으면 insert(`created_by, updated_by`). 대상 밖 기록은 건드리지 않는다.

> 되돌리기: `drop function public.import_maintenance_fee_bill(text, uuid, jsonb);` (테이블 변경 없음 → 옛 코드와 호환)

오류 코드 → HTTP 변환(`bill-import-service.ts` 단일 위치):

| SQLSTATE | HTTP | 사용자 문구 |
|---|---|---|
| `MF001` | 409 | 분석 뒤 이 달 기록이 바뀌었습니다. 다시 분석해 주세요. |
| `MF002` | 409 | 분석 뒤 항목이 바뀌거나 숨겨졌습니다. 다시 분석해 주세요. |
| `MF003` | 409 | 항목은 최대 200개까지 등록할 수 있습니다. 쓰지 않는 항목을 삭제해 주세요. (기존 문구) |
| `MF004` | 409 | '{이름}'과(와) 같은 이름의 항목이 있습니다(숨긴 항목 포함). 항목 관리에서 확인해 주세요. |
| `23505` | 409 | `itemUniqueMessage(error)` (부가세 1개 / 같은 이름) |
| 그 외 | 500 | 관리비를 저장하지 못했습니다. 변경은 모두 취소됐습니다. |

### 2.2 타입 정의 — `bill-import-types.ts` (계약 원문)

```ts
import type { FeeItem, TaxType } from './types';

/** 고지서 한 줄(항목) — 부가세는 source:'vat' 합성 행으로 같은 배열에 넣어 매핑 UI를 하나로 */
export interface BillRow {
  index: number;            // 0부터, 결정(decision)이 가리키는 키
  name: string;             // normalizeItemName 적용 후 (예: '일반관리비(과)')
  key: string;              // itemKey(name) — 비교 키
  amount: number;           // 원 단위 정수, 음수 허용
  taxType: TaxType;         // 'taxable'|'exempt' (line) / 'vat' (source:'vat')
  usage: number | null;     // 세대전기료 행에만, 검증된 경우
  source: 'line' | 'vat';
}

export interface BillTotals {
  supply: number;        // 공급가액
  vat: number;           // 부가세
  taxableTotal: number;  // 과세합
  exemptTotal: number;   // 비과세합 (고지서 라벨 '비과세')
  grandTotal: number;    // 당월부과액계 (월분 직후 금액)
  other: number;         // 기타항목 — 0 이 아니면 차단
}

export type BillCheckId = 'supply' | 'taxTotal' | 'exemptTotal' | 'grandTotal';
export interface BillCheck {
  id: BillCheckId;
  label: string;         // '과세 항목 합 = 공급가액' 등
  left: number;          // 계산값
  right: number;         // 고지서값
  ok: boolean;
}

export type BillIssueCode =
  | 'month_missing' | 'month_ambiguous'
  | 'rows_missing' | 'row_invalid' | 'row_tax_conflict'      // 이름 괄호 (과)/(비) 와 끝 표지 불일치
  | 'total_missing' | 'total_ambiguous' | 'other_nonzero'
  | 'check_failed'
  | 'usage_unverified'                                        // 경고: 사용량 미기록
  | 'vat_hidden';                                             // 숨긴 부가세 항목 존재 → 항목 관리에서 해결
export interface BillIssue { code: BillIssueCode; severity: 'error' | 'warning'; message: string }

export interface ParsedBill {          // parseBill 결과 (실패 칸은 null)
  month: string | null;
  rows: BillRow[];
  totals: { [K in keyof BillTotals]: number | null };
  usage: number | null;                // 전기 당월사용량(검증 통과분)
  issues: BillIssue[];
}

export type RowMatchStatus = 'matched' | 'ambiguous' | 'unmatched' | 'tax_mismatch';
export interface RowMatch {
  rowIndex: number;
  status: RowMatchStatus;
  itemId: string | null;     // matched 일 때만 자동 선택
  candidateIds: string[];    // 같은 키의 활성 항목(ambiguous/tax_mismatch 설명용)
}

/** 화면이 기존값→새값을 그리는 데 쓰는 대상 월 기록 (항목별) */
export interface ExistingEntry {
  itemId: string;
  amount: number;
  usage: number | null;
  unitPrice: number | null;
  amountOverridden: boolean;
}

export interface BillImportPreview {
  token: string | null;              // 차단 오류가 하나라도 있으면 null (저장 불가)
  expiresAt: string | null;          // ISO
  month: string | null;
  rows: BillRow[];
  totals: ParsedBill['totals'];
  checks: BillCheck[];
  issues: BillIssue[];
  items: FeeItem[];                  // 전체(숨김 포함) — 이름 충돌 안내용. 선택 후보는 is_active 만
  matches: RowMatch[];
  existing: ExistingEntry[];         // 대상 월 기존 기록 전부
}

export type RowDecision =
  | { rowIndex: number; mode: 'existing'; itemId: string; rename: boolean }
  | { rowIndex: number; mode: 'new' };

export interface BillCommitInput {
  token: string;
  decisions: RowDecision[];          // rows 전부에 정확히 1개씩
  overwrite: boolean;                // 기존 기록이 있는 항목에 쓰면 true 필수
}

export interface BillCommitResult {
  month: string;
  createdItems: number;
  renamedItems: number;
  insertedEntries: number;
  updatedEntries: number;
}

/** checkDecisions 결과 — 화면은 blockers 로 저장 버튼·안내, 서버는 첫 blocker 로 400 */
export interface DecisionCheck {
  ok: boolean;
  blockers: { rowIndex: number | null; message: string }[];
  overwriteTargets: { rowIndex: number; itemId: string; before: ExistingEntry; afterAmount: number }[];
}
```

토큰 페이로드(서버 내부, 화면은 불투명 문자열로만 다룸):
```ts
interface PreviewTokenPayload {
  v: 1; uid: string; iat: number; exp: number;          // exp = iat + 1800 (30분)
  month: string; rows: BillRow[]; totals: BillTotals;
  items: { id: string; name: string; tax_type: TaxType; is_active: boolean; updated_at: string }[];  // 전체 스냅샷
  entries: { item_id: string; updated_at: string }[];   // 대상 월 기존 기록 스냅샷
}
```

---

## 3. 핵심 규칙

### 3.1 저장 의미 (기존 `resolveAmount` 의미 유지)

| 행 | usage | unit_price | amount | amount_overridden |
|---|---|---|---|---|
| 일반 항목 | null | **null** | 고지서 금액 | false |
| 세대전기료(키 `세대전기료` 정확히 1행) | 검증된 전기 사용량 또는 null | **null** | 고지서 금액 | false |
| 부가세(source `vat`) | null | null | 고지서 부가세 | false |

- 덮어쓰기에도 기존 단가를 남기지 않는다(`unit_price=null`). 서버는 저장 직전 각 행에 `resolveAmount`를 호출해 결과가 고지서 금액과 같은지 확인한다(단일 기준 재사용).
- 기존 기록의 **메모는 보존**한다(§6 Q3).

### 3.2 파서 규칙 (`bill-import.ts`)

1. **정규화** `normalizeBillText(raw)`: NFC → `[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]` 및 보이지 않는 문자(`normalizeItemName`과 같은 집합)를 **빈 문자열로 제거**(공백으로 바꾸지 않음 — F1의 `부\u0001가\u0001세`) → 연속 공백 1칸. 줄바꿈 유무에 의존하지 않는다.
2. **금액 토큰**: `-?\d{1,3}(?:,\d{3})+|-?\d+`, 라벨 뒤 금액은 뒤에 `[\d,]`가 오지 않아야 채택(`(?![\d,])`). 범위·자릿수는 `validate.ts`의 `optNum`(금액 ±1e13·정수, 사용량 0~USAGE_MAX·소수 3자리)으로 검사 → 실패 시 `row_invalid`/`total_missing`.
3. **월**: `(20\d{2})\s*년\s*(\d{1,2})\s*월\s*분` 전 출현 수집 → 서로 다른 값이 둘 이상 `month_ambiguous`, 없음 `month_missing`, 1~12 밖 `month_missing`. 적힌 달 그대로 `YYYY-MM`.
4. **합계**(라벨 바로 뒤 금액만, 동일 값 중복은 허용·다른 값이면 `total_ambiguous`):
   - 공급가액 `공급가액\s*<금액>` / 부가세 `부가세\s*<금액>` / 과세합 `(?<!비)과세합\s*<금액>` / 비과세합 `비과세합?\s*<금액>` / 기타항목 `기타항목\s*<금액>`
   - 당월부과액계: 월 토큰 직후 `\s*(\d{1,3}(?:,\d{3})+)` (쉼표 묶음 필수, F5 — 뒤에 숫자가 붙어 있어도 쉼표 묶음 규칙으로 끊는다)
   - 기타항목 ≠ 0 → `other_nonzero`(차단, 저장 의미가 정해지지 않음)
5. **항목 구간**: 끝 = 항목 구간의 `공급가액 <금액>` 시작 위치(F3: 합계 라벨이 항목 쌍으로 오인되지 않게). 시작 = 끝 앞의 마지막 `\d+동\s*\d+호` 직후. 그 뒤가 입주자명으로 시작하면 제거 — 입주자명 후보 = 문서에서 `㎡` 직후~첫 숫자 앞 문자열(숫자 미포함 2~60자).
6. **항목 쌍**: 구간에서 `(<이름>)\s*(<금액>)\s*(과|비)` 를 왼쪽부터 반복. 이름 = 숫자·쉼표를 포함하지 않는 가장 짧은 문자열(앞 쌍의 과/비 표지 뒤부터). 이름에 `(과)`/`(비)`가 있고 끝 표지와 다르면 `row_tax_conflict`. 이름은 `normalizeItemName` 적용, 50자 초과 `row_invalid`. 한 줄 두 쌍·공백 유무 모두 같은 규칙으로 처리.
7. **부가세 행**: 합계의 부가세가 있으면 `{source:'vat', name:'부가세', taxType:'vat', amount: vat}` 를 rows 끝에 추가. 과세 항목 합에 넣지 않는다.
8. **전기 사용량**: `전기\s+(<수>)\s+(<수>)\s+(<수>)` (`<수>`=`\d+(?:\.\d+)?`) 출현이 정확히 1개이고 `round3(당월−전월) === 사용량` 이면 채택, 키가 `세대전기료`인 행이 정확히 1개일 때 그 행의 `usage`. 아니면 null + `usage_unverified`(경고, 저장 막지 않음).
9. **검산** `verifyBill(parsed)`: 정수 원 단위로 네 식을 계산해 `checks` 생성, 하나라도 `ok=false`면 `check_failed`. 필수값(월·과세 또는 비과세 행 ≥1·합계 5개) 하나라도 없으면 계산 전 차단. **차단(severity:error) 이슈가 하나라도 있으면 저장 불가**, 안내 문구 끝에 항상 "직접 입력해 주세요".

> 지원 서식: 2026-11 fixture와 같은 관리사무소 고지서. 다른 서식·OCR 결과는 위 규칙에서 필수값 누락·검산 실패로 **안전하게 차단**된다(틀린 값이 저장되는 경로는 없다).

### 3.3 매칭·결정 규칙 (`bill-match.ts`)

- `itemKey(s) = normalizeItemName(s).replace(/\s/g, '')`
- `matchRows(rows, items)`: 후보는 `is_active=true`만. 같은 키 활성 항목 0개 `unmatched` / 1개이고 구분 같음 `matched` / 1개인데 구분 다름 `tax_mismatch`(자동 선택 안 함) / 2개 이상 `ambiguous`(자동 선택 안 함). 부가세 행은 활성 `vat` 항목이 있으면 그것과 `matched`(이름 무관), 숨긴 `vat`만 있으면 `vat_hidden` 이슈.
- `checkDecisions(preview, decisions, overwrite)` — 화면·서버 공용, 위반은 모두 blocker:
  1. rows 전부에 결정이 정확히 1개, 모르는 rowIndex 없음
  2. `existing`: 항목이 존재·활성·**구분 일치**(불일치 → "항목 관리에서 '{이름}'의 구분을 {과세/비과세}로 바꿔 주세요")
  3. 서로 다른 행이 같은 항목을 가리키지 않음
  4. `new`: 같은 키 항목(숨김 포함)이 없고, 요청 안의 다른 새 이름·변경 이름과도 키가 겹치지 않음. 부가세 `new`는 `vat` 항목이 하나도 없을 때만.
  5. `rename=true`: 새 이름 키가 자기 자신 외 항목(숨김 포함)과 겹치지 않음. 이름이 이미 같으면 무시(변경 없음).
  6. 항목 수 + 새 항목 수 ≤ 200
  7. 기존 기록이 있는 항목에 쓰는 결정이 하나라도 있으면 `overwrite=true` 필수 → 아니면 "기존 기록을 덮어쓰려면 동의해 주세요"
  8. 미리보기에 차단 이슈가 있으면 즉시 blocker

### 3.4 서명 토큰 (`preview-token.ts`)

- 형식 `base64url(JSON payload).base64url(HMAC-SHA256)` (csrf.ts 선례). 키 = `HMAC(CSRF_SECRET || JWT_SECRET, 'clio:fee-bill-import:v1')` — CSRF와 **용도 분리**. 시크릿 없으면 503 `보안 설정이 필요합니다.`(csrf.ts와 같은 문구).
- 검증: 길이 ≤ 200,000자 · 세그먼트 2개 · `timingSafeEqual` · `v===1` · `uid === gate.userId` · `exp > now`.
- 재사용(replay) 방지는 별도 저장소 없이 **스냅샷 충돌로 자연 차단**: 같은 토큰을 두 번 커밋하면 두 번째는 대상 기록이 "부재였는데 생김" 또는 `updated_at` 변경 → `MF001` 409.
- 서버 저장 미리보기(테이블) 대신 토큰을 택한 이유: 테이블은 만료 정리(수명주기)·마이그레이션·고아 데이터가 생긴다. 토큰은 상태가 없고 위변조는 서명이 막는다.

---

## 4. API 스펙

공통: 응답은 기존 `ok()`/`fail()` 형태 — 성공 `{ "success": true, "data": … }`, 실패 `{ "success": false, "error": "사용자 문구" }`. 가드 실패 응답은 `feeMutationGate`가 만드는 기존 형태 그대로(401 미로그인, 403 출처·CSRF(`code: "csrf_invalid"`)·비활성·관리자 아님).

### 4.1 `POST /api/maintenance-fees/import` — 분석(저장 없음)

- **인증**: 필요 — `feeMutationGate`(로그인 + 출처 + CSRF + 활성 사용자 + 시스템 관리자 `role='admin'`). 파일·텍스트 처리 전에 가드를 먼저 통과해야 한다.
- **설정**: `export const maxDuration = 300` (OCR 폴백, 기존 OCR 라우트와 같음). `next.config.ts` `HEAVY_ROUTES` 등록.
- **Request**: `multipart/form-data`, 필드 `file` 1개(PDF). 헤더 `X-CSRF-Token`(클라이언트는 `csrfFetch` 사용).
- **서버 검증 순서** (`readBillUpload`):
  1. formData 실패 → 400 `파일을 읽을 수 없습니다.`
  2. `file`이 File 아님/없음, 또는 `file` 필드가 2개 이상 → 400 `PDF 파일 하나를 첨부해 주세요.`
  3. `validateFile(file)` 실패 → 400 (기존 문구)
  4. 확장자가 `pdf`가 아니거나, MIME이 `application/pdf`·빈 값 외의 값 → 400 `PDF 파일만 불러올 수 있습니다.`
  5. `size > 4 * 1024 * 1024` → 413 `파일이 4MB를 넘습니다.`
  6. 앞 5바이트 `%PDF-` 아님 → 400 `PDF 파일이 아닙니다.`
- **처리**: `runAiBudget({ admin: gate.db, actorId: gate.userId, bucket: 'ai:ocr', internal: false }, …)` 안에서 `extractText(buffer, 'application/pdf', 'bill.pdf')` (사용자 파일명은 추출기에 넘기지 않는다) → 빈 텍스트면 422 `고지서에서 글자를 읽지 못했습니다. 직접 입력해 주세요.` → `buildPreview`.
- **Response 200** `{ success: true, data: BillImportPreview }` — 검산 실패·필수값 누락이어도 **200 + issues + token:null** (화면이 사유를 보여줘야 하므로).
- **실패**: 400 / 413 / 422(추출 실패) / 429·503(AI 예산 — `runAiBudget` 기존 응답) / 500 `고지서를 분석하지 못했습니다.`(DB 조회 실패 포함)
- 로그: 고지서 텍스트·파일명·금액을 로그에 남기지 않는다(입주자 정보 포함).

### 4.2 `POST /api/maintenance-fees/import/commit` — 원자적 저장

- **인증**: 필요 — `feeMutationGate`(4.1과 동일).
- **Request** `application/json` (`BillCommitInput`):
```json
{
  "token": "eyJ2Ijox….Q2xp…",
  "decisions": [
    { "rowIndex": 0, "mode": "existing", "itemId": "7b0c…", "rename": false },
    { "rowIndex": 6, "mode": "existing", "itemId": "a1d2…", "rename": true },
    { "rowIndex": 9, "mode": "new" }
  ],
  "overwrite": true
}
```
- **서버 검증 순서**:
  1. 본문 형식: 객체, `token` 문자열(≤200,000자), `decisions` 배열(1~60개), 각 원소 `rowIndex` 정수·`mode` 열거·`itemId` UUID(`isUuid`)·`rename` boolean, `overwrite` boolean, 그 외 키 거부 → 400 `요청 형식이 올바르지 않습니다.`
  2. `verifyPreviewToken` 실패(서명·형식·사용자) → 400 `분석 정보가 올바르지 않습니다. 다시 분석해 주세요.` / 만료 → 409 `분석한 지 30분이 지났습니다. 다시 분석해 주세요.`
  3. 토큰의 rows·totals로 `verifyBill` 재실행(클라이언트 성공 플래그 없음 — 받지도 않는다) → 실패 시 400 `검산이 맞지 않아 저장할 수 없습니다. 직접 입력해 주세요.`
  4. DB 재조회(항목 전체 `ITEM_SELECT, updated_at` ≤ `MAX_ITEMS+1`, 대상 월 기록) → `checkDecisions` 재실행 → 첫 blocker 400 (충돌성 사유는 409)
  5. 각 행 `resolveAmount` 확인 → RPC 호출(§2.1.2, `expected_*`는 **토큰 스냅샷**으로 채움 — 사용자가 본 상태 기준)
- **Response 200** `{ success: true, data: BillCommitResult }`
- **실패**: 400(형식·서명·검산·결정) / 409(만료·`MF001~004`·23505 — 화면은 "다시 분석" 안내) / 500(`관리비를 저장하지 못했습니다. 변경은 모두 취소됐습니다.`)

> 기획서 대비 변경: 기획은 "제출된 월·행·합계·스냅샷을 서명 데이터와 대조"였으나, **제출받지 않고 서명된 토큰 값만 사용**한다. 대조할 사본 자체가 없으므로 변조 경로가 더 좁고, 본문·중복 검증 코드가 줄어든다(같은 보장 이상).

### 4.3 기존 API — 변경 없음

`GET/POST /entries`, `PATCH/DELETE /entries/[id]`, `GET/POST /items`, `PATCH/DELETE /items/[id]`, `PUT /items/order`. 저장 후 화면 갱신은 기존 `GET /items`·`GET /entries?year=` 재조회로 한다.

---

## 5. 구현 순서 (백엔드 → UI)

| 단계 | 담당 | 작업 | 완료 기준 |
|---|---|---|---|
| B1 | Codex | `bill-import-types.ts` | 타입 컴파일, 이 문서 §2.2와 동일 |
| B2 | Codex | `bill-import.ts` + `bill-import.test.ts` | §5.1 단위 테스트 목록 전부 통과 |
| B3 | Codex | `bill-match.ts` + 테스트 | 모호·숨김·부가세·구분 불일치·중복 연결·200 상한·덮어쓰기 동의 |
| B4 | Codex | `file-signature.ts`, `bill-upload.ts`, `preview-token.ts` + 테스트 | 변조 1바이트·다른 uid·만료·키 없음 503 |
| B5 | Codex | `088_maintenance_fee_bill_import.sql` (**파일만**) | 운영 적용 금지. 크로미가 preview/로컬 DB에서 begin…rollback 검증 |
| B6 | Codex | `bill-import-service.ts`, 두 라우트, `next.config.ts` 1줄 | `npm run typecheck`·`npm test` 통과 |
| B7 | Codex | `bill-import.pdf.test.ts` | fixture 있으면 11월분 전체 검산 통과, 없으면 skip |
| — | — | **B 단계 끝에서 계약 동결** — 이후 타입·응답 변경은 이 문서 수정 후에만 | |
| U1 | Claude | `use-fee-bill-import.ts` (단계: `idle → analyzing → review → saving`, 오류 시 이전 단계 유지) | 업로드는 `csrfFetch`(FormData), 커밋은 `apiMutate`. 언마운트 시 `AbortController` 취소 |
| U2 | Claude | `bill-upload-step`, `bill-check-panel` | 네 식 표·실패 사유·경고 표시 |
| U3 | Claude | `bill-mapping-table`, `bill-overwrite-notice` | 후보는 활성 항목만, 구분별 묶음, `checkDecisions` blocker를 행 옆에 표시 |
| U4 | Claude | `bill-import-modal` + `maintenance-fees-view` 연결 | 저장 버튼 비활성: blocker 있음·검산 실패·`token=null`·처리 중. 409면 "다시 분석" 버튼 |
| U5 | Claude | 성공 후 이동 | 모달 닫기 → `setYear/setMonthNo` 대상 월, 같은 연도면 `reload()` 호출, 다른 연도면 연도 변경 재조회에 맡김 → 성공 토스트 |
| V | 크로미 | 검증 | §5.1 |

UI 규칙: 공용 `Modal`(size `xl`)·`csrfFetch` 사용. 간격은 `gap`/`padding` 최소 10px(`gap-2.5`/`p-2.5` 이상), `m*`/`space-*` 유틸 금지. 금액은 기존 `format.ts` 포맷터. 숫자 편집 칸이 없으므로 `NumberInput`은 쓰지 않는다(§6 Q2).

### 5.1 검증 계획

- **단위(Codex)**: 11월분 정상 / 네 식 각각 1원 어긋남 → 해당 check 실패 / 월·각 합계 누락 / 월 두 개 다름 / 한 줄 두 쌍 / 공백 전혀 없는 텍스트 / `\u0001` 포함 원문 / 음수(`관리비공제 -13,760 과`) / 이름 괄호 표지 충돌 / 사용량 있음·지침 불일치·없음 / 기타항목 ≠ 0 / `부가세 14,700 비`가 항목으로 잡히지 않음(F3 회귀 방지).
- **RPC(크로미, 승인 후)**: preview 또는 로컬 DB에서 `begin; … rollback;` 으로 ① 정상 ② 기록 동시 수정 MF001 ③ 항목 숨김 MF002 ④ 200 상한 MF003 ⑤ 공백만 다른 이름 MF004 ⑥ 숨긴 부가세 존재 시 부가세 생성 23505 ⑦ 중간 실패 시 항목 생성까지 전부 롤백.
- **운영 실화면(완료 조건, 규칙 0-1)**: 088 적용 → 배포 → 실제 11월분 PDF로 분석 → 검산 4식 초록 → 매핑 → 저장 → 당월집계 화면의 9개 항목·부가세·합계 174,830 을 **눈으로 확인**. 이미 11월 기록이 있으면 덮어쓰기 동의 흐름까지. 로그인 필요 시 대장에게 확인 요청.
- **적대적 검토**: 구현 후 병렬 리뷰 에이전트로 "토큰 변조·재사용·IDOR·동시 커밋·숨김 항목 우회·OCR 다른 서식" 반례 탐색.

---

## 6. 대장 확인 필요 (구현 전)

| # | 질문 | 크로미 제안 |
|---|---|---|
| Q1 | 기획의 "성공 시 **월별 탭**과 대상 연·월로 이동" — 화면의 '월별' 라벨은 연간 표(`yearly`)이고, 그 달 상세는 '당월집계'(`monthly`)입니다(F16). | **당월집계 탭 + 대상 월**(방금 저장한 9개 항목·합계를 바로 확인). 월별(연간 표)을 원하시면 그쪽으로 |
| Q2 | 기획은 `NumberInput` 사용을 적었으나, 금액을 모달에서 고치게 하면 "PDF에서 읽은 값"이라는 서명 보장이 깨집니다. | 금액은 읽기 전용, `NumberInput` 미사용. 틀리면 저장 후 기존 입력 화면에서 수정 |
| Q3 | 덮어쓰기 시 기존 **메모** 처리(기획에 없음) | 보존(사람이 쓴 메모를 고지서가 지우지 않게) |

---

## 7. 위험과 한계

| # | 위험 | 영향 | 대응 |
|---|---|---|---|
| R1 | 당월부과액계 라벨이 텍스트층에 없어 "월분 직후 금액"으로 정함(F5). 미납액이 있는 달의 머리말 열 순서는 미확인 | 잘못 집으면 네 번째 식이 실패 → **저장 차단**(틀린 저장 아님) | 실패 사례가 나오면 fixture 추가 후 규칙 보강 |
| R2 | 첫 항목 앞 입주자명 제거 규칙은 이 서식 전용(§3.2-5) | 실패 시 첫 행 이름이 길어져 `unmatched` → 사용자가 기존 항목에 연결(이름 변경 체크는 기본 꺼짐) | fixture 테스트로 `'일반관리비(과)'` 고정 |
| R3 | 스캔 PDF는 OCR 결과 모양이 다름 | 대부분 검산 실패로 차단 | 안내 "직접 입력해 주세요" |
| R4 | 기존 `POST /items`는 개수 확인과 insert가 분리돼 있어 동시 생성 시 상한을 1개 넘길 수 있음(기존 결함, 범위 밖) | 이 기능의 RPC는 테이블 잠금으로 보호됨 | 별도 과제로 보고 |

---

## 8. 절대규칙 준수 체크리스트

| 원칙 | 설계 반영 | 구현 후 확인 |
|---|---|---|
| 1. 500줄 제한 | 모든 신규 파일 ≤ 250줄 예상, 기획 기준 400줄 이하. `maintenance-fees-view.tsx` 171 → ~195 | ☐ `wc -l` 전수 |
| 2. 단일 책임 | 파싱(bill-import) / 매칭·결정(bill-match) / 서명(preview-token) / 업로드 검증(bill-upload) / DB·RPC(service) / 라우트(가드·입출력) / 상태(hook) / UI(컴포넌트 5개) 분리 | ☐ UI 파일에 fetch 없음, 라우트에 SQL 조립 없음 |
| 3. 서버 검증·보안 | 두 API `feeMutationGate`(인증·출처·CSRF·활성·관리자) · 파일 4MB·MIME·확장자·`%PDF-` · 커밋은 토큰 서명·만료·사용자 바인딩 · 검산·결정 서버 재실행 · 금액·사용량 기존 범위 검사 · RPC는 service_role 전용·search_path 고정 · 시크릿 코드 미기재·로그에 고지서 내용 미기록 · XSS: 항목명은 React 텍스트로만 렌더(`dangerouslySetInnerHTML` 금지) · SQL: RPC 파라미터 바인딩만 | ☐ API 보안 체크리스트(인증 없는 변이·dead endpoint) 전체 `app/api` 대상 |
| 4. 성능 | 분석 1회 = 추출 1회 + DB 조회 2회(항목 ≤200, 대상 월 기록) · 커밋 = 조회 2회 + RPC 1회(N+1 없음, 항목별 개별 insert 없음) · 필요한 컬럼만 select · 저장 후 재조회는 기존 `reload` 1회 · 토큰 ≤ 200KB | ☐ 네트워크 탭에서 중복 호출 없음 |
| 5. 폴더 구조 | 순수·서버 로직 `lib/maintenance-fees`, 범용 `lib/utils`, 상태 `hooks`, UI `components/maintenance-fees/bill-import`, 라우트 `app/api/maintenance-fees/import`, DB `supabase/migrations` | ☐ |
| 규칙 0 (로컬≠운영) | HEAVY_ROUTES 등록(F9) · 4.5MB 본문 한도(F10) · 시크릿 존재(F13) · 088 운영 적용 · 운영 실화면 확인 | ☐ 운영에서 11월분 저장 결과 눈으로 확인 |
| 수명주기 | 업로드 파일은 메모리에서만 처리·저장 안 함(고아 없음) · 미리보기는 상태 없는 토큰(정리 불필요) · 새 항목은 기존 항목 관리에서 숨김/삭제 가능 | ☐ |
