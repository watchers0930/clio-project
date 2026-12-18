const { app, BrowserWindow, ipcMain, shell, powerMonitor, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const { registerLocalFileIpc } = require('./local-files');
const { registerMessagePopup } = require('./message-popup');
const { setupAutoUpdate } = require('./auto-update');
const { AUTO_LAUNCH_LABEL, readAutoLaunch, writeAutoLaunch } = require('./auto-launch');

const CLIO_URL = 'https://clioai.vercel.app';
const CLIO_ORIGIN = new URL(CLIO_URL).origin;

/**
 * 클리오 페이지인지 — 앞부분 일치(startsWith)는 'https://clioai.vercel.app.evil.com' 도 통과시켜 출처(origin)로 비교한다.
 * https 페이지만(blob:https://clioai… 도 origin 은 같지만 IPC·근태 신호 발신자로는 인정하지 않는다)
 */
function isClioUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin === CLIO_ORIGIN;
  } catch {
    return false;
  }
}

/** 앱 안에 둘 창 주소 — 클리오 페이지, 웹이 PDF·인쇄용으로 여는 빈 창, 그 창이 이동하는 클리오 blob: PDF */
function isAppWindowUrl(url) {
  if (url === 'about:blank' || url === '' || isClioUrl(url)) return true;
  if (!url.startsWith('blob:')) return false;
  try {
    return new URL(url.slice(5)).origin === CLIO_ORIGIN;
  } catch {
    return false;
  }
}

/** 앱 밖 주소는 http(s) 만 기본 브라우저로(file:·javascript: 등은 열지 않음) */
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}
const HEARTBEAT_INTERVAL_MS = 180_000; // 3분 (설계서 §4.1) — main이 타이머 소유자, renderer가 실제 HTTP 수행

let mainWindow = null;
let heartbeatTimer = null;
let tray = null;
// 윈도우 자동 업데이트 — 로그인 등으로 클리오 페이지를 다시 불러올 때도 확인
let autoUpdate = { checkSoon: () => {} };
// 창 닫기를 누르면 앱을 끝내지 않고 트레이(작업 표시줄 아이콘)로 숨긴다 — 숨긴 동안에도 새 메시지·결재 알림을 받는다.
// 진짜 종료(트레이 '종료'·Cmd+Q·OS 종료)일 때만 창을 닫는다.
let isAppQuitting = false;
// 근태 heartbeat 를 멈추는 상태 세 가지 — 하나라도 참이면 멈춘다(판단은 이곳 한 곳, renderer 는 attendance:paused 로 따른다)
//  - hiddenToTray: 예전엔 창 닫기=앱 종료=마지막 heartbeat=퇴근 시각이었다. 트레이로 숨겨도 그 판정을 그대로 지킨다
//  - screenLocked / suspended: 잠금·절전 중
let hiddenToTray = false;
let screenLocked = false;
let suspended = false;
let heartbeatActive = false;

function isAttendancePaused() {
  return hiddenToTray || screenLocked || suspended;
}

function appWindowOpenHandler({ url }) {
  if (isAppWindowUrl(url)) return { action: 'allow' };
  openOutside(url);
  return { action: 'deny' };
}

/**
 * 본창이 연 자식 창(PDF·인쇄 빈 창)은 preload(electronAPI)를 물려받는다(about:blank 자식은 부모 설정 복사 — Electron 문서).
 * 그 창이 외부 사이트로 이동하거나 또 창을 열면 외부 페이지가 앱 창 안에서 preload 를 쥐게 되므로,
 * 자식 창에서는 앱 주소 밖 이동·창 열기를 막고 기본 브라우저로 연다(검색 결과 파일처럼 빈 창이 남으면 닫는다).
 * 본창은 이동을 막지 않는다 — Gmail 연결 등 Google 로그인이 본창 안에서 이동한다(IPC 는 아래 발신자 검사로 막힘).
 */
// 본창을 만드는 동안 표시 — web-contents-created 는 new BrowserWindow() 안에서 동기로 먼저 발생해 mainWindow 가 아직 null 이다
// (Electron 43.1.0 실측, 12-07 재검토 HIGH). 이 표시로 본창을 가드에서 뺀다(빼지 않으면 Gmail 등 Google 로그인 이동이 막힌다)
let creatingMainWindow = false;

app.on('web-contents-created', (_event, contents) => {
  if (creatingMainWindow || (mainWindow && contents === mainWindow.webContents)) return;
  contents.setWindowOpenHandler(appWindowOpenHandler);
  contents.on('will-navigate', (event, url) => {
    if (isAppWindowUrl(url)) return;
    event.preventDefault();
    openOutside(url);
    const current = contents.getURL();
    if (current === '' || current === 'about:blank') BrowserWindow.fromWebContents(contents)?.close();
  });
});

function createWindow() {
  creatingMainWindow = true;
  try {
    mainWindow = createMainBrowserWindow();
  } finally {
    creatingMainWindow = false;
  }
  setupMainWindow();
}

function createMainBrowserWindow() {
  return new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'CLIO',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // PDF 내장 뷰어 — 웹이 PDF·인쇄용으로 여는 about:blank 창은 이 설정을 그대로 복사한다(덮어쓸 수 없음, Electron window-open 문서)
      plugins: true,
      // 트레이로 숨기거나 최소화해도 타이머를 늦추지 않는다 — 늦추면 실시간 연결 heartbeat 가 밀려 끊기고 알림이 안 온다
      backgroundThrottling: false,
    },
  });
}

function setupMainWindow() {
  mainWindow.loadURL(CLIO_URL);

  // 클리오 창·웹이 PDF/인쇄용으로 여는 빈 창(about:blank — 같은 출처 페이지가 내용을 써 넣고 blob: PDF 로 이동)은 앱 안에서,
  // 그 밖의 http(s) 링크는 기본 브라우저로. 예전엔 about:blank 도 '외부'로 보고 막아 PDF 창이 열리지 않았다(v7.113.1 은 파일 저장으로 대체)
  mainWindow.webContents.setWindowOpenHandler(appWindowOpenHandler);

  // 페이지 로드 완료 시 heartbeat 타이머 (재)시작. 로그인/네비게이션마다 호출되나
  // startHeartbeat가 기존 타이머를 먼저 정리하므로 중복되지 않는다.
  // 로그인/네비게이션마다 다시 로드되므로, 새 페이지에 지금 멈춤 상태를 알려 준다
  mainWindow.webContents.on('did-finish-load', () => {
    heartbeatActive = false;
    syncHeartbeat();
    autoUpdate.checkSoon();
  });

  // 사용자가 창을 쓰고 있으면 잠금·절전은 끝난 것 — unlock/resume 이벤트를 놓쳐도 근태가 영영 멈추지 않게
  mainWindow.on('focus', () => {
    // 잠금은 OS 에 직접 확인한다(잠긴 화면에서 focus 가 와도 풀지 않게)
    if (powerMonitor.getSystemIdleState(1) !== 'locked') screenLocked = false;
    suspended = false;
    syncHeartbeat();
  });

  mainWindow.on('close', (e) => {
    if (isAppQuitting) return;
    e.preventDefault();
    hideToTray();
  });

  mainWindow.on('closed', () => {
    stopHeartbeat();
    heartbeatActive = false;
    mainWindow = null;
  });
}

/* ── 트레이 상주 ── */
function hideToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // 숨기기 직전 마지막 heartbeat 1회 → 서버의 퇴근 시각 = 창을 닫은 시각(예전 '닫기=종료'와 같은 결과)
  if (!isAttendancePaused()) sendHeartbeatTick();
  hiddenToTray = true;
  syncHeartbeat();
  mainWindow.hide();
}

function showMainWindow() {
  hiddenToTray = false;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  syncHeartbeat();
}

function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('CLIO');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'CLIO 열기', click: () => showMainWindow() },
      { type: 'separator' },
      { label: '종료', click: () => app.quit() },
    ]),
  );
  // Windows 는 아이콘 클릭으로 바로 연다(메뉴는 오른쪽 클릭). macOS 는 클릭하면 메뉴가 뜬다
  tray.on('click', () => {
    if (process.platform !== 'darwin') showMainWindow();
  });
}

/* ── heartbeat (설계서 §4.1 · §119~121) ──
 * main이 3분 타이머 소유자다. tick만 renderer로 보내고, 실제 POST는 renderer가
 * 쿠키+CSRF로 수행한다. 세션/서비스키를 main·preload에 저장·복사하지 않는다. */
function sendHeartbeatTick() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wc = mainWindow.webContents;
  // 승인된 웹앱 출처가 로드된 상태에서만 tick 송신 (설계 §120)
  if (!isClioUrl(wc.getURL())) return;
  wc.send('attendance:heartbeat-tick');
}

/**
 * 멈춤 상태에 맞춰 타이머를 켜고 끈다. 멈춤 → 재개로 바뀔 때만 즉시 1회 보낸다.
 * renderer 에도 상태를 보내 재시도·재인증·페이지 재로드로 생기는 전송까지 막는다(타이머만 멈추면 그 경로가 새어 나간다).
 */
function syncHeartbeat() {
  const paused = isAttendancePaused();
  if (mainWindow && !mainWindow.isDestroyed() && isClioUrl(mainWindow.webContents.getURL())) {
    mainWindow.webContents.send('attendance:paused', paused);
  }
  if (paused) {
    stopHeartbeat();
    heartbeatActive = false;
  } else if (!heartbeatActive) {
    heartbeatActive = true;
    startHeartbeat();
    sendHeartbeatTick();
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(sendHeartbeatTick, HEARTBEAT_INTERVAL_MS);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

/* IPC sender가 승인된 클리오 출처인지 검증 (설계 §120) */
function isClioSender(event) {
  try {
    return isClioUrl(event.senderFrame?.url ?? '');
  } catch {
    return false;
  }
}

// 단일 인스턴스 락 — 타이머 중복(출퇴근 이중 송신) 방지 (설계 §121)
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // 두 번째 실행 시도 시 기존 창을 활성화
  app.on('second-instance', () => showMainWindow());

  // Windows 알림이 이 앱 이름으로 뜨게(설치 바로가기의 앱 ID = build.appId 와 같아야 함)
  if (process.platform === 'win32') app.setAppUserModelId(AUTO_LAUNCH_LABEL);

  app.whenReady().then(() => {
    createWindow();
    createTray();
    autoUpdate = setupAutoUpdate({ getMainWindow: () => mainWindow });

    // 절전/화면잠금 중엔 tick 중단, 복귀 시 재개 + 즉시 1회 (설계 §4.1 절전/계정전환 처리)
    // 잠긴 채 절전했다가 깨어나도 잠금 해제 전에는 재개하지 않는다(상태를 따로 기억)
    powerMonitor.on('suspend', () => { suspended = true; syncHeartbeat(); });
    powerMonitor.on('resume', () => { suspended = false; syncHeartbeat(); });
    powerMonitor.on('lock-screen', () => { screenLocked = true; syncHeartbeat(); });
    powerMonitor.on('unlock-screen', () => { screenLocked = false; syncHeartbeat(); });

    // macOS Dock 아이콘 클릭 — 숨긴 창을 다시 띄운다
    app.on('activate', () => showMainWindow());
  });

  app.on('window-all-closed', () => {
    stopHeartbeat();
    if (process.platform !== 'darwin') app.quit();
  });

  // 정상 종료 시 renderer가 마지막 heartbeat(퇴근시각 확정)를 보낼 짧은 시간을 준다.
  // 강제종료·방전 등으로 신호가 없어도 서버는 마지막 수신 heartbeat를 퇴근으로 쓰므로 안전망이 있다.
  let isQuittingAttendance = false;
  app.on('before-quit', (e) => {
    isAppQuitting = true; // 이후 창 닫기는 트레이로 숨기지 않고 실제로 닫는다
    if (isQuittingAttendance) return;
    const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
    // 트레이에 숨긴 채(또는 잠금·절전 중) 종료하면 마지막 heartbeat 를 보내지 않는다 — 퇴근 시각은 창을 닫은 시각 그대로
    if (!wc || !isClioUrl(wc.getURL()) || isAttendancePaused()) return;
    e.preventDefault();
    isQuittingAttendance = true;
    wc.send('attendance:app-quitting');
    setTimeout(() => app.quit(), 800);
  });

  /* ── IPC 핸들러 ── */

  // 페이지가 처음 뜰 때 지금 멈춤 상태를 묻는다(did-finish-load 신호보다 먼저 첫 전송을 하려는 경우 대비)
  ipcMain.handle('attendance:getPaused', (event) => {
    if (!isClioSender(event)) return false;
    return isAttendancePaused();
  });

  // 설치된 데스크탑 앱 버전 — 화면 사이드바에 '앱 v…' 로 보인다(sender 출처 검증 후에만)
  ipcMain.handle('app:getVersion', (event) => (isClioSender(event) ? app.getVersion() : null));

  // 시스템 알림을 눌렀을 때 트레이에 숨긴 창을 다시 띄운다(sender 출처 검증 후에만)
  ipcMain.handle('window:show', (event) => {
    if (!isClioSender(event)) return false;
    showMainWindow();
    return true;
  });

  // 자동실행 상태 조회/변경 (sender 출처 검증 후에만)
  ipcMain.handle('attendance:getAutoLaunch', (event) => {
    if (!isClioSender(event)) return { openAtLogin: false, supported: false };
    return readAutoLaunch();
  });

  ipcMain.handle('attendance:setAutoLaunch', (event, enabled) => {
    if (!isClioSender(event)) return { openAtLogin: false, supported: false };
    return writeAutoLaunch(enabled);
  });

  // 로컬 폴더·파일 IPC(연결 폴더 안 지원 문서만) — local-files.js
  registerLocalFileIpc({ isClioSender, getMainWindow: () => mainWindow });

  // 새 메시지 알림 창 IPC — message-popup.js
  registerMessagePopup({ isClioSender, isClioUrl, getMainWindow: () => mainWindow, showMainWindow });
}
