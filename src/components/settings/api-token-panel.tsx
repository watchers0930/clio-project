'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { KeyRound } from 'lucide-react';
import { Button, Spinner } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useApiTokens } from '@/hooks/use-api-tokens';
import { AUTOLOG_LIMITS, TOKEN_EXPIRY_OPTIONS } from '@/lib/autolog/client-contract';
import type { ConfirmOptions } from '@/hooks/use-confirm-dialog';
import { TokenPasswordDialog, TokenRevealDialog } from '@/components/settings/api-token-dialogs';

// AI 연결 토큰 — 발급(이름·만료 → 로그인 비밀번호 확인 → 평문 1회·복사) / 목록·마지막 사용·폐기 (설계서 §11, D8)

interface Props {
  openConfirm: (title: string, description: string | undefined, onConfirm: () => void, options?: ConfirmOptions) => void;
  closeConfirm: () => void;
}

const fmt = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? format(new Date(iso), 'yyyy-MM-dd HH:mm') : '—');

export function ApiTokenPanel({ openConfirm, closeConfirm }: Props) {
  const toast = useToast();
  const { tokens, status, creating, revokingIds, reload, create, revoke } = useApiTokens();
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(90);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [plainToken, setPlainToken] = useState<string | null>(null);

  const activeCount = tokens.filter((t) => !t.expired).length;
  const atLimit = activeCount >= AUTOLOG_LIMITS.activeTokens;

  /** 비밀번호 창에서 확인 → 발급. 틀린 비밀번호는 창에 남겨 사유를 보이고, 그 밖의 실패는 창을 닫고 알린다 */
  const issueWithPassword = async (password: string): Promise<string | null> => {
    const result = await create(name, days, password);
    if (result.kind === 'wrong_password') return result.error;
    setPasswordOpen(false);
    if (result.kind === 'error') { toast.error(result.error); return null; }
    setName('');
    setPlainToken(result.token);
    return null;
  };

  const confirmRevoke = (id: string, tokenName: string) => {
    openConfirm(`'${tokenName}' 토큰을 폐기할까요?`, '이 토큰으로 연결한 AI 는 더 이상 작업을 올릴 수 없습니다.', async () => {
      closeConfirm();
      const reason = await revoke(id);
      if (reason) toast.error(reason); else toast.success('토큰을 폐기했습니다.');
    }, { confirmLabel: '폐기' });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <KeyRound size={16} className="text-primary" />
        <h3 className="text-[14px] font-semibold text-foreground">AI 연결 토큰</h3>
        <span className="text-[12px] text-foreground-tertiary">활성 {activeCount}/{AUTOLOG_LIMITS.activeTokens}</span>
      </div>

      <form className="flex flex-wrap items-end gap-2.5" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !atLimit) setPasswordOpen(true); }}>
        <div className="flex min-w-[180px] flex-1 flex-col">
          <label htmlFor="api-token-name" className="text-[12px] text-foreground-secondary">이름</label>
          <input
            id="api-token-name"
            value={name}
            maxLength={AUTOLOG_LIMITS.tokenName}
            onChange={(e) => setName(e.target.value)}
            placeholder="예: 회사 노트북 Claude Code"
            className="h-9 rounded-lg border border-border bg-white px-3 text-[13px] text-foreground placeholder:text-foreground-quaternary focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="api-token-expiry" className="text-[12px] text-foreground-secondary">만료</label>
          <select id="api-token-expiry" value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-lg border border-border bg-white px-2 text-[13px] text-foreground">
            {TOKEN_EXPIRY_OPTIONS.map((d) => <option key={d} value={d}>{d}일{d === 90 ? ' (기본)' : ''}</option>)}
          </select>
        </div>
        <Button type="submit" size="sm" loading={creating} disabled={!name.trim() || atLimit}>발급</Button>
      </form>
      {atLimit && <p className="text-[12px] text-warning">활성 토큰은 {AUTOLOG_LIMITS.activeTokens}개까지입니다. 쓰지 않는 토큰을 폐기한 뒤 발급하세요.</p>}

      {status === 'loading' && <div className="flex justify-center py-4"><Spinner /></div>}
      {status === 'error' && (
        <p className="text-[12px] text-danger">
          토큰 목록을 불러오지 못했습니다. <button type="button" className="p-0 font-medium underline" onClick={() => void reload()}>다시 시도</button>
        </p>
      )}
      {status === 'ready' && tokens.length === 0 && <p className="text-[12px] text-foreground-tertiary">발급한 토큰이 없습니다.</p>}
      {status === 'ready' && tokens.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {tokens.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground">
                  <span className="truncate">{t.name}</span>{t.expired && <span className="shrink-0 text-[11px] text-danger">만료됨</span>}
                </span>
                <span className="font-mono text-[11px] text-foreground-tertiary">{t.tokenPrefix}…</span>
              </div>
              <div className="flex flex-col text-[11px] text-foreground-tertiary">
                <span>만료 {fmt(t.expiresAt)}</span>
                <span>마지막 사용 {fmt(t.lastUsedAt)}</span>
              </div>
              <Button variant="secondary" size="sm" loading={revokingIds.has(t.id)} onClick={() => confirmRevoke(t.id, t.name)}>폐기</Button>
            </li>
          ))}
        </ul>
      )}

      <TokenPasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} onSubmit={issueWithPassword} />
      <TokenRevealDialog token={plainToken} onClose={() => setPlainToken(null)} />
    </div>
  );
}
