'use client';

import { useDesktopAppVersion } from '@/hooks/use-desktop-app-version';

const WEB_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '';

/** 사이드바 상단 로고 아래 버전 표시 — 웹 버전, 데스크탑 앱이면 앱 버전도(이전 앱은 '이전 버전') */
export function VersionLabel() {
  const appVersion = useDesktopAppVersion();
  if (!WEB_VERSION) return null;
  const app = appVersion === null ? '' : appVersion === 'old' ? ' · 앱 이전 버전' : ` · 앱 v${appVersion}`;
  return <p className="text-[10px] text-white/45 font-num">웹 v{WEB_VERSION}{app}</p>;
}
