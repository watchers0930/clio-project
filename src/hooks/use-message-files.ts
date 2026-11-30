'use client';

import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import type { Msg, MyFile } from '@/components/messages/types';

interface MessageFilesDeps {
  activeChannel: string | null;
  currentUser: { name?: string | null } | null;
  fetchMessages: (channelId: string) => Promise<void>;
  setMessagesMap: Dispatch<SetStateAction<Record<string, Msg[]>>>;
  toast: { error: (message: string) => void };
}

/** 메시지 화면의 파일 공유(내 파일 → 채널)·첨부 업로드·다운로드 상태와 동작 */
export function useMessageFiles({ activeChannel, currentUser, fetchMessages, setMessagesMap, toast }: MessageFilesDeps) {
  // 파일 공유 모달
  const [showFileModal, setShowFileModal] = useState(false);
  const [myFiles, setMyFiles] = useState<MyFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [sharing, setSharing] = useState(false);

  // 첨부파일 업로드 상태
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // 내 파일 목록 로드
  const loadMyFiles = async () => {
    setFilesLoading(true);
    try {
      const res = await fetch('/api/files?limit=50');
      if (res.ok) {
        const json = await res.json();
        setMyFiles((json.files ?? []).map((f: { id: string; name: string; type: string; size: string }) => ({
          id: f.id, name: f.name, type: f.type, size: f.size,
        })));
      }
    } catch (e) { console.warn("[ui]", e); } finally { setFilesLoading(false); }
  };

  // 파일 공유 모달 열기
  const openFileModal = () => {
    setSelectedFileId(null);
    setExpiresInDays(7);
    setShowFileModal(true);
    loadMyFiles();
  };

  // 파일 공유 전송
  const shareFile = async () => {
    if (!selectedFileId || !activeChannel || sharing) return;
    setSharing(true);
    try {
      const res = await csrfFetch('/api/messages/share-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: activeChannel, fileId: selectedFileId, expiresInDays }),
      });
      if (res.ok) {
        setShowFileModal(false);
        await fetchMessages(activeChannel);
      } else {
        toast.error('파일 공유에 실패했습니다.');
      }
    } catch {
      toast.error('파일 공유 중 오류가 발생했습니다.');
    } finally { setSharing(false); }
  };

  // 첨부파일 다운로드
  const downloadFile = async (fileId: string) => {
    try {
      const res = await fetch(`/api/files/${fileId}/download`);
      if (res.ok) {
        const json = await res.json();
        if (json.url) window.open(json.url, '_blank');
      } else {
        const json = await res.json().catch(() => ({ error: '다운로드 실패' }));
        toast.error(json.error ?? '다운로드에 실패했습니다.');
      }
    } catch { toast.error('다운로드 중 오류가 발생했습니다.'); }
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChannel) return;
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (file.size > 50 * 1024 * 1024) {
      toast.error('파일 크기는 50MB 이하여야 합니다.');
      return;
    }

    setUploading(true);

    // Optimistic UI: 업로드 중 임시 메시지
    const timeStr = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    const tempId = `upload_${Date.now()}`;
    const tempMsg: Msg = {
      id: tempId, sender: currentUser?.name ?? '나', avatar: (currentUser?.name ?? '나').charAt(0),
      content: `📎 ${file.name}`, time: timeStr, isOwn: true,
      attachment: { name: file.name, size: '업로드 중...' },
    };
    setMessagesMap(prev => ({ ...prev, [activeChannel]: [...(prev[activeChannel] ?? []), tempMsg] }));

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('channelId', activeChannel);

      const res = await csrfFetch('/api/messages/upload-attachment', { method: 'POST', body: formData });
      if (res.ok) {
        // 업로드 성공 → 서버 메시지로 교체
        await fetchMessages(activeChannel);
      } else {
        const text = await res.text().catch(() => '');
        let errMsg = `업로드 실패 (${res.status})`;
        try { const json = JSON.parse(text); errMsg = json.error || errMsg; } catch { errMsg = text.slice(0, 200) || errMsg; }
        // 실패 시 임시 메시지 제거
        setMessagesMap(prev => ({
          ...prev,
          [activeChannel]: (prev[activeChannel] ?? []).filter(m => m.id !== tempId),
        }));
        toast.error(errMsg);
      }
    } catch {
      setMessagesMap(prev => ({
        ...prev,
        [activeChannel]: (prev[activeChannel] ?? []).filter(m => m.id !== tempId),
      }));
      toast.error('파일 업로드 중 오류가 발생했습니다.');
    } finally {
      setUploading(false);
    }
  };

  return {
    showFileModal, setShowFileModal, myFiles, filesLoading, selectedFileId, setSelectedFileId,
    expiresInDays, setExpiresInDays, sharing, uploading, fileInputRef,
    openFileModal, shareFile, downloadFile, handleAttachFile,
  };
}
