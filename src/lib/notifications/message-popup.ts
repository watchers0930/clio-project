'use client';

/**
 * 데스크탑 앱 '새 메시지 알림 창'(모니터 우측 하단, 닫을 때까지 유지) — 새 데스크탑 앱에만 있다.
 * 옛 앱·웹 브라우저는 hasMessagePopup() 이 false 라 호출부가 시스템 알림으로 대신한다.
 */

export interface MessagePopupItem {
  channelId: string;
  senderName: string;
  preview: string;
  /** 이번에 묶어서 알리는 이 방 메시지 수 */
  count: number;
}

type MessagePopupBridge = {
  show: (item: MessagePopupItem) => Promise<unknown>;
  clear: () => Promise<unknown>;
  onOpenChannel: (cb: (channelId: string) => void) => void;
  offOpenChannel: (cb: (channelId: string) => void) => void;
};

function bridge(): MessagePopupBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { electronAPI?: { messagePopup?: MessagePopupBridge } }).electronAPI?.messagePopup;
}

export function hasMessagePopup(): boolean {
  return Boolean(bridge());
}

// 창에 보낼 글자 수 상한 — 알림 창은 첫 줄만 보인다(main 에서도 다시 자른다)
const NAME_MAX = 40;
const PREVIEW_MAX = 120;

/** 메시지 첫 줄(빈 줄 건너뜀) */
export function firstLine(content: string | null | undefined): string {
  const line = (content ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX)}…` : line;
}

export function showMessagePopup(item: MessagePopupItem): void {
  void bridge()?.show({
    channelId: item.channelId,
    senderName: item.senderName.slice(0, NAME_MAX),
    preview: item.preview.slice(0, PREVIEW_MAX + 1),
    count: item.count,
  }).catch(() => undefined);
}

/** 로그아웃·계정 전환 — 앞 사용자 알림 창을 닫는다 */
export function clearMessagePopup(): void {
  void bridge()?.clear().catch(() => undefined);
}

/** 알림 창의 [열기] — 데스크탑 앱이 창을 앞으로 띄운 뒤 이 방을 열라고 알려 준다 */
export function subscribeMessagePopupOpen(cb: (channelId: string) => void): () => void {
  const b = bridge();
  if (!b) return () => undefined;
  b.onOpenChannel(cb);
  return () => b.offOpenChannel(cb);
}
