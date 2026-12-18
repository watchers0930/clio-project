'use client';

import { useLayoutEffect, useRef } from 'react';
import { MESSAGE_MAX_LENGTH } from '@/lib/messages/message-list';

// 입력창이 늘어나는 최대 높이(약 5줄) — 넘으면 입력창 안에서 스크롤
const MAX_HEIGHT_PX = 120;
// 이만큼 넘게 쓰면 남은 글자 수를 보여 준다
const COUNTER_FROM = MESSAGE_MAX_LENGTH - 500;

/** 메시지 입력창 — Enter 보내기, Shift+Enter 줄바꿈, 글 길이에 맞춰 최대 5줄까지 늘어남 */
export function MessageComposer({ value, onChange, onSend }: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [value]);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <textarea
        ref={ref}
        rows={1}
        value={value}
        maxLength={MESSAGE_MAX_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // 한글 조합 중 Enter 는 글자 확정이므로 보내지 않는다
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder="메시지를 입력하세요 (Shift+Enter 줄바꿈)"
        className="block w-full resize-none overflow-y-auto rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm leading-5 placeholder:text-foreground-secondary focus:outline-none focus:ring-2 focus:ring-primary"
      />
      {value.length >= COUNTER_FROM && (
        <p className="text-right text-[11px] text-foreground-secondary font-num">{value.length.toLocaleString()} / {MESSAGE_MAX_LENGTH.toLocaleString()}</p>
      )}
    </div>
  );
}
