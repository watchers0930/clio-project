'use client';

import { useEffect, useState } from 'react';

/**
 * 값이 delayMs 넘게 이어질 때만 그 값을 돌려준다(그전엔 null). 값이 바뀌거나 null 이 되면 바로 숨긴다.
 * 잠깐 생겼다 사라지는 안내(예: 가입 직후 0.x초 '최신 확인 전')가 깜빡이지 않게 한다.
 */
export function useDelayedValue<T>(value: T | null, delayMs: number): T | null {
  // delayMs 동안 이어진 값 — 지금 값과 같을 때만 보인다(다른 값으로 바뀌면 다시 기다림)
  const [settled, setSettled] = useState<T | null>(null);
  useEffect(() => {
    // 사라지면 확정 값도 비운다 — 같은 안내가 다시 생겨도 새로 delayMs 를 기다리게
    const timer = value === null
      ? setTimeout(() => setSettled(null), 0)
      : setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return value !== null && settled === value ? value : null;
}
