'use client';

import { useEffect, useMemo } from 'react';
import { X, CheckCircle, AlertCircle, Info } from 'lucide-react';
import { create } from 'zustand';
import { cn } from '@/lib/utils';

/* ── store ── */
type ToastType = 'success' | 'error' | 'info';

interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastStore {
  toasts: Toast[];
  show: (message: string, type?: ToastType) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  show: (message, type = 'info') => {
    const id = Math.random().toString(36).slice(2);
    set((s) => ({ toasts: [...s.toasts, { id, message, type }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** 편의 훅 */
export function useToast() {
  const show = useToastStore((s) => s.show);
  // 항상 같은 객체 — 호출부가 effect·useCallback 의존성에 toast 를 넣어도 매 렌더 다시 실행되지 않게(무한 재조회 방지)
  return useMemo(() => ({
    success: (msg: string) => show(msg, 'success'),
    error: (msg: string) => show(msg, 'error'),
    info: (msg: string) => show(msg, 'info'),
  }), [show]);
}

/* ── renderer (AppLayout에 한 번만 마운트) ── */
const icons: Record<ToastType, React.ElementType> = {
  success: CheckCircle,
  error: AlertCircle,
  info: Info,
};

const styles: Record<ToastType, string> = {
  success: 'border-l-[3px] border-l-success bg-white',
  error:   'border-l-[3px] border-l-danger bg-white',
  info:    'border-l-[3px] border-l-primary bg-white',
};

const iconStyles: Record<ToastType, string> = {
  success: 'text-success',
  error:   'text-danger',
  info:    'text-primary',
};

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const Icon = icons[toast.type];

  useEffect(() => {
    return () => {};
  }, []);

  return (
    <div
      className={cn(
        'flex items-start gap-3 w-80 rounded-md shadow-lg border border-border px-4 py-3',
        'animate-in slide-in-from-right-4 fade-in-0 duration-200',
        styles[toast.type]
      )}
    >
      <Icon size={17} className={cn('mt-0.5 flex-shrink-0', iconStyles[toast.type])} />
      <p className="flex-1 text-[13px] text-foreground leading-snug">{toast.message}</p>
      <button
        onClick={onDismiss}
        className="flex-shrink-0 text-foreground-quaternary hover:text-foreground transition-colors cursor-pointer"
      >
        <X size={15} />
      </button>
    </div>
  );
}

export function ToastRenderer() {
  const { toasts, dismiss } = useToastStore();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-6 right-6 z-[9999] flex flex-col gap-2 pointer-events-none">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto">
          <ToastItem toast={t} onDismiss={() => dismiss(t.id)} />
        </div>
      ))}
    </div>
  );
}
