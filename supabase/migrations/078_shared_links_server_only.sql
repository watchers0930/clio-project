-- 078: 외부 공유 링크(shared_links) 를 서버(service role) 전용으로 — 사용자 세션 직접 접근 차단
--
-- 배경(2026-11-30 운영 확인):
--   운영 정책 = shared_links_owner(ALL, created_by = auth.uid(), WITH CHECK 없음) + 저장소에 없는
--   shared_links_insert_own(INSERT, created_by = auth.uid())·select_own·delete_own, 그리고 anon·authenticated 에 테이블 전체 권한.
--   → 활성 직원이 Supabase REST 로 자기 이름의 링크를 아무 resource_id 로 넣을 수 있다. 공개 조회(GET /api/share/[token])는
--     서버 권한으로 본문·다운로드 URL 을 내주므로, 볼 권한 없는 문서·파일을 외부 링크로 꺼낼 수 있었다.
--   앱의 shared_links 접근(share API·공개 조회·대시보드·공유 문서 목록·문서 상세)은 모두 service role 이다.
--   생성은 POST /api/share 가 canAccessDocument/canAccessFile 로 권한을 확인한다(v7.109.0).
--
-- 조치: anon·authenticated 의 테이블 권한을 모두 회수(정책은 그대로 두되 권한이 없어 적용될 일이 없다).
--   DROP 없음 — SQL Editor 확인창 없음. 055(권한 부여 테이블 서버 전용)와 같은 원칙.
--
-- 되돌리기: grant select, insert, update, delete on public.shared_links to authenticated;
--   (⚠️ REST 직접 생성 우회가 다시 열린다 — 078 자체가 문제일 때만)

begin;
set local lock_timeout = '3s';

revoke all on public.shared_links from anon, authenticated;

commit;

-- 적용 후 확인 SQL(실효 권한 — PUBLIC 부여·역할 상속까지, 전부 false 여야 함):
--   select r, p, has_table_privilege(r, 'public.shared_links', p)
--     from unnest(array['anon','authenticated']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p;
