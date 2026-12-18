/**
 * 데스크탑앱 안내 대상(사이드바 받기 버튼·로그인 직후 안내 창 공용).
 * - 웹(브라우저): 방문자 OS('win' | 'mac') — 설치 유도
 * - 데스크탑 앱: 자동 업데이트가 들어간 첫 버전(MIN_DESKTOP_VERSION)보다 낮으면 'update-…' — 새 버전 받기 안내.
 *   그 이상은 앱이 스스로 업데이트(윈도우)하므로 숨김. 앱은 운영 웹을 띄우므로 웹 배포만으로 이미 설치된 옛 앱에도 보인다.
 *   앱 버전: 'old' = 버전을 알려 주는 통로가 없는 앱(v7.129.1 이하), null = 아직 모름(조회 중 — 깜빡이지 않게 숨김)
 * - 그 밖(모바일·iPad·Linux): '' — 숨김
 * 🔴 MIN_DESKTOP_VERSION 을 올리는 웹 배포는 그 버전을 GitHub 최신 릴리스로 공개한 뒤에(받기 링크가 releases/latest)
 */
export const MIN_DESKTOP_VERSION = '7.131.0';

export type BannerTarget = 'win' | 'mac' | 'update-win' | 'update-mac' | '';

export interface ElectronBridgeShape {
  attendance?: unknown;
  platform?: string;
}

/** 'a.b.c' 비교 — a<b 면 음수 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function bannerTarget(bridge: ElectronBridgeShape | undefined, userAgent: string, appVersion: string | null): BannerTarget {
  if (bridge?.attendance) {
    if (appVersion === null) return '';
    const outdated = appVersion === 'old' || compareVersions(appVersion, MIN_DESKTOP_VERSION) < 0;
    if (!outdated) return '';
    return bridge.platform === 'win32' ? 'update-win' : bridge.platform === 'darwin' ? 'update-mac' : '';
  }
  if (/Windows/i.test(userAgent)) return 'win';
  if (/Macintosh/i.test(userAgent)) return 'mac';
  return '';
}
