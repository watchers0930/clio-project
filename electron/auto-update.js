const { app, dialog } = require('electron');

/**
 * 윈도우 자동 업데이트(electron-updater, GitHub 최신 릴리스의 latest.yml).
 * - 앱을 켤 때·클리오 페이지를 다시 불러올 때(로그인 등, 30분에 한 번까지)·6시간마다 확인 → 새 버전이 있으면 뒤에서 받는다
 * - 다 받으면 '지금 다시 시작 / 나중에' — 지금은 설치 진행 창을 보이며 설치 후 다시 실행, 나중에는 앱을 종료할 때 조용히 설치(autoInstallOnAppQuit)
 *   (조용히 설치하면 1~2분 동안 아무 화면이 없어 고장으로 오해 — 대장 LG그램 실측 약 2분)
 * - 맥은 애플 서명이 없어 자동 업데이트가 동작하지 않으므로 쓰지 않는다(웹의 '새 버전 받기' 안내로 대신)
 * - 사전 공개(prerelease)는 받지 않는다 — 대장이 실기기 확인 뒤 최신으로 공개한 버전만 퍼진다
 */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const RECHECK_MIN_MS = 30 * 60 * 1000;

function setupAutoUpdate({ getMainWindow }) {
  if (process.platform !== 'win32' || !app.isPackaged) return { checkSoon: () => {} };

  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    console.warn('[update] electron-updater 없음', e && e.message);
    return { checkSoon: () => {} };
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  let lastCheck = 0;
  let prompted = false;
  const check = () => {
    lastCheck = Date.now();
    autoUpdater.checkForUpdates().catch((e) => console.warn('[update] 확인 실패', e && e.message));
  };

  autoUpdater.on('error', (e) => console.warn('[update]', e && e.message));
  autoUpdater.on('update-downloaded', async (info) => {
    if (prompted) return; // 같은 버전을 두 번 묻지 않는다(나중에를 고르면 종료할 때 설치)
    prompted = true;
    const win = getMainWindow();
    const options = {
      type: 'info',
      buttons: ['지금 다시 시작', '나중에'],
      defaultId: 0,
      cancelId: 1,
      title: 'CLIO 업데이트',
      message: `새 버전(v${info.version})이 준비됐어요.`,
      detail: '[지금 다시 시작]을 누르면 설치 창이 1~2분 보였다가 클리오가 다시 켜져요. [나중에]를 누르면 클리오를 종료할 때 설치돼요.',
    };
    const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    // 설치 진행 창을 보이며 설치하고 다시 실행(isSilent=false 면 autoRunAppAfterInstall 기본 true 로 --force-run).
    // 진행 창이 다른 창 뒤에 숨지 않게 설치 프로그램이 창을 최상위로 올린다(installer/installer.nsh).
    // 종료 처리(before-quit)가 트레이 숨김 대신 실제 종료로 바꾼다
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });

  check();
  setInterval(check, CHECK_EVERY_MS);

  return {
    /** 클리오 페이지를 다시 불러올 때(로그인 등) — 너무 잦지 않게 */
    checkSoon: () => { if (Date.now() - lastCheck >= RECHECK_MIN_MS) check(); },
  };
}

module.exports = { setupAutoUpdate };
