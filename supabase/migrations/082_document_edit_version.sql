-- 082: 문서 수정 번호(edit_version) — 다른 곳에서 먼저 저장한 내용을 덮어쓰지 않게(저장 충돌 확인)
--
-- 배경(2026-12-03 대장 결정, 4번 A안):
--   PATCH /api/documents/[id] 는 문서를 읽은 뒤 조건 없이 덮어써서, 두 곳에서 같은 문서를 고치면 나중 저장이 앞 저장을 지웠다.
--   사람이 내용(본문·제목·입력값)을 저장할 때마다 1씩 올리고, 저장은 '화면이 불러올 때 본 번호와 같을 때만' 한다(조건부 UPDATE).
--   올리는 곳 = PATCH 내용 저장, AI 댓글 반영(apply-comments). 상태만 바꾸는 저장·결재·주간업무 자동기록(079)은 올리지 않는다
--   (자동기록은 기존 병합 keepUnseenAutoRows 가 처리 — 올리면 자동기록 직후 사람 저장이 매번 막힌다).
--
-- 상수 기본값 칼럼 추가는 테이블 재작성 없이 메타데이터만 바뀐다(PG 11+). DROP 없음.
--
-- 되돌리기: alter table public.documents drop column if exists edit_version;
--   🔴 배포 순서: 이 파일 적용 → 앱 배포(앱이 이 칼럼을 읽고 쓴다). 되돌릴 때는 앱을 먼저 되돌린 뒤 칼럼 삭제

begin;
set local lock_timeout = '3s';

alter table public.documents
  add column if not exists edit_version integer not null default 0 check (edit_version >= 0);

comment on column public.documents.edit_version is
  '사람이 내용을 저장할 때마다 +1(PATCH·댓글 반영). 저장은 화면이 본 번호와 같을 때만 — 082';

commit;

-- 적용 후 확인 SQL:
--   select count(*) filter (where edit_version = 0) = count(*) from public.documents;        -- true
--   select has_column_privilege('authenticated', 'public.documents', 'edit_version', 'UPDATE'); -- true(PATCH 가 사용자 세션으로 저장)
