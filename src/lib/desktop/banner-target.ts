/**
 * 사이드바 데스크탑앱 배너 대상.
 * - 웹(브라우저): 방문자 OS('win' | 'mac') — 설치 유도
 * - 데스크탑 앱: 옛 버전이면 'update-…' — 새 버전 받기 안내(자동 업데이트가 없어 앱 안에서 알릴 길이 이것뿐)
 *   옛 버전 판별 = 새 메시지 알림 창(electronAPI.messagePopup, v7.129.1~)이 없음. 앱은 운영 웹을 띄우므로
 *   웹 배포만으로 이미 설치된 옛 앱(v7.87.0·v7.126.0 — platform·attendance 는 있고 messagePopup 은 없음)에도 보인다.
 * - 그 밖(모바일·iPad·Linux·최신 앱): '' — 숨김
 */
export type BannerTarget = 'win' | 'mac' | 'update-win' | 'update-mac' | '';

export interface ElectronBridgeShape {
  attendance?: unknown;
  platform?: string;
  messagePopup?: unknown;
}

export function bannerTarget(bridge: ElectronBridgeShape | undefined, userAgent: string): BannerTarget {
  if (bridge?.attendance) {
    if (bridge.messagePopup) return '';
    return bridge.platform === 'win32' ? 'update-win' : bridge.platform === 'darwin' ? 'update-mac' : '';
  }
  if (/Windows/i.test(userAgent)) return 'win';
  if (/Macintosh/i.test(userAgent)) return 'mac';
  return '';
}
