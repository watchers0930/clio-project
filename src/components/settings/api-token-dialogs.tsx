'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Eye, EyeOff } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/ui/toast';

// 토큰 발급 보조 창 — 로그인 비밀번호 재확인(설계 D8) / 발급된 평문 토큰 1회 표시

interface PasswordDialogProps {
  open: boolean;
  onClose: () => void;
  /** 확인·발급 — 성공하면 null, 실패하면 입력칸 아래에 보일 사유 */
  onSubmit: (password: string) => Promise<string | null>;
}

export function TokenPasswordDialog({ open, onClose, onSubmit }: PasswordDialogProps) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // 닫힌 뒤 늦게 돌아온 결과가 다음에 연 창의 오류·로딩 표시를 오염시키지 않게 한다
  const attempt = useRef(0);
  const close = () => { attempt.current++; setPassword(''); setError(''); setBusy(false); onClose(); };
  const submit = async () => {
    if (!password || busy) return;
    const mine = ++attempt.current;
    setBusy(true);
    setError('');
    const reason = await onSubmit(password);
    if (mine !== attempt.current) return;
    setBusy(false);
    setPassword('');
    if (reason) setError(reason);
  };

  return (
    <Modal open={open} onClose={close} size="sm" title="로그인 비밀번호 확인" description="AI 연결 토큰은 로그인 비밀번호를 다시 확인한 뒤 발급됩니다.">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label htmlFor="token-password" className="text-[12px] font-medium text-foreground-secondary">로그인 비밀번호</label>
        <div className="relative">
          <input
            id="token-password"
            type={show ? 'text' : 'password'}
            value={password}
            autoFocus
            autoComplete="current-password"
            aria-invalid={!!error}
            aria-describedby={error ? 'token-password-error' : undefined}
            onChange={(e) => { setPassword(e.target.value); setError(''); }}
            className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-2.5 pr-10 text-[13px] text-foreground placeholder:text-foreground-quaternary focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? '비밀번호 숨기기' : '비밀번호 보기'} className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground-secondary">
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {error && <p id="token-password-error" role="alert" className="text-[12px] font-medium text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={close}>취소</Button>
          <Button type="submit" size="sm" loading={busy} disabled={!password}>확인 후 발급</Button>
        </div>
      </form>
    </Modal>
  );
}

interface RevealDialogProps {
  token: string | null;
  onClose: () => void;
}

/** 평문 토큰은 이 창에서만 보인다 — 닫으면 호출부가 값을 버린다 */
export function TokenRevealDialog({ token, onClose }: RevealDialogProps) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      toast.error('복사하지 못했습니다. 직접 선택해 복사해 주세요.');
    }
  };
  const close = () => { setCopied(false); onClose(); };

  return (
    // 복사 전에는 배경 클릭·Esc 로 닫히지 않게 한다(실수로 닫으면 다시 볼 수 없다) — 아래 [닫기] 버튼은 언제나 닫는다
    <Modal open={!!token} onClose={copied ? close : () => {}} size="md" title="토큰이 발급되었습니다">
      <div className="flex flex-col gap-4">
        <div className="flex gap-2.5 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-[12px] leading-relaxed text-foreground-secondary">
          <span className="flex h-5 shrink-0 items-center"><AlertTriangle size={15} className="text-warning" /></span>
          <p>이 창을 닫으면 토큰을 <strong className="text-foreground">다시 볼 수 없습니다</strong>. 지금 복사해 아래 ‘AI 연결 안내’대로 별도 터미널에서 연결하세요. 메신저·메모·문서에 붙여넣지 마세요.</p>
        </div>
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-secondary px-3 py-2.5">
          <code className="min-w-0 flex-1 select-all break-all font-mono text-[12px] text-foreground">{token}</code>
          <button type="button" onClick={() => void copy()} aria-label="토큰 복사" className="shrink-0 rounded-md p-1 text-foreground-secondary hover:bg-white hover:text-foreground">
            {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
          </button>
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={close}>{copied ? '복사했습니다 — 닫기' : '닫기'}</Button>
        </div>
      </div>
    </Modal>
  );
}
