'use client';

import { useRef, useState } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import type { Msg, MyFile } from '@/components/messages/types';
import { apiToMsg, formatMessageTime, localIdFor, newClientKey, type ApiMessage } from '@/lib/messages/message-list';
import { addLocal, applySaved, patchLocal, type Timeline } from '@/lib/messages/channel-timeline';

interface MessageFilesDeps {
  activeChannel: string | null;
  currentUser: { id?: string; name?: string | null } | null;
  fetchMessages: (channelId: string) => Promise<boolean>;
  /** 대화방 목록 상태 변경(use-channel-messages 의 update) */
  update: (channelId: string, fn: (t: Timeline | undefined) => Timeline | undefined) => void;
  toast: { error: (message: string) => void };
}

/** 메시지 화면의 파일 공유(내 파일 → 채널)·첨부 업로드·다운로드 상태와 동작 */
export function useMessageFiles({ activeChannel, currentUser, fetchMessages, update, toast }: MessageFilesDeps) {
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

    // Optimistic UI: 업로드 중 임시 메시지 — 전송 키로 저장된 메시지와 짝지어 바뀐다(실시간 재조회가 먼저 와도 하나만 보임)
    const channelId = activeChannel;
    const now = new Date().toISOString();
    const clientKey = newClientKey();
    const tempId = localIdFor(clientKey);
    const tempMsg: Msg = {
      id: tempId, clientKey, sender: currentUser?.name ?? '나', avatar: (currentUser?.name ?? '나').charAt(0),
      content: `📎 ${file.name}`, createdAt: now, time: formatMessageTime(now), isOwn: true, status: 'sending',
      attachment: { name: file.name, size: '업로드 중...' },
    };
    update(channelId, (t) => addLocal(t, tempMsg));
    const dropTemp = () => update(channelId, (t) => patchLocal(t, tempId, null));

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('channelId', channelId);
      formData.append('clientKey', clientKey);

      const res = await csrfFetch('/api/messages/upload-attachment', { method: 'POST', body: formData });
      if (res.ok) {
        // 업로드 성공 → 응답의 저장된 메시지(시각·공유 파일 포함)로 바로 바꾼다 — 뒤이은 목록 조회가 실패해도 열 수 있게
        const json = await res.json().catch(() => null) as { data?: { message?: ApiMessage } } | null;
        const saved = json?.data?.message;
        if (saved) update(channelId, (t) => applySaved(t, apiToMsg({ ...saved, userName: currentUser?.name ?? '나' }, currentUser?.id)));
        else dropTemp(); // 옛 서버 응답 — 목록 조회가 가져온다
        await fetchMessages(channelId);
      } else {
        const text = await res.text().catch(() => '');
        let errMsg = `업로드 실패 (${res.status})`;
        try { const json = JSON.parse(text); errMsg = json.error || errMsg; } catch { errMsg = text.slice(0, 200) || errMsg; }
        dropTemp();
        toast.error(errMsg);
      }
    } catch {
      dropTemp();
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
