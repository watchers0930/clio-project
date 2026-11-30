'use client';

import { cn } from '@/lib/utils';

// 켜기/끄기 스위치 — 손잡이는 트랙 왼쪽 끝(left-0) 기준으로 옮긴다.
// left 를 주지 않으면 absolute 손잡이가 버튼의 가운데 정렬 위치에서 출발해 켜짐=트랙 밖, 꺼짐=가운데로 보인다(2026-12-01 운영 실측).
interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  labelledBy?: string;
  describedBy?: string;
}

export function Switch({ checked, onChange, disabled, labelledBy, describedBy }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('relative h-6 w-11 shrink-0 cursor-pointer rounded-full p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-50', checked ? 'bg-primary' : 'bg-border')}
    >
      <span className={cn('absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')} />
    </button>
  );
}
