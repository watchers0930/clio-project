'use client';

import { csrfFetch } from '@/hooks/csrf-client';
import { useEffect, useState } from 'react';
import { useShareLinks } from '@/hooks/use-share-links';
import { useInternalShare } from '@/hooks/use-internal-share';
import { useToast } from '@/components/ui/toast';
import { ShareLinkList } from '@/components/documents/share-link-list';
import {
  ExternalShareSection,
  InternalShareSection,
  ReviewRequestSection,
  type MessageChannel,
} from './share-link-modal-sections';

interface ShareLinkModalProps {
  resourceId: string;
  resourceTitle: string;
  resourceType?: 'document' | 'file';
  onClose: () => void;
}

export function ShareLinkModal({
  resourceId,
  resourceTitle,
  resourceType = 'document',
  onClose,
}: ShareLinkModalProps) {
  const isFileShare = resourceType === 'file';
  const supportsInternalShare = resourceType === 'file' || resourceType === 'document';
  const [shareMode, setShareMode] = useState<'external' | 'internal' | 'review'>('external');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loadingInternalData, setLoadingInternalData] = useState(false);
  const [channels, setChannels] = useState<MessageChannel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [reviewMessage, setReviewMessage] = useState('');
  const [sendingReviewRequest, setSendingReviewRequest] = useState(false);
  // 이 문서로 만든 외부 공유 링크 목록·해제(유출된 링크를 끊을 수 있게)
  const shareLinks = useShareLinks({ resourceType, resourceId });
  const toast = useToast();
  const internal = useInternalShare(resourceType, resourceId);

  useEffect(() => {
    setShareMode('external');
    setResult(null);
    setPassword('');
    setCopied(false);
    setSelectedChannelId('');
    setReviewMessage(
      resourceType === 'file'
        ? `"${resourceTitle}" 파일 검토를 부탁드립니다. 확인 후 의견을 남겨주세요.`
        : `"${resourceTitle}" 문서 검토를 부탁드립니다. 댓글 패널에 의견을 남겨주세요.`
    );
  }, [resourceId, resourceTitle, resourceType]);

  // 검토 요청 채널 — 내부 공유 조회(권한 없으면 403)와 따로 불러와 서로의 실패가 번지지 않게
  useEffect(() => {
    let cancelled = false;
    setLoadingInternalData(true);
    void (async () => {
      try {
        const channelsData = await (await fetch('/api/messages/channels')).json();
        if (!cancelled) setChannels(channelsData.success ? channelsData.data ?? [] : []);
      } catch {
        if (!cancelled) setChannels([]);
      } finally {
        if (!cancelled) setLoadingInternalData(false);
      }
    })();
    return () => { cancelled = true; };
  }, [resourceId]);

  const createLink = async () => {
    if (creating) return;

    setCreating(true);
    try {
      const res = await csrfFetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceType,
          resourceId,
          title: resourceTitle,
          expiresInDays: expiresInDays ? parseInt(expiresInDays, 10) : undefined,
          password: password || undefined,
        }),
      });
      const data = await res.json();

      if (data.success) {
        setResult(`${window.location.origin}${data.url}`);
        void shareLinks.reload(); // 새 링크를 목록에 바로 반영
      } else {
        toast.error(data.error ?? '링크를 만들지 못했습니다.');
      }
    } catch {
      toast.error('링크 생성 중 오류가 발생했습니다.');
    } finally {
      setCreating(false);
    }
  };

  const copyLink = async () => {
    if (!result) return;

    await navigator.clipboard.writeText(result);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const sendReviewRequest = async () => {
    if (sendingReviewRequest) return;
    if (!selectedChannelId) {
      toast.error('검토 요청을 보낼 채널을 선택하세요.');
      return;
    }

    setSendingReviewRequest(true);
    try {
      const res = isFileShare
        ? await csrfFetch('/api/messages/share-file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channelId: selectedChannelId,
              fileId: resourceId,
              expiresInDays: expiresInDays ? parseInt(expiresInDays, 10) : 7,
              message: reviewMessage,
            }),
          })
        : await csrfFetch('/api/messages/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channelId: selectedChannelId,
              content: reviewMessage,
              documentId: resourceId,
            }),
          });
      const data = await res.json();

      if (!data.success) {
        toast.error(data.error ?? '검토 요청을 보내지 못했습니다.');
        return;
      }

      toast.success('검토 요청을 전송했습니다.');
      onClose();
    } catch {
      toast.error('검토 요청 전송 중 오류가 발생했습니다.');
    } finally {
      setSendingReviewRequest(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-4 sm:px-6 sm:py-5">
          <div>
            <h2 className="text-[15px] font-semibold text-foreground">
              {shareMode === 'internal' ? '내부 공유 관리' : shareMode === 'review' ? '검토 요청 보내기' : '외부 공유 링크 생성'}
            </h2>
            <p className="mt-0.5 max-w-xs truncate text-xs text-foreground-secondary">{resourceTitle}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-foreground-secondary hover:bg-surface-secondary">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-4 pt-4 sm:px-6">
          <div className="grid grid-cols-1 gap-1.5 rounded-2xl bg-surface-secondary p-1.5 sm:flex sm:items-center">
            <button
              onClick={() => setShareMode('external')}
              className={`flex-1 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                shareMode === 'external' ? 'bg-white text-foreground shadow-sm' : 'text-foreground-secondary'
              }`}
            >
              외부 링크
            </button>
            {supportsInternalShare ? (
              <button
                onClick={() => setShareMode('internal')}
                className={`flex-1 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  shareMode === 'internal' ? 'bg-white text-foreground shadow-sm' : 'text-foreground-secondary'
                }`}
              >
                사용자/부서
              </button>
            ) : null}
            <button
              onClick={() => setShareMode('review')}
              className={`flex-1 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                shareMode === 'review' ? 'bg-white text-foreground shadow-sm' : 'text-foreground-secondary'
              }`}
            >
              검토 요청
            </button>
          </div>
        </div>

        {shareMode === 'internal' && supportsInternalShare ? (
          <InternalShareSection
            targetType={internal.targetType}
            selectedUserId={internal.selectedUserId}
            selectedDepartmentId={internal.selectedDepartmentId}
            users={internal.users}
            departments={internal.departments}
            internalShares={internal.internalShares}
            loadingInternalData={internal.loading}
            denied={internal.denied}
            submittingInternalShare={internal.submitting}
            removingShareId={internal.removingShareId}
            onTargetTypeChange={internal.setTargetType}
            onSelectedUserChange={internal.setSelectedUserId}
            onSelectedDepartmentChange={internal.setSelectedDepartmentId}
            onGrantInternalShare={internal.grant}
            onRemoveInternalShare={internal.remove}
          />
        ) : shareMode === 'review' ? (
          <ReviewRequestSection
            isFileShare={isFileShare}
            loadingInternalData={loadingInternalData}
            channels={channels}
            selectedChannelId={selectedChannelId}
            reviewMessage={reviewMessage}
            expiresInDays={expiresInDays}
            sendingReviewRequest={sendingReviewRequest}
            onSelectedChannelChange={setSelectedChannelId}
            onReviewMessageChange={setReviewMessage}
            onExpiresChange={setExpiresInDays}
            onSendReviewRequest={sendReviewRequest}
          />
        ) : (
          <>
          <ExternalShareSection
            result={result}
            copied={copied}
            creating={creating}
            canCreate={shareLinks.canCreate}
            canCreateCheckFailed={shareLinks.status === 'error' || (shareLinks.status === 'ready' && shareLinks.canCreate === null)}
            onRetryCheck={() => { void shareLinks.reload(); }}
            expiresInDays={expiresInDays}
            password={password}
            onChangeExpires={setExpiresInDays}
            onChangePassword={setPassword}
            onCreateLink={createLink}
            onCopyLink={copyLink}
            onResetResult={() => {
              setResult(null);
              setPassword('');
            }}
          />
          <ShareLinkList
            links={shareLinks.links}
            status={shareLinks.status}
            revokingTokens={shareLinks.revokingTokens}
            onRevoke={shareLinks.revoke}
            onRetry={() => { void shareLinks.reload(); }}
          />
          </>
        )}
      </div>
    </div>
  );
}
