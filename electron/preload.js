const { contextBridge, ipcRenderer } = require('electron');

// heartbeat tick 구독 콜백 매핑 (off 시 동일 참조로 해제하기 위해 보관)
const heartbeatListeners = new Map();
// app-quitting(정상 종료 직전) 구독 콜백 매핑
const quitListeners = new Map();
// 근태 멈춤 상태(트레이 숨김·잠금·절전) 구독 콜백 매핑
const pausedListeners = new Map();
// 알림 창 [열기] → 열 대화방 구독 콜백 매핑
const popupOpenListeners = new Map();

contextBridge.exposeInMainWorld('electronAPI', {
  // 파일을 네이티브 앱(한글, Word 등)으로 열기
  openFile: (absolutePath) => ipcRenderer.invoke('file:open', absolutePath),

  // 파인더/탐색기에서 파일 위치 열기
  showInFolder: (absolutePath) => ipcRenderer.invoke('file:showInFolder', absolutePath),

  // 폴더 선택 다이얼로그 (절대 경로 반환)
  openFolderDialog: () => ipcRenderer.invoke('dialog:openFolder'),

  // 저장된 폴더 경로
  getFolderPath: () => ipcRenderer.invoke('folder:getPath'),
  setFolderPath: (p) => ipcRenderer.invoke('folder:setPath', p),

  // 파일 시스템 (Node.js 기반, Web API 대체)
  listFiles: (folderPath) => ipcRenderer.invoke('fs:listFiles', folderPath),
  readFile: (absolutePath) => ipcRenderer.invoke('fs:readFile', absolutePath),
  stat: (absolutePath) => ipcRenderer.invoke('fs:stat', absolutePath),

  // 근태 heartbeat (설계서 §4.1) — main이 보내는 tick 구독 + 자동실행 제어
  attendance: {
    // main의 3분 tick 구독. cb는 인자 없이 호출된다(이벤트 객체 미노출).
    onHeartbeatTick: (cb) => {
      if (typeof cb !== 'function') return;
      const listener = () => cb();
      heartbeatListeners.set(cb, listener);
      ipcRenderer.on('attendance:heartbeat-tick', listener);
    },
    offHeartbeatTick: (cb) => {
      const listener = heartbeatListeners.get(cb);
      if (listener) {
        ipcRenderer.removeListener('attendance:heartbeat-tick', listener);
        heartbeatListeners.delete(cb);
      }
    },
    // 정상 종료 직전 신호 구독(renderer가 마지막 heartbeat=퇴근시각을 전송)
    onAppQuitting: (cb) => {
      if (typeof cb !== 'function') return;
      const listener = () => cb();
      quitListeners.set(cb, listener);
      ipcRenderer.on('attendance:app-quitting', listener);
    },
    offAppQuitting: (cb) => {
      const listener = quitListeners.get(cb);
      if (listener) {
        ipcRenderer.removeListener('attendance:app-quitting', listener);
        quitListeners.delete(cb);
      }
    },
    // 근태 멈춤 상태 — main 이 판단하고 renderer 는 따른다(멈춘 동안 재시도·재인증 전송도 하지 않음)
    getPaused: () => ipcRenderer.invoke('attendance:getPaused'),
    onPausedChange: (cb) => {
      if (typeof cb !== 'function') return;
      const listener = (_e, paused) => cb(Boolean(paused));
      pausedListeners.set(cb, listener);
      ipcRenderer.on('attendance:paused', listener);
    },
    offPausedChange: (cb) => {
      const listener = pausedListeners.get(cb);
      if (listener) {
        ipcRenderer.removeListener('attendance:paused', listener);
        pausedListeners.delete(cb);
      }
    },
    // 자동실행 상태 조회/변경 → { openAtLogin, supported }
    getAutoLaunch: () => ipcRenderer.invoke('attendance:getAutoLaunch'),
    setAutoLaunch: (enabled) => ipcRenderer.invoke('attendance:setAutoLaunch', enabled),
  },

  // 트레이에 숨긴 창을 다시 띄우기(시스템 알림 클릭 시)
  showWindow: () => ipcRenderer.invoke('window:show'),

  // 새 메시지 알림 창(우측 하단) — 띄우기·지우기, [열기]를 누르면 열 대화방 id 를 받는다
  messagePopup: {
    show: (item) => ipcRenderer.invoke('message-popup:show', item),
    clear: () => ipcRenderer.invoke('message-popup:clear'),
    onOpenChannel: (cb) => {
      if (typeof cb !== 'function') return;
      const listener = (_e, channelId) => { if (typeof channelId === 'string') cb(channelId); };
      popupOpenListeners.set(cb, listener);
      ipcRenderer.on('message-popup:open-channel', listener);
    },
    offOpenChannel: (cb) => {
      const listener = popupOpenListeners.get(cb);
      if (listener) {
        ipcRenderer.removeListener('message-popup:open-channel', listener);
        popupOpenListeners.delete(cb);
      }
    },
  },

  // 설치된 데스크탑 앱 버전(v7.130.0~) — 없으면 그 이전 앱
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),

  // Electron 여부 식별
  isElectron: true,
  platform: process.platform,
});
