# 관리비 고지서 PDF 불러오기 — 설계-구현 갭 분석 (교차수정 반영 후)

> 설계: `docs/02-design/features/fee-bill-import.design.md`
> 교차검수: `fee-bill-import.review-backend.md` · `fee-bill-import.review-frontend.md`
> 대상: 브랜치 `feat/fee-bill-import`의 커밋 안 된 변경분 전체 (HEAD `a8a7136` 기준)
> 작성: 2026-12-18 · 코드는 수정하지 않음(분석만)

## 0. 결론

| 구분 | 결과 |
|---|---|
| **Match Rate** | **88%** (계약 항목 88개 중 77.7점, 산식은 §1) |
| 기능 계약(API·RPC·파서·매칭·토큰·UI) | 90% — 핵심 경로는 모두 구현됨 |
| 테스트(설계 §5.1·B2~B7) | 44% — 테스트 파일 2개 누락, 단위 목록 대부분 없음 |
| 교차검수 지적 해소 | 백엔드 9건 중 **7건 해소 · 2건 미해소(L1·L2)** / 프론트 6건 중 **4건 해소 · 2건 미해소(LOW 2건)** |
| 플랫폼 5대 원칙 | **위반 없음** (참고 사항 2건) |
| 배포 가능 여부 | **아직 안 됨** — 088 RPC 검증 미수행, 충돌 사유가 409가 아니라 400으로 나가 막다른 길이 생김(G1) |

**직접 확인한 것**
- ✅ `npx tsc --noEmit` 오류 0건, 변경 파일 `eslint` 오류 0건
- ✅ `tsx --test` (bill-import·preview-token) 4건 통과
- ✅ **실제 11월분 고지서**(`src/lib/maintenance-fees/__fixtures__/bill-2026-11.pdf`)를 교차수정 후 코드로 `extractText → parseBill → verifyBill` 실행:
  월 `2026-11`, 합계 6개(146,980 / 14,700 / 161,680 / 13,150 / 174,830 / 0), 9행 + 부가세, 세대전기료 사용량 264.7, 검산 4식 모두 일치, 이슈 0건, `revalidateTokenRows` 통과.
  M1 수정(쌍 연속성 검사)으로 실데이터가 막히는 회귀가 없음을 확인했다.

**확인하지 못한 것 (⚠️)**
- ⚠️ `088` RPC가 실제 DB에서 도는지. preview/로컬 DB에서 `begin…rollback` 7케이스 검증(설계 §5.1)은 아직 하지 않았다. Supabase MCP 인증이 없어 이번 분석에서도 실행할 수 없었다.
- ⚠️ 운영 env `CSRF_SECRET`/`JWT_SECRET` 존재(설계 F13). 배포 전 `vercel env ls`로 이름만 확인해야 한다.
- ⚠️ 브라우저 실화면 동작. 배포 전이라 보지 못했다(규칙 0-1상 완료 조건이 아님).

---

## 1. Match Rate 산식

설계서의 계약 항목을 하나씩 대조했다. ✅=1, 부분=0.5(테스트 단위 목록은 비율), ❌=0.

| 영역 | 항목 수 | 점수 | 비고 |
|---|---:|---:|---|
| §1.2 파일 구성 | 22 | 20 | `bill-match.test.ts`·`bill-import.pdf.test.ts` 없음 |
| §2.2 타입 계약 + 토큰 페이로드 | 2 | 2 | 필드·유니온 전부 같음 (`bill-import-types.ts:3-17`, `preview-token.ts:6-10`) |
| §3.2 파서 규칙 1~9 | 9 | 9 | 연속성 검사(M1)가 설계보다 강화됨 |
| §3.3 매칭·결정 (matchRows·vat_hidden·checkDecisions 1~8) | 10 | 10 | |
| §3.4 서명 토큰 | 5 | 5 | 키 파생·503·검증 6조건·replay 차단·30분 |
| §4.1 분석 API | 10 | 7.5 | 빈 텍스트 422·추출 실패 422 없음, 확장자 판정 부분(L2) |
| §4.2 커밋 API | 9 | 6.5 | 충돌성 사유 409 없음, 오류 문구 불일치 |
| §2.1.2 RPC | 10 | 9.5 | 반환 형태만 다름 |
| §5 UI(U1~U5 + UI 규칙) | 6 | 5.5 | `mt-*` 사용 |
| §5.1 테스트 | 5 | 2.2 | 토큰·M1 반례만 있음 |
| **합계** | **88** | **77.7** | **88.3%** |

---

## 2. Gap 목록 (설계 대비 누락·불일치)

### 2.1 기능 Gap

| # | 심각도 | 설계 | 구현 | 근거 | 영향 |
|---|---|---|---|---|---|
| **G1** | **HIGH** | §4.2-4 "첫 blocker 400 (**충돌성 사유는 409**)" | 모든 blocker를 400으로 보냄 | `bill-import-service.ts:59` `throw new ApiError(blockers[0].message)` (기본 400, `api-error.ts:6`) | 분석 뒤 다른 사람이 ① 연결한 항목을 숨기거나 ② 같은 달에 기록을 새로 넣으면, 서버는 **새로 조회한 DB**로 `checkDecisions`를 돌려 400을 준다. 화면은 409일 때만 `stale`로 바꾸고 "다시 분석" 버튼을 보여 준다(`use-fee-bill-import.ts:196`). 그래서 저장 버튼은 계속 켜져 있고, 눌러도 같은 400이 반복된다. ②는 화면에 덮어쓰기 안내가 없는데 "기존 기록을 덮어쓰려면 동의해 주세요"가 나와 사용자가 원인을 알 수 없다. **데이터는 틀어지지 않는다**(RPC 전에 막힘). |
| **G2** | MED | §4.1 "빈 텍스트면 422 `고지서에서 글자를 읽지 못했습니다. 직접 입력해 주세요.`" | 빈 텍스트 검사 없음 → `buildPreview`가 200 + `month_missing`/`total_missing` 등 오류 묶음 | `import/route.ts:20` | 스캔 PDF에서 OCR이 빈 결과를 내면, 사용자는 "글자를 못 읽었다"는 실제 원인 대신 합계·월 오류 6~7줄을 보게 된다. 저장은 막힌다. |
| **G3** | MED | §4.1 "422(추출 실패)" | `extractText` 예외 → `runAiBudget` catch → `errorResponse(일반 Error)` → **503 "일시적인 오류입니다"** | `ai-budget-context.ts:39`, `api-error.ts:15` | 깨진 PDF(헤더만 `%PDF-`)는 재시도해도 안 되는데 "일시적"이라고 안내한다. |
| G4 | LOW | §4.2 문구: `분석 정보가 올바르지 않습니다. 다시 분석해 주세요.` / `분석한 지 30분이 지났습니다. 다시 분석해 주세요.` / `검산이 맞지 않아 저장할 수 없습니다. 직접 입력해 주세요.` / 형식 오류 `요청 형식이 올바르지 않습니다.` | `분석 결과가 올바르지 않습니다.` / `분석 결과가 만료되었습니다. 다시 분석해 주세요.` / `고지서 합계가 일치하지 않습니다.` / JSON 오류 `올바른 JSON이 필요합니다.`, 결정 오류 `항목별 결정을 확인해 주세요.` | `bill-import-service.ts:42,50,54`, `commit/route.ts:14` | 상태 코드는 맞다. 문구만 계약과 다르다. 토큰 위조 시 "다시 분석" 안내가 빠진다. |
| G5 | LOW | §2.1.2 MF004 문구에 `'{이름}'` 포함 | 이름 없는 고정 문구 | `bill-import-service.ts:81` | RPC 단계 MF004는 앞의 `checkDecisions`가 대부분 먼저 거르므로(이름 포함 문구) 실제 노출은 드물다. |
| G6 | LOW | §2.1.2 반환 `created_item_ids: uuid[]` | `{ref: uuid}` 객체 | `088_…sql:57` | 서비스가 이 값을 쓰지 않아 동작 영향 없음. 계약 문서만 어긋난다. |
| G7 | LOW | §5 UI 규칙 "`m*`/`space-*` 유틸 금지" | `mt-2.5` 3곳 | `bill-mapping-table.tsx:122,128,134` | 주석(`:98`)에 이유(비어 있는 live region이 gap을 차지함)가 있다. 규칙 예외라면 설계서에 적어야 한다. |
| G8 | LOW | §3.3 `vat_hidden`은 `matchRows` 규칙에 기술, 심각도 미정 | `buildPreview`에서 `severity:'error'`로 추가 | `bill-import-service.ts:28-30` | 백엔드 리뷰 M3의 권고("설계서에 먼저 정한 뒤 구현")와 달리 **설계서는 갱신되지 않았다.** 구현 자체는 타당하다. |

### 2.2 테스트 Gap (설계 §5.1·B2~B7)

| # | 설계 요구 | 현재 | 
|---|---|---|
| T1 | `bill-import.test.ts`: 11월분 정상 / 네 식 각각 1원 어긋남 / 월·합계 누락 / 월 두 개 다름 / 한 줄 두 쌍 / 공백 없음 / `\u0001` 포함 / 음수 / 이름 괄호 표지 충돌 / 사용량 있음·불일치·없음 / 기타항목≠0 / `부가세 14,700 비` 오인 방지(F3) | M1 반례 2개, 토큰 미발급 1개, `revalidateTokenRows` 1개만 있음. **§5.1 목록 12종 중 사실상 0종** |
| T2 | `bill-match.test.ts` (모호·숨김·부가세·구분 불일치·중복 연결·200 상한·덮어쓰기 동의) | **파일 없음**. 화면과 서버가 함께 쓰는 판정 함수인데 테스트가 0건이다 |
| T3 | `bill-import.pdf.test.ts` (fixture 있으면 11월분 전체 검산, 없으면 skip) | **파일 없음**. 이번 분석에서 같은 내용을 수동으로 실행해 통과를 확인했으나(§0), 회귀 방지 장치가 없다 |
| T4 | `preview-token.test.ts` 변조·다른 uid·만료·키 없음 503 | ✅ 4개 모두 (`preview-token.test.ts:11-16`) |

### 2.3 검증 Gap (설계 §5.1 — 구현 완료 조건)

| # | 항목 | 상태 |
|---|---|---|
| V1 | RPC `begin…rollback` 7케이스 (정상·MF001·MF002·MF003·MF004·숨긴 부가세 23505·중간 실패 전체 롤백) | ⚠️ 미수행 |
| V2 | 적대적 검토(토큰 변조·재사용·IDOR·동시 커밋·숨김 우회·다른 서식) | 부분 — 이번 분석에서 코드 수준으로 반례를 찾았다(§3.3, G1). 실행 검증은 V1과 함께 필요 |
| V3 | 운영 실화면: 088 적용 → 배포 → 11월분 PDF → 4식 초록 → 저장 → 당월집계 9항목·부가세·174,830 눈 확인 | ⚠️ 미수행(배포 전) |

---

## 3. 플랫폼 절대규칙 위반 점검

### 3.1 줄 수 (`wc -l` 전수)

| 파일 | 줄 | 파일 | 줄 |
|---|---:|---|---:|
| `hooks/use-fee-bill-import.ts` | 205 | `lib/…/bill-import.ts` | 84 |
| `maintenance-fees-view.tsx` (수정) | 199 | `lib/…/bill-import-service.ts` | 85 |
| `bill-mapping-table.tsx` | 158 | `lib/…/bill-match.ts` | 50 |
| `validate.ts` (수정) | 156 | `lib/…/preview-token.ts` | 35 |
| `bill-check-panel.tsx` | 117 | `088_…sql` | 61 |
| `bill-import-modal.tsx` | 108 | 라우트 2개 | 22 / 17 |
| `bill-upload-step.tsx` | 67 | `bill-overwrite-notice.tsx` | 45 |

최대 205줄 — 400줄 경고선과 500줄 제한 모두 여유 있음.

> 참고(위반 아님·유지보수성): `bill-import-service.ts:33,40,42,81`, `bill-import-types.ts` 전체가 한 줄 200~400자로 압축돼 있다. 줄 수 규칙은 통과하지만 리뷰와 diff 읽기가 어렵다. 저장소의 다른 lib 파일(`route-guard.ts`, `calc.ts`)은 주석이 달린 여러 줄 형식이다.

### 3.2 단일 책임

| 계층 | 파일 | 판정 |
|---|---|---|
| 파싱·검산(순수) | `bill-import.ts` | ✅ |
| 매칭·결정(순수, 화면·서버 공용) | `bill-match.ts` | ✅ `validate.ts`는 타입만 import → 클라이언트 번들 안전 |
| 서명(서버) | `preview-token.ts` | ✅ |
| 업로드 검증(서버) | `bill-upload.ts`, `utils/file-signature.ts` | ✅ |
| DB·RPC·오류 변환(서버) | `bill-import-service.ts` | ✅ 본문 형식 검증(`validateBody`)도 여기 있다. 라우트를 얇게 하라는 설계 의도에 맞다 |
| 라우트 | `import/route.ts`, `import/commit/route.ts` | ✅ 가드·입출력만. SQL 조립 없음 |
| 상태 | `use-fee-bill-import.ts` | ✅ |
| UI | `bill-import/*.tsx` 5개 | ✅ fetch 없음(`grep` 확인) |

### 3.3 서버 검증·보안

| 점검 | 결과 | 근거 |
|---|---|---|
| 두 라우트 첫 줄 `feeMutationGate`(로그인·출처·CSRF·활성·관리자) | ✅ | `import/route.ts:12`, `commit/route.ts:9`, `route-guard.ts:22-28` |
| 업로드: 개수 1·`validateFile`·확장자·MIME·4MB·`%PDF-` | ✅ (확장자 판정 L2 잔존) | `bill-upload.ts:9-17` |
| 커밋 본문 상한 210KB + 키 화이트리스트·UUID·정수·개수 | ✅ | `commit/route.ts:12`, `bill-import-service.ts:37-45` |
| 토큰: HMAC 용도 분리·`timingSafeEqual`·uid 바인딩·만료·503 | ✅ | `preview-token.ts:11-34` |
| 커밋 시 검산·파싱 이슈 재검사(다층 방어) | ✅ | `bill-import-service.ts:52-54`, `bill-import.ts:66-68` |
| RPC: `security invoker`·`search_path` 고정·`service_role` 전용·동적 SQL 없음 | ✅ | `088_…sql:2,60-61` |
| RPC `expected_*`를 **토큰 스냅샷**으로 채움(요청 본문 값 미사용) | ✅ | `bill-import-service.ts:71-74` |
| 토큰에 없는 항목 id를 위조해 보내면 | ✅ 409로 차단 | `bill-import-service.ts:72` |
| 같은 토큰 재사용(replay) | ✅ 기존 항목 연결 행은 MF001, 새 항목 행은 이름 충돌로 차단 | `088_…sql:19-24`, `bill-match.ts:41` |
| 시크릿 코드 미기재·로그 미기록 | ✅ env 이름만 참조, `console.*` 없음 | |
| XSS | ✅ 항목명은 React 텍스트로만 렌더, `dangerouslySetInnerHTML` 없음 | |
| **`app/api` 전체: 인증 없는 변이 핸들러** | ✅ 변이 라우트 115개를 휴리스틱으로 훑었다. 가드 문자열이 안 잡힌 10개는 모두 위임 핸들러(`handleAttendance`·`generateDocument`·`withMcpAuth`), 서비스 키 Bearer 검사(`laws/seed`), 로그인·로그아웃, 의도된 공개 조회(`meetings/guest-room`, 방 이름 정규식 검증·생성 없음)였다. 이번 변경분과 무관 | |
| **`app/api` 전체: dead endpoint** | ✅ 신규 2개 모두 `use-fee-bill-import.ts:12-13`에서 호출 | |
| 업로드 본문을 전부 읽은 뒤 크기 검사 | ⚠️ L1 미해소 — 운영은 Vercel 4.5MB가 먼저 막는다 | `bill-upload.ts:7` |

### 3.4 성능

| 점검 | 결과 |
|---|---|
| 분석 = 추출 1회 + 조회 2회(항목 ≤201, 대상 월 기록 ≤201) | ✅ `bill-import-service.ts:13-15` |
| 커밋 = 조회 2회 + RPC 1회, 항목별 개별 호출 없음(N+1 없음) | ✅ |
| 필요한 컬럼만 select, 상한 초과 시 조용히 자르지 않고 거부 | ✅ `:14,16` |
| 저장 후 재조회 1회(같은 연도 `reload`, 다른 연도는 연도 변경이 조회) | ✅ `maintenance-fees-view.tsx:517-523` |
| 저장 버튼 연타 시 이중 커밋 | ✅ `savingRef`로 차단 (`use-fee-bill-import.ts:68,179`) |
| 토큰 크기 | ✅ 행 ≤60 + 항목 ≤200 기준으로 수십 KB, 상한 200KB 안 |

### 3.5 폴더 구조

✅ 순수·서버 로직 `lib/maintenance-fees`, 범용 `lib/utils/file-signature.ts`, 상태 `hooks`, UI `components/maintenance-fees/bill-import`, 라우트 `app/api/maintenance-fees/import`, DB `supabase/migrations`, 설정 `next.config.ts`(`HEAVY_ROUTES` 등록 → `outputFileTracingIncludes`에 반영, `next.config.ts:13,42`).

```
─────────────────────────────────────────────────
📋 플랫폼 개발 원칙 점검
─────────────────────────────────────────────────
1. 페이지 500줄 제한   : ✅ 준수 (최대 use-fee-bill-import.ts 205줄)
2. 단일 책임           : ✅ 준수
3. 서버 검증·보안      : ✅ 준수 (잔여 LOW: 업로드 content-length 사전 검사 L1, 확장자 판정 L2)
4. 성능 (중복·N+1)     : ✅ 준수
5. 폴더 구조           : ✅ 준수
─────────────────────────────────────────────────
위반 항목: 없음 (참고: 압축 한 줄 코드 가독성, UI 규칙 mt-* 예외 G7)
─────────────────────────────────────────────────
```

---

## 4. 교차검수 지적사항 해소 여부

### 4.1 백엔드 (`review-backend.md`)

| # | 지적 | 판정 | 근거 |
|---|---|---|---|
| H1 | 라우트·서비스·RPC·설정·테스트 누락 | ✅ 해소(테스트 일부 제외 → T1~T3) | 라우트 2개, `bill-import-service.ts`, `088_…sql`, `next.config.ts:13`, `validate.ts` export 모두 있음 |
| M1 | 숫자 든 이름이 잘림·표지 없는 0원 행 소실 | ✅ 해소 | 쌍 연속성 검사 `bill-import.ts:42,51` + 회귀 테스트 `bill-import.test.ts:8-12`. 실데이터 회귀 없음(§0) |
| M2 | 시크릿 없음이 503이 아님 | ✅ 해소 | `preview-token.ts:13` `ApiError(…,503)` + 테스트 `:15-16` |
| M3 | `vat_hidden` 미구현 | ✅ 해소(설계서 미갱신 → G8) | `bill-import-service.ts:28-30` |
| M4 | 범위 기준 중복 | ✅ 해소 | `validate.ts`에서 `AMOUNT_MAX`·`USAGE_MAX`·`optNum` export, `bill-import.ts:3,21,28,46,60`에서 사용. 당월부과액 하한도 `Math.abs`로 검사(`:28`) |
| M5 | 토큰에 파싱 이슈 없음 | ✅ 해소 | ① 차단 이슈 시 미서명 `bill-import-service.ts:32` + 테스트 `bill-import.test.ts:13-19` ② `revalidateTokenRows` `bill-import.ts:66` + 커밋 호출 `service:52` |
| L1 | 업로드 전체를 메모리에 올린 뒤 크기 검사 | ❌ **미해소** | `bill-upload.ts:7`에 `content-length` 사전 검사 없음 |
| L2 | 점 없는 파일명 `pdf` 통과, 화면 규칙과 다름 | ❌ **미해소** | `bill-upload.ts:14` 그대로 (`split('.').pop()`), 화면은 `/\.pdf$/i` (`use-fee-bill-import.ts:19`) |
| L3 | 범위 밖 월에서 당월부과액 추출 | ✅ 해소 | `bill-import.ts:25` 유효 월만 사용 |
| R1~R12 (재검수 체크리스트) | | ✅ 11개 충족 / R12(테스트 4개)만 미충족 | R5 210KB `boundedText` ✓, R7 `limit(MAX_ITEMS+1)` 초과 거부 ✓, R9 `entries` 테이블까지 잠금(설계보다 강화) ✓ |

### 4.2 프론트엔드 (`review-frontend.md`)

| # | 지적 | 판정 | 근거 |
|---|---|---|---|
| HIGH-1 | 라우트 없음 | ✅ 해소 | 라우트 존재. 계약 필드(`token`·`decisions`·`overwrite`)가 서버 `validateBody` 화이트리스트와 일치 |
| HIGH-2 | 동의가 항목 ID 집합에만 묶임 | ✅ 해소 | `targetsKey`가 `rowIndex:itemId` 쌍 (`use-fee-bill-import.ts:42-46`). 줄을 맞바꾸면 키가 달라져 동의가 풀린다 |
| MED-1 | 응답 유실 시 같은 토큰으로 재저장 | ✅ 해소 | `outcomeUnknown`→`uncertain`으로 저장 차단 + "다시 분석" 버튼 (`:50,190-193`), 닫을 때 `maybeSaved`면 목록 재조회 (`maintenance-fees-view.tsx:511-514`) |
| MED-2 | 행 오류 접근성 | ✅ 해소 | `aria-describedby`·`aria-invalid`·행별 live region (`bill-mapping-table.tsx:82,105-106,132`), 저장 막힘 사유 live region (`bill-import-modal.tsx:85`) |
| LOW-1 | 사용량 변경이 기존→새 값에 안 보임 | ❌ **미해소(부분)** | `changed` 판정엔 사용량을 넣었으나(`bill-mapping-table.tsx:37`) 표시는 금액만(`:40`). 덮어쓰기 안내도 금액만(`bill-overwrite-notice.tsx:30`). 금액이 같고 사용량만 다르면 "(같음)"은 안 붙지만 **무엇이 바뀌는지 보이지 않는다** |
| LOW-2 | 매핑 전인데 "고지서에 없는 항목"이라 단정 | ❌ **미해소** | `bill-overwrite-notice.tsx:19,37` 문구 그대로 |

---

## 5. 종합 의견 및 남은 수정 우선순위

### 5.1 종합 의견

- 교차수정으로 **보안·정합성 핵심은 설계 이상으로 갖춰졌다.** 가드, 서명 토큰, 커밋 시 재검산과 재검사, 스냅샷 기반 RPC, 테이블 잠금, replay 차단이 모두 코드로 있다. 실제 11월분 고지서도 4식이 정확히 맞는다.
- 남은 문제는 두 가지다. ① **오류 경로의 상태 코드와 문구**(G1~G3): 데이터를 망치지는 않지만 사용자를 막다른 길에 세운다. ② **회귀 방지 장치**(T1~T3): 화면과 서버가 같이 쓰는 `checkDecisions`에 테스트가 0건이다.
- **088 RPC는 한 번도 실행된 적이 없다(V1).** plpgsql은 문법·타입 오류(jsonb 캐스트, 사용자 정의 SQLSTATE 전달 등)가 실행해야만 드러난다. 현재 Match Rate는 "코드가 계약대로 쓰였는가"이지 "동작한다"가 아니다. 규칙 0-1에 따라 V1·V3 전에는 완료로 보지 않는다.

### 5.2 우선순위

| 순위 | 작업 | 이유 | 규모 |
|---|---|---|---|
| **P1** | **V1** 088을 preview/로컬 DB에서 `begin…rollback` 7케이스로 검증 (적용은 대장 승인 후) | 기능 전체가 이 함수에 달려 있고 아직 실행된 적이 없다. 운영 반영 전 필수 | 검증 |
| **P1** | **G1** 충돌성 blocker를 409로: 커밋에서 `checkDecisions` 전에 **토큰 스냅샷과 현재 DB를 비교**한다(대상 항목 숨김·구분 변경, 대상 기록 생김·바뀜 → 409 "다시 분석해 주세요"). RPC MF001/MF002와 같은 기준을 서버 앞단에서도 적용하는 방식이다 | 막다른 길 제거. blocker 메시지별로 상태 코드를 나누는 방식은 탈락 — 메시지 문자열에 상태가 묶여 깨지기 쉽다 | 서비스 +10줄 |
| **P1** | **T2·T3** `bill-match.test.ts`, `bill-import.pdf.test.ts` 작성 | 공용 판정 함수와 실데이터 경로의 회귀 장치. T3는 이번 수동 실행 스크립트를 그대로 옮기면 된다 | 테스트 2파일 |
| P2 | **G2·G3** 빈 텍스트 → 422, 추출 예외 → 422 (`runAiBudget` 콜백 안에서 `extractText` 예외 중 예산 거부(`ApiError`)는 그대로 던지고, 나머지는 422로 바꾼다) | 스캔본·깨진 PDF 안내 정확도 | 라우트 +5줄 |
| P2 | **T1** §5.1 단위 목록 12종 | 파서 규칙 보강 시 회귀 방지 | 테스트 |
| P2 | **L1·L2** `content-length` 사전 검사, 서버 확장자를 `/\.pdf$/i`로 통일 | 로컬·다른 런타임 메모리, 화면과 서버의 규칙 일치 | 각 1~3줄 |
| P3 | **FE LOW-1·2** 사용량 기존→새 표시, "고지서에 없는" 문구를 "현재 연결 기준으로 쓰지 않는"으로 | 덮어쓰기 동의의 정보 완전성 | 컴포넌트 소폭 |
| P3 | **G4~G8** 문구 계약 정렬, RPC 반환형, `mt-*` 예외, `vat_hidden` 심각도 → **설계서를 먼저 갱신**(설계서 머리말 "문서와 코드가 어긋나면 문서를 먼저 고친다") 후 필요한 코드만 맞춤 | 계약 동기화 | 문서 위주 |
| P3 | 압축된 한 줄 코드(`bill-import-service.ts`, `bill-import-types.ts`)를 저장소 형식으로 풀어 쓰기 | 리뷰·유지보수성 (동작 변경 없음) | 서식 |
| 마지막 | **V3** 088 운영 적용(승인) → `vercel env ls`로 시크릿 이름 확인(F13) → `deploy` → 운영 실화면에서 11월분 저장, 당월집계 9항목·부가세·174,830 눈 확인 | 규칙 0-1 완료 조건 | 검증 |

> P1 세 건을 마치면 Match Rate는 약 94%(G1 +1, 테스트 파일 +2, T2·T3 +2 → 82.7/88)가 된다. 다만 **V1이 실패하면 RPC를 고쳐야 하므로 V1을 가장 먼저** 한다.
