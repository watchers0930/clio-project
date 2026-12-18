'use client';

import { useSyncExternalStore } from 'react';
import { useDesktopAppVersion } from '@/hooks/use-desktop-app-version';
import { bannerTarget, type BannerTarget, type ElectronBridgeShape } from '@/lib/desktop/banner-target';

type Snapshot = { bridge: ElectronBridgeShape | undefined; ua: string } | null;
let cached: Snapshot = null;
// getSnapshot 은 같은 환경에서 같은 값을 돌려줘야 한다 — 처음 읽은 값을 그대로 쓴다(앱·브라우저는 실행 중 바뀌지 않음)
function getSnapshot(): Snapshot {
  if (!cached) cached = { bridge: (window as Window & { electronAPI?: ElectronBridgeShape }).electronAPI, ua: navigator.userAgent };
  return cached;
}

/** 데스크탑앱 안내 대상(사이드바 받기 버튼·로그인 직후 안내 창) — 앱 버전은 비동기로 받아 판정 */
export function useBannerTarget(): BannerTarget {
  const env = useSyncExternalStore(() => () => {}, getSnapshot, () => null);
  const appVersion = useDesktopAppVersion();
  if (!env) return '';
  return bannerTarget(env.bridge, env.ua, appVersion);
}
