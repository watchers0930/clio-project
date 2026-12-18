'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Download } from 'lucide-react';
import { bannerTarget, type BannerTarget, type ElectronBridgeShape } from '@/lib/desktop/banner-target';

// 설치 파일 다운로드 URL(.dmg/.exe)은 빌드·호스팅 후 env로 주입한다.
// OS별로 분리: macOS=dmg, Windows=exe. 해당 OS URL 미설정이면 배너를 노출하지 않는다(안전).
const MAC_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL ?? '';
const WIN_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL_WIN ?? '';

// getSnapshot 규칙상 동일 환경에서 항상 같은 string 을 돌려줘야 한다 — 판정은 lib/desktop/banner-target
function getTarget(): BannerTarget {
  return bannerTarget((window as Window & { electronAPI?: ElectronBridgeShape }).electronAPI, navigator.userAgent);
}

/**
 * 데스크탑앱 설치 유도 배너.
 * - 웹(브라우저)에서는 설치 유도, Electron 앱 내부에서는 옛 버전일 때만 '새 버전 받기'(최신이면 숨김).
 * - 방문자 OS를 감지해 Windows=exe / macOS=dmg 설치 파일로 연결한다.
 * - 해당 OS 다운로드 URL 미설정 시 숨긴다(안전).
 * - 사이드바 접힘(collapsed, 데스크탑) 시 숨긴다.
 * ⚠️ 브라우저 보안상 "자동 설치"는 불가능하다 — 다운로드 후 사용자가 직접 설치한다.
 *   설치 후에는 부팅 시 자동 실행(setAutoLaunch)·출퇴근 자동 기록(heartbeat)이 동작한다.
 */
export function DesktopAppBanner({ collapsed, mobile }: { collapsed?: boolean; mobile?: boolean }) {
  // 서버 렌더에서는 숨김, 클라이언트에서 웹 환경(Electron 아님)일 때 OS를 판정한다.
  // useSyncExternalStore로 SSR hydration mismatch 없이 판정한다.
  const target = useSyncExternalStore(
    () => () => {},
    getTarget,
    () => '' as const,
  );

  const update = target.startsWith('update-');
  const isWin = target === 'win' || target === 'update-win';
  const url = target === '' ? '' : isWin ? WIN_URL : MAC_URL;
  if (!url || (collapsed && !mobile)) return null;

  const osLabel = isWin ? 'Windows' : 'Mac';
  const title = update ? `새 데스크탑앱이 있어요 (${osLabel})` : `데스크탑앱 설치 (${osLabel})`;
  const sub = update ? '받아서 덮어 설치하면 새 메시지 알림 창이 생겨요' : '설치하면 출퇴근이 자동 기록돼요';

  return (
    <a
      href={url}
      download
      target="_blank"
      rel="noopener noreferrer"
      className="mx-3 mb-3 flex items-center gap-2.5 rounded-xl bg-primary/15 px-3 py-2.5 text-white transition-colors hover:bg-primary/25"
    >
      <Monitor size={16} className="flex-shrink-0 text-primary-light" />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold">{title}</p>
        <p className="text-[10px] text-white/70">{sub}</p>
      </div>
      <Download size={15} className="flex-shrink-0 text-white/70" />
    </a>
  );
}
