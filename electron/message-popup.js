const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');

/**
 * 새 메시지 알림 창 — 클리오를 보고 있지 않을 때(트레이 숨김·최소화·다른 프로그램 사용 중) 모니터 우측 하단에 띄운다.
 * 윈도우·맥 기본 알림은 몇 초 뒤 사라지고 방해 금지 모드에선 안 뜨므로, 사용자가 [닫기](×)를 누를 때까지 남긴다(대장 지시).
 *  [열기]·클리오 창으로 돌아오기로는 닫지 않는다. 예외는 로그아웃·계정 전환뿐(앞 사용자 메시지가 남지 않게)
 *  - 내용은 앱 안의 파일(message-popup.html)로만 그리고, 메시지는 글자로만 넣는다(renderer 가 textContent 사용)
 *  - 클리오 페이지(isClioSender)만 띄우기·지우기를 요청할 수 있고, 알림 창은 [열기]·[닫기] 두 가지만 보낼 수 있다
 *  - 대화방이 여러 개면 창 하나에 모아 '가장 최근 보낸 사람 + 건수'로 보인다
 */
// 창 크기 = 카드 + 그림자 자리(창은 투명, 카드 둘레 여백은 message-popup.css body padding)
const WIDTH = 444;
const HEIGHT = 284;
const MARGIN = 4;
const NAME_MAX = 40;
const PREVIEW_MAX = 121;
const CHANNELS_MAX = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  // 제어 문자(줄바꿈 포함)는 공백으로 — 알림 창은 한 줄만 보인다
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}

function registerMessagePopup({ isClioSender, isClioUrl, getMainWindow, showMainWindow }) {
  let popup = null;
  let ready = false;
  // 대화방 id → { senderName, preview, count } — Map 순서 = 받은 순서(마지막이 가장 최근)
  const items = new Map();

  function summary() {
    const entries = Array.from(items.entries());
    const [channelId, latest] = entries[entries.length - 1];
    let total = 0;
    for (const [, item] of entries) total += item.count;
    return { channelId, senderName: latest.senderName, preview: latest.preview, total, channels: entries.length };
  }

  function render() {
    if (!popup || popup.isDestroyed() || !ready || items.size === 0) return;
    // 방 id 는 알림 창에 주지 않는다([열기]는 main 이 가진 값으로 처리)
    const { senderName, preview, total, channels } = summary();
    popup.webContents.send('message-popup:data', { senderName, preview, total, channels });
  }

  function placeBottomRight(win) {
    // 지금 쓰고 있는 모니터(마우스가 있는 화면)의 작업 표시줄·Dock 을 뺀 영역(workArea) 안쪽 우측 하단
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    win.setBounds({
      x: Math.round(workArea.x + workArea.width - WIDTH - MARGIN),
      y: Math.round(workArea.y + workArea.height - HEIGHT - MARGIN),
      width: WIDTH,
      height: HEIGHT,
    });
  }

  function ensurePopup() {
    if (popup && !popup.isDestroyed()) return popup;
    ready = false;
    popup = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      // 둥근 카드·그림자만 보이게 창 배경은 투명(OS 창 그림자는 끔 — 네모 그림자가 생기지 않게)
      transparent: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      // 맥: 패널 형식이어야 전체화면 앱(분할 화면 포함) 위와 모든 데스크탑에 보인다 — 일반 창은 전체화면 모니터에서 안 보였다(대장 보조 모니터 실측).
      // 패널은 원래 모든 데스크탑에 보이므로 setVisibleOnAllWorkspaces(부를 때마다 Dock 을 잠깐 숨김)는 쓰지 않는다
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      title: 'CLIO 새 메시지',
      webPreferences: {
        preload: path.join(__dirname, 'message-popup-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    // 다른 프로그램·작업 표시줄보다 위(pop-up-menu 이상)
    popup.setAlwaysOnTop(true, 'screen-saver');
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', (event) => event.preventDefault());
    popup.webContents.once('did-finish-load', () => {
      ready = true;
      render();
    });
    popup.on('closed', () => {
      popup = null;
      ready = false;
    });
    popup.loadFile(path.join(__dirname, 'message-popup.html'));
    return popup;
  }

  /** 알림 창을 닫고 모아 둔 알림을 비운다 — [닫기](×)·로그아웃·계정 전환 때만 */
  function dismiss() {
    items.clear();
    if (popup && !popup.isDestroyed() && popup.isVisible()) popup.hide();
  }

  function mainWindowInFront() {
    const win = getMainWindow();
    return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused());
  }

  ipcMain.handle('message-popup:show', (event, payload) => {
    if (!isClioSender(event) || !payload || typeof payload !== 'object') return false;
    const channelId = typeof payload.channelId === 'string' && UUID_RE.test(payload.channelId) ? payload.channelId : null;
    if (!channelId) return false;
    // 그사이 사용자가 클리오로 돌아왔으면 띄우지 않는다(클리오 안의 알림 모달이 보여 준다)
    if (mainWindowInFront()) return false;
    // 같은 방 메시지가 몰려 오면 화면이 묶어서 한 번 보낸다 — 실제 건수만큼 센다
    const added = Number.isInteger(payload.count) && payload.count > 0 ? Math.min(payload.count, 999) : 1;
    const prev = items.get(channelId);
    items.delete(channelId);
    items.set(channelId, {
      senderName: cleanText(payload.senderName, NAME_MAX) || '알 수 없는 사용자',
      preview: cleanText(payload.preview, PREVIEW_MAX),
      count: Math.min((prev ? prev.count : 0) + added, 9999),
    });
    while (items.size > CHANNELS_MAX) items.delete(items.keys().next().value);
    const win = ensurePopup();
    placeBottomRight(win);
    render();
    // 포커스를 빼앗지 않고 띄운다 — 다른 프로그램에서 치던 글자가 알림 창으로 가지 않게
    if (!win.isVisible()) win.showInactive();
    return true;
  });

  ipcMain.handle('message-popup:clear', (event) => {
    if (!isClioSender(event)) return false;
    dismiss();
    return true;
  });

  const fromPopup = (event) => Boolean(popup && !popup.isDestroyed() && event.sender === popup.webContents);

  ipcMain.handle('message-popup:open', (event) => {
    if (!fromPopup(event) || items.size === 0) return false;
    // [열기]는 창을 닫지 않는다 — 닫기는 [닫기]로만
    const { channelId } = summary();
    showMainWindow();
    const win = getMainWindow();
    // 클리오 페이지가 떠 있을 때만 방 id 를 보낸다(로그인 이동 중 외부 페이지에는 보내지 않음)
    if (win && !win.isDestroyed() && isClioUrl(win.webContents.getURL())) {
      win.webContents.send('message-popup:open-channel', channelId);
    }
    return true;
  });

  ipcMain.handle('message-popup:close', (event) => {
    if (!fromPopup(event)) return false;
    dismiss();
    return true;
  });

}

module.exports = { registerMessagePopup };
