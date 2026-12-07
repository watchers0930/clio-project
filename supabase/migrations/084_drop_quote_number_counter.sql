-- 084: 견적번호 연도별 순번(081) 제거
--
-- 배경(2026-12-07 대장 지시): 견적번호 자동 부여가 무작위 숫자 8-3-3 으로 바뀌어(v7.119.1, lib/documents/quote-number.ts)
--   081 의 카운터 테이블·함수를 앱이 더 이상 부르지 않는다(코드 참조 0건). 쓰지 않는 service role 함수·테이블을 남기지 않는다.
-- 순서: v7.119.1 이 운영에 반영된 뒤에만 실행(옛 코드는 함수가 없으면 번호를 비운 채 생성 — 생성은 막지 않음).
--
-- 실행 전 확인(조회만):
--   select count(*) from public.quote_number_counters;                                  -- 남은 행(12-03 시험 후 0으로 복구됨)
--   select proname from pg_proc where proname = 'next_quote_number';                    -- 1행
--
-- 되돌리기: 081_quote_number_counter.sql 을 그대로 다시 실행

begin;
set local lock_timeout = '3s';

drop function if exists public.next_quote_number(integer);
drop table if exists public.quote_number_counters;

commit;

-- 실행 후 확인(전부 기대값이어야 함):
--   select count(*) from pg_proc where proname = 'next_quote_number';                   -- 0
--   select to_regclass('public.quote_number_counters');                                 -- null
