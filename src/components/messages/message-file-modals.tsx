'use client';

import { FileText, X } from 'lucide-react';
import type { MyFile } from './types';

export function FileShareModal({
  open,
  filesLoading,
  myFiles,
  selectedFileId,
  expiresInDays,
  sharing,
  onClose,
  onSelectFile,
  onChangeExpires,
  onShare,
}: {
  open: boolean;
  filesLoading: boolean;
  myFiles: MyFile[];
  selectedFileId: string | null;
  expiresInDays: number;
  sharing: boolean;
  onClose: () => void;
  onSelectFile: (id: string) => void;
  onChangeExpires: (days: number) => void;
  onShare: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="px-8 py-7 border-b border-border flex items-center justify-between">
          <h3 className="text-base font-semibold text-foreground">파일 공유</h3>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-surface-secondary text-foreground-secondary"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-8 py-6">
          <p className="text-xs text-foreground-secondary mb-5">내 파일함에서 공유할 파일을 선택하세요. 파일은 이동되지 않고 읽기 권한만 부여됩니다.</p>
          {filesLoading ? (
            <div className="py-8 text-center text-sm text-foreground-secondary">파일 목록 불러오는 중...</div>
          ) : myFiles.length === 0 ? (
            <div className="py-8 text-center text-sm text-foreground-secondary">업로드한 파일이 없습니다.</div>
          ) : (
            <div className="space-y-3">
              {myFiles.map((file) => (
                <button key={file.id} onClick={() => onSelectFile(file.id)} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-all ${selectedFileId === file.id ? 'bg-primary/10 border border-primary ring-1 ring-primary/30' : 'hover:bg-surface-secondary border border-transparent'}`}>
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${selectedFileId === file.id ? 'bg-primary' : 'bg-surface-secondary'}`}>
                    <FileText size={16} className={selectedFileId === file.id ? 'text-white' : 'text-foreground-secondary'} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground truncate">{file.name}</p>
                    <p className="text-xs text-foreground-secondary">{file.type} · {file.size}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="px-8 py-6 border-t border-border">
          <div className="flex items-center gap-3 mb-5">
            <label className="text-xs text-foreground-secondary">공유 기간</label>
            <select value={expiresInDays} onChange={(e) => onChangeExpires(Number(e.target.value))} className="ml-auto px-3.5 py-2 rounded-lg border border-border text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary">
              <option value={1}>1일</option>
              <option value={3}>3일</option>
              <option value={7}>7일</option>
              <option value={14}>14일</option>
              <option value={30}>30일</option>
              <option value={90}>90일</option>
            </select>
          </div>
          <button onClick={onShare} disabled={!selectedFileId || sharing} className="w-full py-3 rounded-xl bg-foreground text-white text-sm font-medium hover:bg-primary transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
            {sharing ? '공유 중...' : '파일 공유하기'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function FileViewModal({
  viewingFile,
  fileViewLoading,
  onClose,
  onOpenInFiles,
}: {
  viewingFile: { id: string; name: string; content?: string } | null;
  fileViewLoading: boolean;
  onClose: () => void;
  onOpenInFiles: (id: string) => void;
}) {
  if (!viewingFile) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
        <div className="px-8 py-7 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <FileText size={18} className="text-primary shrink-0" />
            <h3 className="text-base font-semibold text-foreground truncate">{viewingFile.name}</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-surface-secondary text-foreground-secondary"><X size={18} /></button>
        </div>
        <div className="px-8 py-7">
          {fileViewLoading ? (
            <p className="text-sm text-foreground-secondary text-center py-6">파일 정보를 불러오는 중...</p>
          ) : (
            <pre className="text-sm text-foreground whitespace-pre-wrap bg-surface-secondary rounded-xl px-4 py-4 leading-relaxed">{viewingFile.content}</pre>
          )}
        </div>
        <div className="px-8 py-6 border-t border-border">
          <button onClick={() => onOpenInFiles(viewingFile.id)} className="w-full py-3 rounded-xl bg-surface-secondary text-foreground text-sm font-medium hover:bg-border transition-colors">
            파일함에서 열기
          </button>
        </div>
      </div>
    </div>
  );
}
