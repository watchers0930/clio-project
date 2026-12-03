'use client';

import { ShareLinkList } from '@/components/documents/share-link-list';
import { useShareLinks } from '@/hooks/use-share-links';
import { SHARE_LINK_LIST_LIMIT } from '@/lib/share/share-request';

// 설정 탭 '공유 링크' — 내가 만든 외부 공유 링크 전체를 한곳에서 보고 해제(문서마다 공유 창을 열지 않아도 되게)

export function ShareLinksSection() {
  const { links, status, revokingTokens, reload, revoke } = useShareLinks('all');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 rounded-xl border border-[#E2E5EA] bg-white p-5">
        <p className="text-sm font-medium text-foreground">외부 공유 링크 관리</p>
        <p className="text-[13px] text-foreground-secondary">
          문서·파일을 외부에 보낼 때 만든 링크입니다. 더 이상 필요 없거나 잘못 보낸 링크는 해제하면 바로 열리지 않습니다.
        </p>
        {status === 'ready' && links.length >= SHARE_LINK_LIST_LIMIT && (
          <p className="text-[12px] text-foreground-tertiary">최근 {SHARE_LINK_LIST_LIMIT}개만 보입니다. 오래된 링크는 해당 문서의 공유 창에서 확인하세요.</p>
        )}
      </div>
      <ShareLinkList
        links={links}
        status={status}
        revokingTokens={revokingTokens}
        onRevoke={revoke}
        onRetry={() => { void reload(); }}
        showTarget
        scrollable={false}
        frameClassName="rounded-xl border border-[#E2E5EA] bg-white p-5"
      />
    </div>
  );
}
