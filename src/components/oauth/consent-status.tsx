import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { ConsentShell } from './consent-shell';

// 웹 AI 연결 결과 카드 — 오류·이미 허용·처리 결과 안내 (설계서 web-ai-oauth.design §3.3·§7.1, R22: 실패·대기 = 정보색)

/** 정보색 안내 상자. 실패는 alert, 진행 안내는 status 로 읽힌다 */
export function ConsentNotice({ tone, children }: { tone: 'alert' | 'status'; children: ReactNode }) {
  return (
    <div
      role={tone}
      className="flex items-start gap-2.5 rounded-xl border border-border-tint bg-primary-tint px-4 py-3 text-[13px] leading-relaxed text-primary"
    >
      <span className="flex h-5 shrink-0 items-center" aria-hidden="true">
        <Info size={16} strokeWidth={1.8} />
      </span>
      <p className="min-w-0 break-words">{children}</p>
    </div>
  );
}

export function ConsentErrorCard({ message }: { message: string }) {
  return (
    <ConsentShell title="연결 요청을 열 수 없습니다">
      <ConsentNotice tone="alert">{message}</ConsentNotice>
      <p className="text-[13px] leading-relaxed text-foreground-secondary">
        이 창을 닫고, 사용하던 AI 앱에서 클리오를 다시 연결해 주세요.
      </p>
    </ConsentShell>
  );
}

/** 이미 허용한 요청 — 자동 이동하지 않고 사용자가 눌러서 돌아간다(§3.3) */
export function ConsentAlreadyApprovedCard({ redirectUrl }: { redirectUrl: string }) {
  return (
    <ConsentShell title="이미 연결을 허용한 앱입니다">
      <p className="text-[13px] leading-relaxed text-foreground-secondary">
        계속을 누르면 연결을 요청한 앱으로 돌아갑니다.
      </p>
      <a
        href={redirectUrl}
        rel="noreferrer"
        className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-white shadow-sm transition-all hover:bg-primary-dark"
      >
        계속
      </a>
    </ConsentShell>
  );
}
