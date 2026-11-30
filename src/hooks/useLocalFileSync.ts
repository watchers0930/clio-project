'use client';

import { csrfFetch } from './csrf-client';
import { useState, useCallback, useEffect, useRef } from 'react';
import {
  saveDirectoryHandle,
  loadDirectoryHandle,
  clearDirectoryHandle,
  checkPermission,
  requestPermission,
  isFileSystemAccessSupported,
  hashBuffer,
  collectFiles,
} from '@/lib/local-file-index-db';
import { useAuthStore } from '@/store/auth-store';

export type SyncStatus = 'idle' | 'connecting' | 'requesting-permission' | 'syncing' | 'ready' | 'error' | 'unsupported';

export interface SyncProgress {
  current: number;
  total: number;
  currentFileName: string;
}

// 인덱싱하지 못한 파일과 서버가 알려준 사유
export interface SyncFailure {
  name: string;
  reason: string;
}

export interface LocalSyncState {
  status: SyncStatus;
  folderName: string | null;
  lastSynced: Date | null;
  indexedCount: number;
  progress: SyncProgress | null;
  errorMessage: string | null;
  failures: SyncFailure[];
}

// 남은 파일도 모두 같은 사유로 거절되는 응답 — 인증 만료(401)·권한/CSRF(403)·한도 초과(429)·게이트웨이 장애(502)·일시 장애(503).
// 500·504 는 특정 파일(처리 오류·큰 파일 시간 초과) 때문일 수 있어 그 파일만 실패로 두고 계속한다(다음 동기화가 재시도)
const ABORT_STATUSES = new Set([401, 403, 429, 502, 503]);
// 같은 내용이면 다시 보내도 같은 결과인 응답 — 형식 오류(400)·용량 초과(413)·텍스트 추출 불가(422)
const DETERMINISTIC_STATUSES = new Set([400, 413, 422]);

interface ElectronAPI {
  isElectron: boolean;
  openFolderDialog: () => Promise<string | null>;
  getFolderPath: () => Promise<string | null>;
  setFolderPath: (p: string) => Promise<boolean>;
  listFiles: (folderPath: string) => Promise<Array<{ name: string; path: string; absolutePath: string }>>;
  readFile: (absolutePath: string) => Promise<{ ok: boolean; data?: string; size?: number; error?: string }>;
  stat: (absolutePath: string) => Promise<{ ok: boolean; lastModified?: number; size?: number }>;
}

function getElectronAPI(): ElectronAPI | null {
  if (typeof window === 'undefined') return null;
  return (window as Window & { electronAPI?: ElectronAPI }).electronAPI ?? null;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
  return buf;
}

const INITIAL_STATE: LocalSyncState = {
  status: 'idle',
  folderName: null,
  lastSynced: null,
  indexedCount: 0,
  progress: null,
  errorMessage: null,
  failures: [],
};

export function useLocalFileSync() {
  const { user } = useAuthStore();
  const userId = user?.id ?? null;

  const [state, setState] = useState<LocalSyncState>(INITIAL_STATE);
  const [handle, setHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [serverHashes, setServerHashes] = useState<Record<string, string>>({});
  // 이번 세션에서 결정적으로 실패한 파일(경로 → 해시·사유). 내용이 바뀌지 않았으면 다시 업로드하지 않는다
  const failedRef = useRef<Record<string, { hash: string; reason: string }>>({});

  const updateState = (partial: Partial<LocalSyncState>) =>
    setState((prev) => ({ ...prev, ...partial }));

  useEffect(() => {
    if (!userId) return;
    const eAPI = getElectronAPI();
    if (eAPI) {
      void restoreElectron(eAPI);
    } else if (!isFileSystemAccessSupported()) {
      updateState({ status: 'unsupported' });
    } else {
      void restoreHandle();
    }
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadIndexedCount = useCallback(async (): Promise<number> => {
    const res = await fetch('/api/local-files/list');
    if (!res.ok) return 0;
    const data = await res.json() as { files: Array<{ file_path: string; file_hash?: string }> };
    const hashes: Record<string, string> = {};
    (data.files ?? []).forEach((f) => { if (f.file_hash) hashes[f.file_path] = f.file_hash; });
    setServerHashes(hashes);
    const count = data.files?.length ?? 0;
    updateState({ indexedCount: count });
    return count;
  }, []);

  /* ── Electron 복원 ── */
  const restoreElectron = async (eAPI: ElectronAPI) => {
    updateState({ status: 'connecting' });
    const savedPath = await eAPI.getFolderPath();
    if (savedPath) {
      const folderName = savedPath.split('/').pop() ?? savedPath;
      await loadIndexedCount();
      updateState({ status: 'ready', folderName });
    } else {
      updateState({ status: 'idle' });
    }
  };

  /* ── 웹 복원 ── */
  const restoreHandle = async () => {
    if (!userId) return;
    updateState({ status: 'connecting' });
    try {
      const saved = await loadDirectoryHandle(userId);
      if (!saved) { updateState({ status: 'idle' }); return; }
      const perm = await checkPermission(saved);
      if (perm === 'granted') {
        setHandle(saved);
        await loadIndexedCount();
        updateState({ status: 'ready', folderName: saved.name });
      } else if (perm === 'prompt') {
        setHandle(saved);
        updateState({ status: 'requesting-permission', folderName: saved.name });
      } else {
        updateState({ status: 'idle' });
      }
    } catch {
      updateState({ status: 'idle' });
    }
  };

  /* ── 연결 ── */
  const connect = useCallback(async () => {
    if (!userId) return;
    const eAPI = getElectronAPI();

    if (eAPI) {
      const folderPath = await eAPI.openFolderDialog();
      if (!folderPath) return;
      const folderName = folderPath.split('/').pop() ?? folderPath;
      await loadIndexedCount();
      updateState({ status: 'ready', folderName, errorMessage: null });
      void sync(); // 연결 후 자동 동기화
    } else {
      try {
        const dir = await window.showDirectoryPicker({ mode: 'read' });
        await saveDirectoryHandle(userId, dir);
        setHandle(dir);
        await loadIndexedCount();
        updateState({ status: 'ready', folderName: dir.name, errorMessage: null });
        void sync(dir); // 연결 후 자동 동기화 (handle 상태 반영 전에 dir 직접 전달)
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          updateState({ status: 'error', errorMessage: '폴더 연결에 실패했습니다.' });
        }
      }
    }
  }, [userId, loadIndexedCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const grantPermission = useCallback(async () => {
    if (!handle) return;
    const perm = await requestPermission(handle);
    if (perm === 'granted') {
      const count = await loadIndexedCount();
      updateState({ status: 'ready' });
      if (!count) void sync(handle); // 인덱싱 파일 없으면 자동 동기화
    } else {
      updateState({ status: 'error', errorMessage: '접근 권한이 거부되었습니다.' });
    }
  }, [handle, loadIndexedCount]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── 동기화 ── */
  const sync = useCallback(async (overrideHandle?: FileSystemDirectoryHandle) => {
    if (!userId) return;
    const eAPI = getElectronAPI();
    updateState({ status: 'syncing', errorMessage: null, progress: null, failures: [] });
    const failures: SyncFailure[] = [];

    try {
      if (eAPI) {
        await syncElectron(eAPI, failures);
      } else {
        const activeHandle = overrideHandle ?? handle;
        if (!activeHandle) { updateState({ status: 'ready', progress: null }); return; }
        await syncWeb(activeHandle, failures);
      }
      await loadIndexedCount();
      updateState({ status: 'ready', lastSynced: new Date(), progress: null, failures });
    } catch (e) {
      updateState({ status: 'error', errorMessage: (e as Error).message, progress: null, failures });
    }
  }, [handle, userId, serverHashes, loadIndexedCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // 파일 하나를 업로드한다(Electron·웹 공용). 개별 파일 오류는 사유를 모아 다음 파일로 넘어가고,
  // 남은 파일도 거절될 응답·네트워크 오류면 지금까지 처리분을 저장하고 서버 사유로 전체를 중단한다
  const uploadOne = async (
    form: FormData,
    file: { name: string; path: string; hash: string },
    newHashes: Record<string, string>,
    failures: SyncFailure[],
  ) => {
    let res: Response;
    try {
      res = await csrfFetch('/api/local-files/process', { method: 'POST', body: form });
    } catch {
      setServerHashes(newHashes);
      throw new Error('네트워크 오류로 동기화가 중단되었습니다. 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    if (res.ok) {
      newHashes[file.path] = file.hash;
      delete failedRef.current[file.path];
      return;
    }
    const body = await res.json().catch(() => null) as { error?: string } | null;
    if (ABORT_STATUSES.has(res.status)) {
      setServerHashes(newHashes);
      throw new Error(body?.error ?? '파일 처리를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
    const reason = body?.error ?? `처리하지 못했습니다 (${res.status})`;
    failures.push({ name: file.name, reason });
    if (DETERMINISTIC_STATUSES.has(res.status)) failedRef.current[file.path] = { hash: file.hash, reason };
  };

  // 내용이 그대로인데 이전에 결정적으로 실패한 파일이면 재업로드 없이 실패로 기록하고 true
  const skipKnownFailure = (file: { name: string; path: string; hash: string }, failures: SyncFailure[]) => {
    const prev = failedRef.current[file.path];
    if (!prev || prev.hash !== file.hash) return false;
    failures.push({ name: file.name, reason: prev.reason });
    return true;
  };

  const syncElectron = async (eAPI: ElectronAPI, failures: SyncFailure[]) => {
    const folderPath = await eAPI.getFolderPath();
    if (!folderPath) throw new Error('폴더 경로가 없습니다.');
    const files = await eAPI.listFiles(folderPath);
    const newHashes: Record<string, string> = { ...serverHashes };
    let processed = 0;

    for (const fileInfo of files) {
      updateState({ progress: { current: processed, total: files.length, currentFileName: fileInfo.name } });

      const statRes = await eAPI.stat(fileInfo.absolutePath);
      const readRes = await eAPI.readFile(fileInfo.absolutePath);
      if (!readRes.ok || !readRes.data) {
        failures.push({ name: fileInfo.name, reason: readRes.error ?? '파일을 읽지 못했습니다.' });
        processed++;
        continue;
      }

      const buffer = base64ToArrayBuffer(readRes.data);
      const hash = await hashBuffer(buffer);
      const target = { name: fileInfo.name, path: fileInfo.path, hash };
      if (serverHashes[fileInfo.path] === hash || skipKnownFailure(target, failures)) { processed++; continue; }

      const ext = fileInfo.name.split('.').pop()?.toLowerCase() ?? '';
      const form = new FormData();
      form.append('file', new File([buffer], fileInfo.name, { type: `application/${ext}` }));
      form.append('filePath', fileInfo.path);
      form.append('fileHash', hash);
      if (statRes.ok && statRes.lastModified) form.append('lastModified', String(statRes.lastModified));

      await uploadOne(form, target, newHashes, failures);
      processed++;
    }
    setServerHashes(newHashes);
  };

  const syncWeb = async (dir: FileSystemDirectoryHandle, failures: SyncFailure[]) => {
    const files = await collectFiles(dir);
    const newHashes: Record<string, string> = { ...serverHashes };
    let processed = 0;

    for (const { handle: fileHandle, path } of files) {
      updateState({ progress: { current: processed, total: files.length, currentFileName: fileHandle.name } });
      let file: File;
      let buffer: ArrayBuffer;
      try {
        file = await fileHandle.getFile();
        buffer = await file.arrayBuffer();
      } catch {
        // 동기화 도중 삭제·이동되었거나 다른 프로그램이 잠근 파일
        failures.push({ name: fileHandle.name, reason: '파일을 읽지 못했습니다.' });
        processed++;
        continue;
      }
      const hash = await hashBuffer(buffer);
      const target = { name: file.name, path, hash };
      if (serverHashes[path] === hash || skipKnownFailure(target, failures)) { processed++; continue; }

      const form = new FormData();
      form.append('file', new File([buffer], file.name, { type: file.type }));
      form.append('filePath', path);
      form.append('fileHash', hash);
      form.append('lastModified', String(file.lastModified));

      await uploadOne(form, target, newHashes, failures);
      processed++;
    }
    setServerHashes(newHashes);
  };

  /* ── 해제 ── */
  const disconnect = useCallback(async () => {
    if (!userId) return;
    const eAPI = getElectronAPI();
    if (eAPI) {
      await eAPI.setFolderPath('');
    } else {
      await clearDirectoryHandle(userId);
    }
    setHandle(null);
    setServerHashes({});
    failedRef.current = {};
    setState({ ...INITIAL_STATE, status: 'idle' });
  }, [userId]);

  return { state, connect, grantPermission, sync, disconnect };
}
