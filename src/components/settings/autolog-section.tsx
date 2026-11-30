'use client';

import { useId } from 'react';
import { NotebookPen } from 'lucide-react';
import { Spinner } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useAutologSettings } from '@/hooks/use-autolog-settings';
import type { ConfirmOptions } from '@/hooks/use-confirm-dialog';
import { cn } from '@/lib/utils';
import { ApiTokenPanel } from '@/components/settings/api-token-panel';
import { AutologConnectGuide } from '@/components/settings/autolog-connect-guide';
import { AutologItemsPanel } from '@/components/settings/autolog-items-panel';

// 설정 탭 '주간업무 자동기록'(설계서 §11) — 켜기·17시 알림 / 토큰 / AI 연결 안내 / 최근 14일 항목

interface Props {
  openConfirm: (title: string, description: string | undefined, onConfirm: () => void, options?: ConfirmOptions) => void;
  closeConfirm: () => void;
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <span id={id} className="text-[13px] font-medium text-foreground">{label}</span>
        <span className="text-[12px] text-foreground-tertiary">{hint}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-50', checked ? 'bg-primary' : 'bg-border')}
      >
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}

export function AutologSection({ openConfirm, closeConfirm }: Props) {
  const toast = useToast();
  const { settings, status, saving, reload, save } = useAutologSettings();

  const update = async (patch: { enabled?: boolean; reminder?: boolean }) => {
    const reason = await save(patch);
    if (reason) toast.error(reason);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-border bg-white p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-tint text-primary">
            <NotebookPen size={20} />
          </div>
          <div className="flex flex-1 flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-[16px] font-semibold text-foreground">주간업무 자동기록</h2>
              <p className="text-[13px] text-foreground-secondary">
                AI 에게 “주간업무에 올려”라고 하거나 대시보드 ‘오늘 한 일’에 한 줄 적으면, 이번 주 주간업무 문서에 자동으로 반영됩니다.
              </p>
            </div>
            {status === 'loading' && <Spinner />}
            {status === 'error' && (
              <p className="text-[12px] text-danger">설정을 불러오지 못했습니다. <button type="button" className="p-0 font-medium underline" onClick={() => void reload()}>다시 시도</button></p>
            )}
            {status === 'ready' && settings && (
              <div className="flex flex-col gap-4">
                <Toggle
                  label="자동기록 사용"
                  hint={settings.enabled === null ? '아직 사용 전입니다 — 첫 작업을 올리거나 아래 알림 설정을 바꾸면 켜집니다.' : '끄면 새 작업을 올릴 수 없고 알림·정리도 멈춥니다.'}
                  checked={settings.enabled === true}
                  disabled={saving}
                  onChange={(v) => void update({ enabled: v })}
                />
                <Toggle
                  label="평일 17시 알림"
                  hint="오늘 올린 작업이 없으면 알려 드립니다(휴가·공휴일 제외)."
                  checked={settings.reminder}
                  disabled={saving || settings.enabled === false}
                  onChange={(v) => void update({ reminder: v })}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-white p-6 sm:p-8"><ApiTokenPanel openConfirm={openConfirm} closeConfirm={closeConfirm} /></div>
      <div className="rounded-2xl border border-border bg-white p-6 sm:p-8"><AutologConnectGuide /></div>
      <div className="rounded-2xl border border-border bg-white p-6 sm:p-8"><AutologItemsPanel openConfirm={openConfirm} closeConfirm={closeConfirm} /></div>
    </div>
  );
}
