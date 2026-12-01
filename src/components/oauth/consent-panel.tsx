'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui';
import { useOAuthConsent } from '@/hooks/use-oauth-consent';
import type { OAuthConsentView } from '@/types/oauth';
import { ConsentShell } from './consent-shell';
import { ConsentNotice } from './consent-status';

// 웹 AI 연결 동의 카드 — 앱 정보·권한 설명·허용/거부 (설계서 web-ai-oauth.design §7.1)
// 표시만 한다: 값은 서버가 Supabase 조회 결과로 만든 view 그대로, 결정은 훅이 서버에 보낸다.

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <dt className="text-[12px] font-medium text-foreground-tertiary">{label}</dt>
      <dd className="min-w-0 break-all text-[14px] text-foreground">{children}</dd>
    </div>
  );
}

export function ConsentPanel({ view }: { view: OAuthConsentView }) {
  const { pending, redirecting, error, decide } = useOAuthConsent(view.authorizationId);
  const locked = pending !== null || redirecting;

  return (
    <ConsentShell title="AI 앱 연결 요청">
      <p className="text-[13px] leading-relaxed text-foreground-secondary">
        아래 앱이 클리오 계정에 연결하려고 합니다. 직접 연결을 시작한 앱이 맞는지 확인해 주세요.
      </p>

      <dl className="flex flex-col gap-5 rounded-xl border border-border bg-surface-secondary px-5 py-5">
        <InfoRow label="앱 이름">
          <span className="flex flex-col gap-2.5">
            <span className="font-semibold">{view.clientName}</span>
            <span className="font-en text-[12px] text-foreground-tertiary">client_id: {view.clientId}</span>
          </span>
        </InfoRow>
        {view.clientUri && <InfoRow label="앱 주소">{view.clientUri}</InfoRow>}
        <InfoRow label="허용 후 돌아갈 주소">
          <span className="font-en">{view.redirectUri}</span>
        </InfoRow>
        <InfoRow label="요청 범위">
          {view.scopes.length > 0 ? (
            <span className="flex flex-wrap gap-2.5">
              {view.scopes.map((scope, i) => (
                <span key={`${i}-${scope}`} className="rounded-full border border-border bg-white px-2.5 py-0.5 font-en text-[12px] text-foreground-secondary">
                  {scope}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-foreground-tertiary">요청 범위 없음</span>
          )}
        </InfoRow>
        <InfoRow label="로그인 계정">
          <span className="font-en">{view.userEmail}</span>
        </InfoRow>
      </dl>

      <p className="text-[14px] font-medium leading-relaxed text-foreground">
        허용하면 이 앱이 내 주간업무 작업을 조회·등록·삭제하고, 클리오 메모를 저장할 수 있습니다.
      </p>

      {error && <ConsentNotice tone="alert">{error}</ConsentNotice>}
      {redirecting && <ConsentNotice tone="status">앱으로 돌아가는 중입니다…</ConsentNotice>}
      {/* 보조기술용 진행 안내 — 영역을 항상 두어 처리 중·이동 중 변화가 읽히게(G5) */}
      <p role="status" aria-live="polite" className="sr-only">
        {redirecting ? '앱으로 돌아가는 중입니다' : pending ? '요청을 처리하는 중입니다' : ''}
      </p>

      <div className="flex gap-2.5" aria-busy={locked}>
        <Button
          type="button"
          variant="secondary"
          className="flex-1"
          aria-label={`${view.clientName} 연결 거부`}
          loading={pending === 'deny'}
          disabled={locked}
          onClick={() => void decide('deny')}
        >
          거부
        </Button>
        <Button
          type="button"
          variant="primary"
          className="flex-1"
          aria-label={`${view.clientName} 연결 허용`}
          loading={pending === 'approve'}
          disabled={locked}
          onClick={() => void decide('approve')}
        >
          허용
        </Button>
      </div>
    </ConsentShell>
  );
}
