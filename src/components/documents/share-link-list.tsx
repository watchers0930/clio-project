'use client';

import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useConfirmDialog } from '@/hooks/use-confirm-dialog';
import type { ShareLinkItem } from '@/hooks/use-share-links';

interface ShareLinkListProps {
  links: ShareLinkItem[];
  status: 'loading' | 'ready' | 'error';
  revokingTokens: ReadonlySet<string>;
  onRevoke: (token: string) => Promise<string | null>;
  onRetry: () => void;
  /** 어느 문서·파일의 링크인지 표시(설정 '공유 링크' 탭처럼 여러 대상을 한 목록에 보일 때) */
  showTarget?: boolean;
  /** 목록 높이를 제한하고 안에서 스크롤(공유 창). 설정 탭은 화면 스크롤을 쓴다 */
  scrollable?: boolean;
  /** 바깥 테두리·여백(기본=공유 창 안의 구분선 섹션) */
  frameClassName?: string;
}

const formatDate = (value: string | null) => (value ? new Date(value).toLocaleDateString('ko-KR') : '');
const TARGET_LABEL: Record<string, string> = { document: '문서', file: '파일' };

/**
 * 내가 이 대상으로 만든 외부 공유 링크(동료가 만든 링크는 각자 끊는다) — 유출된 링크를 끊을 수 있게 목록과 해제 버튼을 둔다.
 * 간격은 gap/padding 으로만(앱 전역 `* {margin:0}` 때문에 margin 유틸은 0이 된다).
 */
export function ShareLinkList({ links, status, revokingTokens, onRevoke, onRetry, showTarget = false, scrollable = true, frameClassName = 'border-t border-border px-6 py-5' }: ShareLinkListProps) {
  const toast = useToast();
  const { confirmState, openConfirm, closeConfirm } = useConfirmDialog();

  const askRevoke = (link: ShareLinkItem) => {
    openConfirm(
      '이 공유 링크를 해제할까요?',
      '해제하면 이 링크로는 더 이상 볼 수 없습니다. 되돌릴 수 없습니다.',
      async () => {
        closeConfirm();
        const error = await onRevoke(link.token);
        if (error) toast.error(error);
        else toast.success('공유 링크를 해제했습니다.');
      },
      { confirmLabel: '해제', variant: 'danger' },
    );
  };

  return (
    <section className={`flex flex-col gap-2.5 ${frameClassName}`}>
      <h4 className="text-sm font-semibold text-foreground">내가 만든 공유 링크</h4>
      {status === 'loading' && <p className="text-xs text-foreground-secondary">불러오는 중…</p>}
      {status === 'error' && (
        <div className="flex items-center gap-3 text-xs text-foreground-secondary">
          공유 링크 목록을 불러오지 못했습니다.
          <button type="button" onClick={onRetry} className="rounded-lg border border-border px-3 py-1.5 text-foreground hover:bg-surface-secondary">다시 시도</button>
        </div>
      )}
      {status === 'ready' && links.length === 0 && (
        <p className="text-xs text-foreground-secondary">만든 공유 링크가 없습니다.</p>
      )}
      {status === 'ready' && links.length > 0 && (
        <ul className={`flex flex-col gap-2 ${scrollable ? 'max-h-60 overflow-y-auto' : ''}`}>
          {links.map((link) => {
            const expired = link.expired;
            const revoking = revokingTokens.has(link.token);
            return (
              <li key={link.token} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5 text-xs">
                  {showTarget && (
                    <span className="truncate text-[13px] font-medium text-foreground" title={link.title ?? undefined}>
                      [{TARGET_LABEL[link.resourceType] ?? '기타'}] {link.title || '제목 없음'}
                    </span>
                  )}
                  <span className="text-foreground">
                    …{link.token.slice(-4)} · {formatDate(link.createdAt)} 생성{link.hasPassword ? ' · 비밀번호' : ''} · 조회 {link.viewCount}회
                  </span>
                  <span className={expired ? 'text-danger' : 'text-foreground-secondary'}>
                    {link.expiresAt ? (expired ? `${formatDate(link.expiresAt)} 만료됨` : `${formatDate(link.expiresAt)}까지`) : '만료 없음'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => askRevoke(link)}
                  disabled={revoking}
                  className="shrink-0 rounded-lg border border-danger/40 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/5 disabled:opacity-50"
                >
                  {revoking ? '해제 중…' : '해제'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel ?? '해제'}
        variant={confirmState.variant ?? 'danger'}
        onConfirm={confirmState.onConfirm}
        onCancel={closeConfirm}
      />
    </section>
  );
}
