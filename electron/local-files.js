// 로컬 폴더 연결·파일 IPC — 연결한 폴더 안의 지원 문서만 열고 읽는다(main.js 에서 분리, 12-07 보안 재검토)
const { ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// 지원 문서 확장자 — 목록·열기·읽기·정보 모두 이 목록만(실행 파일 .app·.exe·.command 등은 열지 않는다)
const SUPPORTED = new Set(['pdf', 'docx', 'hwp', 'hwpx', 'xlsx', 'pptx', 'txt', 'md', 'csv']);

// 연결된 로컬 폴더 절대 경로 — 폴더 선택 창(dialog:openFolder)에서 고른 값으로만 정한다(웹이 임의 경로를 넣지 못하게)
let localFolderPath = null;

const extOf = (p) => (typeof p === 'string' ? p.split('.').pop()?.toLowerCase() ?? '' : '');

function realOrNull(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * 연결한 로컬 폴더 안의 경로인지 — 실제 경로(realpath)로 비교해 폴더 안 심볼릭 링크로 바깥 파일을 가리키는 것도 막는다.
 * allowSelf: 폴더 자체도 허용(목록 조회)
 */
function insideLinkedFolder(target, allowSelf = false) {
  if (!localFolderPath || typeof target !== 'string' || !path.isAbsolute(target)) return false;
  const base = realOrNull(localFolderPath);
  const real = realOrNull(target);
  if (!base || !real) return false;
  const rel = path.relative(base, real);
  if (rel === '') return allowSelf;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** 연결 폴더 안의 지원 문서 파일인지 */
const isLinkedDocument = (p) => SUPPORTED.has(extOf(p)) && insideLinkedFolder(p);

// 디렉토리 재귀 탐색 — 숨김 항목·심볼릭 링크는 건너뛴다
function walkDir(dir, base = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(abs, rel));
    } else if (SUPPORTED.has(extOf(entry.name))) {
      results.push({ name: entry.name, path: rel, absolutePath: abs });
    }
  }
  return results;
}

/** isClioSender: 클리오 https 페이지가 보낸 IPC 인지(main.js), getMainWindow: 폴더 선택 창의 부모 */
function registerLocalFileIpc({ isClioSender, getMainWindow }) {
  // 파일을 네이티브 앱으로 열기
  ipcMain.handle('file:open', async (event, absolutePath) => {
    if (!isClioSender(event) || !isLinkedDocument(absolutePath)) return { ok: false, error: '허용되지 않은 경로' };
    const err = await shell.openPath(absolutePath);
    return { ok: !err, error: err || null };
  });

  // 파인더/탐색기에서 파일 위치 열기
  ipcMain.handle('file:showInFolder', (event, absolutePath) => {
    if (!isClioSender(event) || !isLinkedDocument(absolutePath)) return { ok: false };
    shell.showItemInFolder(absolutePath);
    return { ok: true };
  });

  // 로컬 폴더 선택 다이얼로그 (절대 경로 반환) — 연결 폴더는 여기서만 정해진다
  ipcMain.handle('dialog:openFolder', async (event) => {
    if (!isClioSender(event)) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(getMainWindow(), {
      properties: ['openDirectory'],
      title: '로컬 폴더 선택',
    });
    if (canceled || !filePaths.length) return null;
    localFolderPath = filePaths[0];
    return localFolderPath;
  });

  // 저장된 폴더 경로 반환
  ipcMain.handle('folder:getPath', (event) => (isClioSender(event) ? localFolderPath : null));

  // 연결 해제만 받는다(빈 값). 경로 지정은 폴더 선택 창으로만 — 웹이 '/'·홈 폴더를 넣어 읽기 범위를 넓히지 못하게
  ipcMain.handle('folder:setPath', (event, p) => {
    if (!isClioSender(event) || p) return false;
    localFolderPath = null;
    return true;
  });

  ipcMain.handle('fs:listFiles', (event, folderPath) => {
    if (!isClioSender(event) || !insideLinkedFolder(folderPath, true)) return [];
    try {
      return walkDir(folderPath);
    } catch {
      return [];
    }
  });

  // 파일 읽기 (Buffer → base64로 전달)
  ipcMain.handle('fs:readFile', async (event, absolutePath) => {
    if (!isClioSender(event) || !isLinkedDocument(absolutePath)) return { ok: false, error: '허용되지 않은 경로' };
    try {
      const buf = fs.readFileSync(absolutePath);
      return { ok: true, data: buf.toString('base64'), size: buf.length };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // 파일 수정일 조회
  ipcMain.handle('fs:stat', (event, absolutePath) => {
    if (!isClioSender(event) || !isLinkedDocument(absolutePath)) return { ok: false };
    try {
      const stat = fs.statSync(absolutePath);
      return { ok: true, lastModified: stat.mtimeMs, size: stat.size };
    } catch {
      return { ok: false };
    }
  });
}

module.exports = { registerLocalFileIpc, insideLinkedFolder, walkDir, SUPPORTED, _setLocalFolderPathForTest: (p) => { localFolderPath = p; } };
