'use client';

// KST '오늘'(YYYY-MM-DD) — 화면을 켜 둔 채 자정을 넘기거나 잠자기·탭 전환 뒤 돌아와도 날짜가 따라 바뀐다.
// sync() 는 지금 날짜로 즉시 맞추고 그 값을 돌려준다(제출 직전 확인용 — 타이머가 늦었어도 이전 날짜로 쓰지 않게).

import { useCallback, useEffect, useState } from 'react';
import { kstDateStr } from '@/lib/utils/date-kst';

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function msUntilNextKstMidnight(): number {
  return DAY_MS - ((Date.now() + KST_OFFSET_MS) % DAY_MS) + 1_000; // 경계 직전 발화 대비 1초 여유
}

export function useKstToday() {
  const [today, setToday] = useState(() => kstDateStr());

  const sync = useCallback(() => {
    const now = kstDateStr();
    setToday((prev) => (prev === now ? prev : now));
    return now;
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => { sync(); schedule(); }, msUntilNextKstMidnight());
    };
    // 잠자기 동안 타이머가 밀릴 수 있어 화면 복귀 시에도 다시 맞춘다
    const onVisible = () => { if (document.visibilityState === 'visible') sync(); };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', sync);
    };
  }, [sync]);

  return { today, sync };
}
