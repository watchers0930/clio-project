'use client';

/**
 * 윈도우·맥 시스템 알림(화면 구석 알림) — 클리오 창을 보고 있지 않을 때만 띄운다.
 * 웹 브라우저와 데스크탑 앱(Electron 은 웹 Notification 을 OS 알림으로 보여 준다) 공용.
 */

type ElectronWindowBridge = { showWindow?: () => Promise<unknown> } | undefined;

/** 사용자가 지금 클리오 화면을 보고 있는지 — 다른 탭·다른 프로그램·최소화·트레이 숨김이면 false */
export function isClioInFront(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** 클리오 창을 앞으로 — 데스크탑 앱은 트레이에 숨겨진 창도 다시 띄운다(새 앱에만 있는 기능, 옛 앱은 focus 만) */
export function bringClioToFront(): void {
  const bridge = (window as Window & { electronAPI?: ElectronWindowBridge }).electronAPI;
  void bridge?.showWindow?.().catch(() => undefined);
  window.focus();
}

/** 알림 권한이 아직 정해지지 않았으면 첫 클릭·키 입력 때 한 번 묻는다(사용자 동작 없이 물으면 브라우저가 조용히 막는다) */
export function requestNotificationPermissionOnGesture(): () => void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return () => undefined;
  const ask = () => {
    cleanup();
    if (Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
  };
  const cleanup = () => {
    window.removeEventListener('pointerdown', ask);
    window.removeEventListener('keydown', ask);
  };
  window.addEventListener('pointerdown', ask);
  window.addEventListener('keydown', ask);
  return cleanup;
}

interface SystemNotificationInput {
  title: string;
  body: string;
  /** 같은 tag 는 앞 알림을 바꿔 끼운다(같은 대화방 메시지가 알림 센터에 쌓이지 않게) */
  tag: string;
  onClick: () => void;
}

const BODY_MAX = 120;
// 띄운 시스템 알림 — 로그아웃·계정 전환 때 앞 사용자 내용이 남지 않게 한꺼번에 닫는다.
// onclose 로 지우지 않는다: Windows 는 화면에서 사라져 알림 센터로 옮겨 갈 때도 close 가 올 수 있어, 그 뒤 클릭이 무시된다.
// 대신 세대 번호로 '계정이 바뀌기 전 알림'을 가려내고, 목록은 상한으로 자른다.
const SHOWN_LIMIT = 50;
const shown = new Set<Notification>();
let generation = 0;

export function closeAllSystemNotifications(): void {
  generation += 1;
  shown.forEach((n) => n.close());
  shown.clear();
}

export function showSystemNotification({ title, body, tag, onClick }: SystemNotificationInput): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const text = body.length > BODY_MAX ? `${body.slice(0, BODY_MAX)}…` : body;
    const n = new Notification(title, { body: text, tag, icon: '/favicon.ico' });
    const born = generation;
    shown.add(n);
    if (shown.size > SHOWN_LIMIT) {
      const oldest = shown.values().next().value as Notification;
      shown.delete(oldest);
      oldest.close(); // 목록에서 빼는 알림은 닫아서, 계정 전환 때 못 닫고 남는 알림이 없게
    }
    n.onclick = () => {
      shown.delete(n);
      n.close();
      if (born !== generation) return; // 계정이 바뀌기 전 알림 — 앞 사용자 링크로 이동하지 않는다
      bringClioToFront();
      onClick();
    };
  } catch {
    // 일부 모바일 브라우저는 생성자를 막는다(서비스워커 전용) — 화면 안 모달로 충분
  }
}
