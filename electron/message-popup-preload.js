const { contextBridge, ipcRenderer } = require('electron');

// 알림 창 전용 — 내용 받기와 [열기]·[닫기]만 열어 둔다(본창의 electronAPI 는 주지 않음)
contextBridge.exposeInMainWorld('messagePopup', {
  onData: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('message-popup:data', (_event, data) => cb(data));
  },
  open: () => ipcRenderer.invoke('message-popup:open'),
  close: () => ipcRenderer.invoke('message-popup:close'),
});
