'use client';

import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows'> & {
  value: string;
  onChange: (value: string) => void;
  /** true면 줄바꿈 입력을 막고(Enter 무시·붙여넣은 줄바꿈은 공백) 화면에서만 접어 보여준다 */
  singleLine?: boolean;
  /** 이 높이(px)까지만 늘어나고 넘치면 칸 안에서 스크롤(없으면 끝없이 늘어남 — 기존 동작) */
  maxHeight?: number;
};

/**
 * 내용 길이만큼 높이가 늘어나는 입력칸.
 * CSS field-sizing:content 는 Safari 미지원이라 scrollHeight 로 맞춘다.
 * 칸 너비가 바뀌면(창 크기·표 열 폭) 줄 접힘이 달라지므로 ResizeObserver 로도 다시 잰다.
 * globals.css 의 textarea 규칙(min-height 120px·padding)은 @layer 밖이라 클래스로 못 덮으므로
 * 최소 높이는 여기서 inline 으로 풀고, padding·줄 간격은 호출부가 style 로 넘긴다.
 */
export function AutoGrowTextarea({ value, onChange, singleLine = false, maxHeight, style, onKeyDown, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      const full = el.scrollHeight;
      const capped = maxHeight !== undefined && full > maxHeight;
      el.style.height = `${capped ? maxHeight : full}px`;
      el.style.overflowY = capped ? 'auto' : 'hidden';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      // 높이 변경으로 다시 불리는 것은 무시하고 너비가 바뀔 때만 다시 잰다
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, maxHeight]);

  return (
    <textarea
      {...rest}
      ref={ref}
      rows={1}
      value={value}
      style={{ minHeight: 0, ...style, resize: 'none', overflowX: 'hidden' }}
      onKeyDown={(e) => {
        if (singleLine && e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
        onKeyDown?.(e);
      }}
      onChange={(e) => onChange(singleLine ? e.target.value.replace(/\r?\n/g, ' ') : e.target.value)}
    />
  );
}
