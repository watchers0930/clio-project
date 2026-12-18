# 관리비 고지서 PDF 불러오기 — 백엔드 교차검수 (Claude → Codex)

> 대상: `feat/fee-bill-import` 커밋 안 된 변경분 중 백엔드(`app/api/`, `lib/`, `actions/`, `types/`, `schemas/`, `supabase/`, `prisma/`)
> 기준: `docs/02-design/features/fee-bill-import.design.md` (설계서), 플랫폼 5대 원칙
> 작성: 2026-12-18 · 코드는 수정하지 않음(리뷰만)

## 0. 결론

- **설계서가 Codex에 맡긴 백엔드 중 절반 이상이 없다(H1).** 지금 있는 것은 순수 lib 6개뿐이고, API 라우트 2개·서비스·RPC 마이그레이션·`next.config.ts` 등록·테스트 4개가 모두 빠져 있다. 화면 훅은 없는 API를 호출하므로 **기능 전체가 동작하지 않는다**. 인증·CSRF·AI 예산·트랜잭션·동시성 같은 보안 핵심은 전부 빠진 코드 쪽에 있어서 **이번 검수로는 확인할 수 없다.**
- 있는 lib 코드는 품질이 좋다. **실제 11월분 고지서 PDF로 직접 돌려 보니** 월·합계 6개·9개 항목·부가세·전기 사용량(264.7)·네 식 검산이 설계서 F7 정답값과 모두 일치했다(§3).
- 그 밖의 지적: MED 5건, LOW 3건. 그중 **M1(이름에 숫자가 있으면 이름이 잘리는데 검산이 못 잡음)은 직접 실행해 확인**했다.

| 심각도 | 건수 | 항목 |
|---|---|---|
| HIGH | 1 | H1 설계 산출물 누락(라우트·서비스·RPC·설정·테스트) |
| MED | 5 | M1 이름 잘림 · M2 시크릿 누락이 503이 아님 · M3 `vat_hidden` 미구현 · M4 범위 검사 기준 중복 · M5 토큰에 파싱 이슈가 없음 |
| LOW | 3 | L1 업로드 메모리 · L2 확장자 판정 · L3 범위 밖 월로 당월부과액을 뽑음 |

---

## 1. 검수 범위와 사실 확인

| 항목 | 결과 | 근거 |
|---|---|---|
| 변경 파일(백엔드) | 신규 6개: `bill-import-types.ts`(18줄) · `bill-import.ts`(76) · `bill-match.ts`(50) · `bill-upload.ts`(20) · `preview-token.ts`(34) · `utils/file-signature.ts`(4) | ✅ `git status`, `wc -l` |
| `app/api/maintenance-fees/import/**` | **없음** (`entries`, `items`만 존재) | ✅ `ls src/app/api/maintenance-fees/` |
| `bill-import-service.ts` | **없음** | ✅ `ls src/lib/maintenance-fees/` |
| `supabase/migrations/088_*.sql` | **없음** (마지막 087) | ✅ `ls supabase/migrations` |
| `next.config.ts` `HEAVY_ROUTES` 등록 | **없음** | ✅ `grep maintenance-fees next.config.ts` 결과 0줄 |
| `validate.ts` `optNum`·상한 export | **안 됨** (`git diff` 변경 없음, `optNum` 비공개 유지 `validate.ts:40`) | ✅ |
| 테스트 4개(`bill-import`·`bill-match`·`preview-token`·`bill-import.pdf`) | **없음** | ✅ |
| `actions/`, `types/`, `schemas/`, `prisma/` | 변경 없음 | ✅ |
| 타입 계약(§2.2)과 `bill-import-types.ts` | 필드·유니온 전부 같음 | ✅ 줄 단위 대조 |
| PDF 매직바이트 공용 함수 중복 | 없음(신규 `file-signature.ts`만 PDF 검사) | ✅ `grep 0x25/%PDF/magic` |
| 실데이터 파서 검증 | 통과(§3) | ✅ 로컬 `extractText` → `parseBill` → `verifyBill` 실행 |
| 운영 env(`CSRF_SECRET`/`JWT_SECRET`) | ⚠️ 미확인(설계서 F13와 같은 상태, 배포 전 확인 필요) | — |

---

## 2. 지적 사항

### [HIGH] H1. 설계서 §1.2·§5(B5~B7)의 Codex 산출물 누락 — 기능 전체가 동작하지 않음

- **파일:라인**: `src/hooks/use-fee-bill-import.ts:12-13`(호출 대상) ↔ 존재하지 않는 `src/app/api/maintenance-fees/import/route.ts`, `.../import/commit/route.ts`
- **문제**
  1. 훅이 `POST /api/maintenance-fees/import`, `/import/commit`을 호출하지만 라우트가 없어 **404**가 난다. 화면에는 "고지서를 분석하지 못했습니다"만 보인다.
  2. 다음 파일이 없다.
     - `bill-import-service.ts` — `buildPreview`·`commitImport`, 오류 코드를 HTTP로 바꾸는 단일 위치
     - `088_maintenance_fee_bill_import.sql` — 원자적 저장, 잠금, 스냅샷 비교, 200개 상한, 이름 충돌 검사
     - `next.config.ts` `HEAVY_ROUTES` 등록(F9) — 빠지면 **로컬에서는 되고 운영에서만 pdfjs 런타임 오류**가 난다
     - `validate.ts` export
     - 테스트 4개
  3. 그래서 설계서의 보안 요구가 **하나도 코드로 존재하지 않는다.** `feeMutationGate`(인증·출처·CSRF·관리자), `runAiBudget({bucket:'ai:ocr'})`, `maxDuration=300`, 본문 형식 검증(§4.2-1), "차단 이슈가 있으면 토큰 null", `resolveAmount` 확인, RPC `service_role` 전용 + `search_path` 고정이 모두 여기에 해당한다.
- **수정 제안**: B5~B7을 마저 구현한 뒤 다시 검수한다. 구현할 때 반드시 지킬 점은 §4 체크리스트에 적어 두었다. 088은 설계서대로 **파일만 만들고**, 운영 적용은 preview/로컬에서 `begin…rollback`으로 검증하고 대장 승인을 받은 뒤에 한다.

### [MED] M1. 이름에 숫자·쉼표가 든 항목은 이름 앞이 잘린다 — 검산 안전망이 못 잡는 오류

- **파일:라인**: `src/lib/maintenance-fees/bill-import.ts:39-47`
- **문제**: 항목 쌍 정규식 `([^\d,]+?)\s*(금액)\s*(과|비)`는 이름에 숫자를 허용하지 않는다. 그래서 숫자가 든 이름은 **숫자 뒤부터만** 이름으로 잡힌다. 금액은 그대로라 네 식 검산은 **통과**하고, 틀린 이름이 매핑·새 항목 생성으로 이어진다.
  - 직접 실행으로 확인: 입력 `2단지공용전기 1,000 과` → 결과 행 `단지공용전기:1000`, 이슈는 `usage_unverified`(경고)뿐이고 저장이 막히지 않는다.
  - 같은 원인으로 과/비 표지가 없는 **0원 행은 소리 없이 사라진다.** 입력 `누락항목 0 정상항목 1,000 과` → `누락항목`이 없어지고 검산은 통과한다(0원이라 합계에 영향이 없다).
  - 설계서 §3.2-6이 이름을 "숫자 미포함"으로 정했으니 계약 위반은 아니다. 다만 설계서 §3.2 끝의 "틀린 값이 저장되는 경로는 없다"는 **이름에 대해서는 성립하지 않는다.**
- **수정 제안**: **쌍 연속성 검사**를 추가한다. 항목 구간에서 각 매치의 시작 위치가 직전 매치의 끝(사이에 공백만 허용)과 맞아야 하고, 사이에 공백 아닌 글자가 남으면 `row_invalid`(차단)로 처리한다. 이 한 가지 규칙으로 ① 숫자가 든 이름이 잘리는 경우 ② 표지 없는 행이 사라지는 경우 ③ 알 수 없는 끼어든 글자를 모두 막는다. 정규식에 숫자 허용 예외를 덧붙이는 방식은 탈락이다. 금액과 이름의 경계가 모호해져 다른 오인을 만든다. 회귀 테스트에 위 두 입력을 넣는다.

### [MED] M2. 시크릿이 없으면 일반 `Error`를 던진다 — 설계서의 503이 아니라 500(또는 처리 안 된 예외)

- **파일:라인**: `src/lib/maintenance-fees/preview-token.ts:12`
- **문제**: 설계서 §3.4는 "시크릿이 없으면 503 `보안 설정이 필요합니다.`(csrf.ts와 같은 문구)"라고 정했다. 선례 `src/lib/csrf.ts:8`은 `throw new ApiError('보안 설정이 필요합니다.', 503)`인데, 여기서는 `new Error(...)`라서 라우트가 따로 잡지 않으면 500이 되고 상태 코드로 원인을 구분할 수 없다. 설계서 B4의 완료 기준인 "키 없음 503" 테스트도 없다.
- **수정 제안**: `ApiError(…, 503)`로 바꿔 기존 표준을 따른다. `preview-token.test.ts`에 "env 없음 → 503" 케이스를 추가한다.

### [MED] M3. `vat_hidden` 이슈를 만드는 곳이 없다 — 숨긴 부가세만 있으면 사용자가 원인을 알 수 없음

- **파일:라인**: `src/lib/maintenance-fees/bill-import-types.ts:7`(코드 정의만 있음), `src/lib/maintenance-fees/bill-match.ts:9`, `:38`
- **문제**: 설계서 §3.3은 "숨긴 `vat`만 있으면 `vat_hidden` 이슈"라고 정했다. 그런데 `matchRows`는 활성 항목만 후보로 보므로 부가세 행이 `unmatched`가 된다. 사용자가 '새 항목'을 고르면 `checkDecisions`가 "부가세 항목이 이미 있습니다."로 막는데, 화면 어디에도 그 항목이 **숨겨져 있다**는 말이나 "항목 관리에서 다시 보이게 하라"는 해결 안내가 없다. 저장 자체는 막혀서 데이터가 틀어지지는 않는다. 다만 사용자가 원인을 알 수 없어 막다른 길이 된다.
- **수정 제안**: `buildPreview`(서비스) 또는 `matchRows`와 짝을 이루는 순수 함수 하나에서 "vat 행 있음 ∧ 활성 vat 0개 ∧ 숨긴 vat ≥1"이면 `vat_hidden` 이슈를 추가하고, 문구는 "항목 관리에서 숨긴 부가세 항목을 다시 사용으로 바꿔 주세요."로 한다. 심각도(error/warning)는 설계서에 적혀 있지 않으니 **설계서에 먼저 정한 뒤** 구현한다. 어차피 저장할 수 없으므로 `error`를 권장한다.

### [MED] M4. 금액·사용량 범위 검사를 다시 구현했다 — 설계서의 `optNum`·상한 재사용 미이행

- **파일:라인**: `src/lib/maintenance-fees/bill-import.ts:21`, `:28`, `:43`(`Math.abs(n) <= 1e13`), `:56`(`999999999999.999` 직접 기재) ↔ `src/lib/maintenance-fees/validate.ts:12, 40`
- **문제**: 설계서 §1.2·§3.2-2는 "`validate.ts`의 `optNum`·상한 상수를 export해 금액·사용량 범위를 한 기준으로 재사용"하라고 정했다. 지금은 같은 상한이 숫자 그대로 세 곳 이상에 흩어져 있다. `USAGE_MAX`나 금액 상한이 바뀌면 고지서로 들어오는 값만 다른 기준으로 통과해 RPC나 DB `numeric(15,*)`에서 터진다. 당월부과액(`:28`)은 하한 검사도 빠져 있다.
- **수정 제안**: `validate.ts`에서 `optNum`(또는 `AMOUNT_RANGE`/`USAGE_RANGE` 상수)을 export하고 `bill-import.ts`의 네 곳에서 그것을 쓴다. 기존 입력 API와 고지서 경로가 같은 기준을 쓰게 된다.

### [MED] M5. 토큰에 파싱 단계 이슈가 없다 — 커밋에서 `verifyBill`을 다시 돌려도 `other_nonzero`·`row_tax_conflict`·`row_invalid`는 재검사되지 않음

- **파일:라인**: `src/lib/maintenance-fees/preview-token.ts:5-9`(페이로드), `src/lib/maintenance-fees/bill-import.ts:61-64`
- **문제**: 설계서 §4.2-3은 커밋에서 "토큰의 rows·totals로 `verifyBill` 재실행"하라고 한다. 그런데 `verifyBill`은 `parsed.issues`를 그대로 이어받을 뿐이고, 파싱 단계 이슈는 토큰에 없다. 커밋에서 재검사되는 것은 **네 식뿐**이다. 그러면 "차단 이슈가 하나라도 있으면 토큰을 서명하지 않는다"는 조건이 이 이슈들의 **유일한 방어선**이 되는데, 그 조건을 구현할 서비스가 아직 없다(H1).
- **수정 제안**: ① `buildPreview`에서 `issues.some(severity==='error')`이면 `signPreviewToken`을 **호출하지 않는다**(설계서 §2.2 `token: null`). 이것을 테스트로 고정한다. ② 다층 방어로, 커밋할 때 토큰 `totals.other !== 0`이면 거부하고 `rows`에 `row_tax_conflict` 조건(`(과)`/`(비)` 괄호와 taxType 불일치)을 다시 확인하는 작은 순수 함수 `revalidateTokenRows`를 `bill-import.ts`에 두어 커밋에서도 호출한다. 서명된 값이라 변조 위험은 없다. 목적은 서명 조건 구현이 실수로 빠졌을 때 대비하는 것이다.

### [LOW] L1. 업로드 본문을 전부 메모리에 올린 뒤에 크기를 본다

- **파일:라인**: `src/lib/maintenance-fees/bill-upload.ts:7`, `:15`
- **문제**: `request.formData()`가 본문 전체를 읽은 뒤에야 4MB를 검사한다. 운영(Vercel)은 4.5MB 본문 한도가 먼저 막지만, 로컬이나 다른 런타임에서는 50MB 이상도 메모리에 다 올라온다.
- **수정 제안**: `formData()` 앞에 `content-length`를 미리 확인한다(숫자가 아니거나 4MB + multipart 여유분 64KB를 넘으면 413). 기존 `src/lib/http/bounded-body.ts:4-5`와 같은 패턴이다.

### [LOW] L2. 확장자 판정이 점 없는 파일명도 통과시킨다

- **파일:라인**: `src/lib/maintenance-fees/bill-upload.ts:14`
- **문제**: `'pdf'.split('.').pop()` → `'pdf'`라서 파일명이 `pdf`(점 없음)여도 통과한다. 화면 훅은 `/\.pdf$/i`(`use-fee-bill-import.ts:19`)로 판단해 **두 규칙이 다르다.** 매직바이트 검사가 최종 방어라 실제 피해는 작다.
- **수정 제안**: 서버도 `/\.pdf$/i.test(file.name)`으로 맞춘다.

### [LOW] L3. 당월부과액을 1~12월 밖의 "월분" 출현에서도 뽑는다

- **파일:라인**: `src/lib/maintenance-fees/bill-import.ts:25`
- **문제**: 월 판정(`:14`)은 1~12월만 유효하게 걸러 내는데, 당월부과액은 거르기 전의 `months` 전체에서 뽑는다. `2026년13월분 9,999` 같은 잡음이 있으면 `total_ambiguous`가 되어 저장이 막힌다. 틀린 값이 저장되지는 않고 오탐으로 막히는 방향이다.
- **수정 제안**: `months.filter(유효 월)`을 한 번 계산해 `:14`와 `:25`가 함께 쓴다.

---

## 3. 실데이터 검증 (직접 실행)

`__fixtures__/bill-2026-11.pdf`(로컬 전용)를 `extractText` → `parseBill` → `verifyBill`로 실행한 결과:

| 항목 | 결과 | 설계 정답(F7) |
|---|---|---|
| 월 | `2026-11` | ✅ |
| 합계 | 공급가액 146,980 · 부가세 14,700 · 과세합 161,680 · 비과세합 13,150 · 당월부과액 174,830 · 기타 0 | ✅ |
| 행 | 일반관리비(과) 85,940 과 · 기본전기료 18,370 과 · 일반관리비(비) 3,090 비 · 공동수도료 4,050 비 · 관리비공제 −13,760 과 · 장기수선충당금 3,590 비 · 세대전기료 40,660 과(사용량 264.7) · 공동전기료 15,770 과 · 전력기금 2,420 비 · 부가세 14,700 | ✅ 9행 + 부가세, 입주자명 제거됨(R2), 음수 처리됨 |
| `부가세 14,700 비`가 항목으로 오인되는가(F3) | 오인 안 됨 — `비과세`·`부가세` 라벨 출현이 각각 1회뿐 | ✅ |
| 검산 4식 | 모두 `ok` | ✅ |
| 이슈 | 0건 | ✅ |

> 한계: 로컬 추출이고, 이 PDF는 텍스트층이 있어 OCR 폴백은 타지 않았을 가능성이 높다. 스캔본·다른 관리사무소 서식은 검증하지 않았다(설계서 R3). 운영 검증은 H1이 해결된 뒤 설계서 §5.1 절차로 한다.

---

## 4. 빠진 코드를 구현할 때의 필수 요건 (재검수 체크리스트)

H1을 구현할 때 아래를 지켜야 한다. 다음 검수는 이 목록 기준으로 한다.

| # | 요건 | 근거 |
|---|---|---|
| R1 | 두 라우트 모두 첫 줄은 `feeMutationGate(request)`. 파일·본문 처리는 가드 **다음에** 한다 | 설계 §4.1·§4.2, `route-guard.ts:22` |
| R2 | 분석 라우트: `maxDuration = 300`, `next.config.ts` `HEAVY_ROUTES`에 `/api/maintenance-fees/import` 등록 | F9 — 빠지면 운영에서만 오류 |
| R3 | `extractText`는 `runAiBudget({ admin: gate.db, actorId: gate.userId, bucket: 'ai:ocr', internal: false })` 안에서 호출하고, 파일명은 `'bill.pdf'` 고정(사용자 파일명 전달 금지) | F8, §4.1 |
| R4 | 차단 이슈가 하나라도 있으면 `token: null`, 서명하지 않음. `exp = iat + 1800` | §2.2, M5 |
| R5 | 커밋 본문은 **상한을 둔 채** 읽는다. `readJson`(`route-guard.ts:31`, 상한 없음)이나 `boundedJson`(64KB 기본, 토큰 200KB 계약보다 작음)을 그대로 쓰지 말고 `boundedText(request, 약 210KB)` + `JSON.parse`. 그 뒤 §4.2-1의 엄격한 형식 검증(키 화이트리스트, `isUuid`, `decisions` 1~60개, `rowIndex` 정수) | §4.2-1, `bounded-body.ts:2` |
| R6 | 토큰 오류는 400, 만료는 409. 키 없음은 503(M2) | §4.2-2 |
| R7 | 커밋할 때 DB를 다시 조회한다. 항목 조회는 필요한 컬럼 + `updated_at`, `limit(MAX_ITEMS + 1)`로 하고 **초과하면 거부**(조용히 자르지 않음, 기존 `items/route.ts:18-19` 표준). 그다음 `checkDecisions`를 다시 실행하고, 첫 blocker를 반환한다 | §4.2-4 |
| R8 | RPC의 `expected_items`·`expected_entries`는 **토큰 스냅샷**으로 채운다(요청 본문 값 사용 금지). 행마다 `resolveAmount` 결과가 고지서 금액과 같은지 확인 | §4.2-5, §3.1 |
| R9 | 088: `security invoker`(기본값) + `set search_path = public`, `revoke … from public, anon, authenticated` / `grant execute … to service_role`. 단계 1~7 순서(테이블 잠금 → `for update` → MF001~004)를 지킨다. 덮어쓸 때 `memo`는 보존한다. 동적 SQL은 쓰지 않는다 | §2.1.2 |
| R10 | 오류 변환은 `bill-import-service.ts` 한 곳(MF001~004·23505→409 + `itemUniqueMessage`, 그 외 500). 라우트 두 개가 같은 처리를 따로 갖지 않게 한다 | §1.2, §2.1.2 표 |
| R11 | 로그에 고지서 텍스트·파일명·금액·입주자명을 남기지 않는다 | §4.1 |
| R12 | 테스트 4개 — §5.1 단위 목록 + M1 반례 2개 + 토큰 변조 1바이트·다른 uid·만료·키 없음 | B2~B4·B7 |

---

## 5. 확인된 양호 사항

- 서명 토큰(`preview-token.ts`): 용도별 키 파생(`:13`), 형식·길이 사전 검사(`:22`), 길이를 맞춘 뒤 `timingSafeEqual`(`:26`), `uid` 바인딩, `exp` 검사, JSON 파싱 실패 처리까지 csrf.ts 선례와 설계서 §3.4를 따른다.
- 업로드 검증(`bill-upload.ts`): 설계서 §4.1의 6단계 순서·문구·상태 코드(400/413)가 일치한다. 파일 수를 정확히 1개로 강제하고 매직바이트를 검사한다.
- 결정 검증(`bill-match.ts:checkDecisions`): 설계서 §3.3의 1~8번 규칙이 모두 구현됐다(행 누락·중복, 비활성·구분 불일치, 같은 항목 중복 연결, 숨김 포함 이름 충돌, 요청 안 이름 충돌, 부가세 중복, 200 상한, 덮어쓰기 동의). 화면과 서버가 같은 함수를 쓰는 구조도 맞다.
- 파서는 텍스트를 정규화한 뒤 정규식으로만 처리하고 `eval`·동적 SQL·HTML 출력이 없다. SQLi/XSS 노출 면이 없다.
- 성능: 모든 연산이 행 ≤60 × 항목 ≤200 규모의 메모리 연산이고, DB 호출이 없다(DB 호출은 빠진 서비스 몫).
- 시크릿을 코드에 직접 적지 않았다. env 이름만 참조한다.

---

## 6. 플랫폼 5대 원칙 점검 (현재 있는 백엔드 파일 기준)

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (최대 bill-import.ts 76줄)
2. 단일 책임           : ✅ 준수 (파싱/매칭/서명/업로드/서명검사 분리)
3. 서버 검증·보안      : ❌ 라우트·가드·RPC 부재로 서버 검증 경로 자체가 없음(H1), 시크릿 누락 503 미준수(M2)
4. 성능 (중복·N+1)     : ✅ 준수 (단, 커밋 DB 조회·RPC는 미구현이라 미판정)
5. 폴더 구조           : ✅ 준수 (lib/maintenance-fees, lib/utils)
─────────────────────────────────────────────────
위반 항목: 있음 → H1 구현 + M1~M5 반영 후 재검수
─────────────────────────────────────────────────
```

> `app/api` 전체 대상 "인증 없는 변이·dead endpoint" 점검은 이번 변경분에 새 라우트가 없어 하지 않았다. 반대 방향의 문제, 즉 **화면이 호출하는 엔드포인트가 없는 상태**는 H1에 적었다. 배포 전에 R1 구현과 함께 다시 점검한다.
