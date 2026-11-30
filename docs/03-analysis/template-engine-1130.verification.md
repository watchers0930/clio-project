# template-engine-1130 백엔드 검수 지적(MED) 반영·검증 결과

> **작성일**: 2026-11-30 / **기준**: `template-engine-1130.review-backend.md` MED-1~5
> **표기**: ✅ 실행으로 직접 확인 / ⚠️ 운영 DB 필요(미검증) / ➖ 코드 수정 대상 아님

## 1. 반영 내역

| 지적 | 조치 | 검증 |
| --- | --- | --- |
| MED-1 비문자열 칸 거부가 옛 문서의 모든 UPDATE를 막음 | `076` 트리거: **새로 넣거나 바꾼** 비문자열 값만 거부(옛 값 유지 시 제목·상태·다른 칸 수정 허용). 설계서 §2.4-5에 규칙 반영 | ✅ SQL 스크립트 — 옛 문서 제목 수정·다른 칸 수정 통과, 옛 값 변경·새 비문자열 키 추가 거부. 수정 전 트리거로 돌리면 실패 |
| MED-2 커스텀 품의서·주간업무 결재 깊이 3→2 | ➖ 코드 미수정(리뷰 권고: 데이터로 `approval_depth=3` 설정 또는 대장 승인) | ⚠️ 운영 SQL(§3-2) 필요 |
| MED-3 옛 형식 값이 다른 칸 저장까지 막음 | `validateDocumentInputs(form, values, previous?)` — 이전 값을 주면 형식·길이·주간업무 표 검사는 **바뀐 칸만**, 키 개수는 늘릴 때만, 필수 누락은 항상 전체. PATCH가 이전 값을 넘김 | ✅ 단위 테스트 추가(수정 제거 시 실패 확인) |
| MED-4 검증 스크립트 2종 없음 | `scripts/check-template-resolution-sql.mjs`, `scripts/compare-builtin-renders.mjs` 구현·실행(아래 §2) | ✅ |
| MED-5 preflight가 security definer 드리프트를 못 봄 | preflight에 `prosecdef` 기대값 추가(submit=true, 휴가 함수 2종=false) | ✅ SQL 스크립트 — SD 드리프트 2방향 모두 거부. 검사 줄을 빼면 실패 |

## 2. 스크립트 실행 결과

### 2.1 `check-template-resolution-sql.mjs` (PGlite = 실제 Postgres)
```
PGLITE_MODULE_PATH=<pglite>/dist/index.js node scripts/check-template-resolution-sql.mjs
→ check-template-resolution-sql: 38 checks passed (사례표 18건)
```
- 059 + **066·070 원본 함수(파일에서 원문 그대로 추출)** 위에 076 적용 → 재적용(멱등) ✅
- preflight 거부: 본문 드리프트 ✅ / SD 부여 ✅ / SD 해제 ✅ → 복원 후 재적용 ✅ (원본 추출이 틀렸다면 첫 적용에서 해시 불일치로 실패하므로, 추출 자체도 검증됨)
- TS 사례표 18건 `sqlName` = SQL `document_builtin_template_name(…, document_inputs_of(…))` ✅ 전부 일치
- 양식명 보호: 변경·삭제·칸 비우기·추가 되돌림, 서버 세션은 통과 ✅
- 상신 함수: 저장 양식명 휴가원 → `leave linkage required`, 제목만 휴가원인 직접 작성 문서 → 휴가 연결 요구 없이 결재선 검사로 ✅
- 한계: PGlite 로캘은 C. 운영 로캘에서 `\s` 동작 차이(리뷰 LOW-5)는 이 스크립트로 확인되지 않음 ⚠️

### 2.2 `compare-builtin-renders.mjs` (실제 다운로드 라우트 GET, 가짜 DB)
기준선 = 착수 직전 커밋 `a81151f`(`~/.worktrees`에서 실행 후 정리), 현재 = 작업본. 7종 × {빈 입력, 샘플} × {inline, PDF, DOCX} = 42건. 작성자 계정 이름(`홍서명`)과 입력값 author(`김입력`)를 다르게 둠.

**차이 13건 — 전부 설계 결정에 따른 변화(의도치 않은 차이 0건)**

| 차이 | 건수 | 원인 | 판정 |
| --- | --- | --- | --- |
| 품의서·업무일지·주간업무 **샘플**의 작성자 칸: 계정 이름 → **입력값 author** (inline·PDF·DOCX) | 9 | 결정 D1 — 빌트인은 사용자가 고친 author를 지킨다(`template-render-inputs.ts:21-24`) | ⚠️ **대장 확인 필요**(아래) |
| 업무일지·주간업무 **빈 입력** 미리보기의 작성자 칸: 빈칸 → 계정 이름 | 2 | D1 — 미리보기·다운로드 경로 통합(예전엔 다운로드만 계정 이름) | 의도(미리보기 = 다운로드) |
| 재직증명서·주식양수도계약서 DOCX: 200 → 400 `format_not_allowed` | 4 | 설계 §2.6 — PDF 전용 빌트인 | 의도 |

휴가원·표준근로계약서는 42건 중 해당 행 전부 동일.

**대장 확인 사항(작성자 칸)**: 예전 다운로드는 작성자 칸에 항상 **문서 작성자 계정 이름**을 찍었고, 이제는 입력값 편집에서 사용자가 적은 `author`를 찍는다(비어 있으면 계정 이름). 품의서·주간업무·업무일지는 결재 문서라, 작성자가 다른 사람 이름을 적어 출력할 수 있게 되는 변화다. 의도와 다르면 `composeTemplateInputs`의 `isBuiltin && storedAuthor` 분기를 계정 이름 고정으로 되돌리는 한 줄 변경이다.

- 한계: 저장 파일(`storage_path`) 있는 문서 경로는 가짜 저장소가 파일을 돌려주지 않아 비교하지 않음 ⚠️. PDF는 chromium 변환 직전 HTML 비교(변환기는 이번 변경 없음).

## 3. 배포 전 대장 확인(운영 SQL, 읽기 전용) — 리뷰 §5 유지

1. MED-1 비문자열 칸 건수 — 이번 수정으로 건수와 무관하게 정상 수정은 막히지 않음(정보용)
2. MED-2 결재 깊이 미설정 커스텀 템플릿 — **결정 필요**
   ```sql
   select t.name, t.approval_depth, count(d.id) as docs
   from templates t left join documents d on d.template_id = t.id
   where t.name ~ '(품의서|휴가원|주간\s*업무|회의록)'
   group by 1, 2 order by 3 desc;
   ```
3. MED-3 옛 형식 금액·전화 값 건수 — 이번 수정으로 다른 칸 저장은 막히지 않음(정보용). 단 **화면 편집기는 아직 전체 검사**라 저장 버튼이 비활성일 수 있음 → 프론트 후속(편집기가 저장된 값을 `previous`로 넘기기)
4. MED-5 운영 함수 본문 해시·SD 대조(설계 §6 SQL-4) — 076 preflight가 다르면 적용 자체를 멈춤
