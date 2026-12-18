'use client';

import Link from 'next/link';
import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import { AlertCircle, ChevronRight, FileText, Paperclip, RotateCw, X } from 'lucide-react';
import { Spinner } from '@/components/ui';
import { messageDayKey, messageDayLabel } from '@/lib/messages/message-list';
import type { Msg } from './types';

// 맨 위에서 이만큼 안쪽까지 올라오면 이전 메시지를 미리 불러온다
const LOAD_OLDER_THRESHOLD_PX = 80;
// 맨 아래에서 이 안쪽이면 '맨 아래에서 보고 있음' — 새 메시지가 오면 따라 내려간다
const STICK_BOTTOM_PX = 120;

function DayDivider({ iso }: { iso: string }) {
  return (
    <div className="flex items-center gap-3 py-2" role="separator">
      <span className="h-px flex-1 bg-border" />
      <span className="text-[11px] font-medium text-foreground-secondary">{messageDayLabel(iso)}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function MessageBody({ message, onDownloadSharedFile }: { message: Msg; onDownloadSharedFile: (fileId: string) => void }) {
  if (message.sharedFile) {
    return (
      <>
        <p className="whitespace-pre-wrap break-words">{message.content.replace(/📎\s*/, '')}</p>
        <button onClick={() => onDownloadSharedFile(message.sharedFile!.id)} className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 transition-colors ${message.isOwn ? 'bg-white/10 hover:bg-white/20' : 'bg-white border border-border hover:border-primary hover:bg-blue-50/50'}`}>
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${message.isOwn ? 'bg-white/20' : 'bg-primary/10'}`}>
            <FileText size={18} className={message.isOwn ? 'text-white' : 'text-primary'} />
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="text-xs font-semibold truncate">{message.sharedFile.name}</p>
            <div className="flex items-center gap-1.5">
              <Paperclip size={10} className={message.isOwn ? 'text-white/60' : 'text-foreground-secondary'} />
              <span className={`text-[10px] ${message.isOwn ? 'text-white/60' : 'text-foreground-secondary'}`}>다운로드 · {message.attachment?.size ?? ''}</span>
            </div>
          </div>
          <ChevronRight size={14} className={`shrink-0 ${message.isOwn ? 'text-white/40' : 'text-foreground-quaternary'}`} />
        </button>
      </>
    );
  }
  if (message.document) {
    return (
      <>
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
        <Link
          href={`/documents/${message.document.id}`}
          className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 transition-colors ${message.isOwn ? 'bg-white/10 hover:bg-white/20' : 'bg-white border border-border hover:border-purple-600 hover:bg-purple-50'}`}
        >
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${message.isOwn ? 'bg-white/20' : 'bg-purple-600/10'}`}>
            <FileText size={18} className={message.isOwn ? 'text-white' : 'text-purple-600'} />
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="text-xs font-semibold truncate">{message.document.title}</p>
            <div className="flex items-center gap-1.5">
              <span className={`text-[10px] ${message.isOwn ? 'text-white/60' : 'text-foreground-secondary'}`}>
                문서 열기 · {message.document.status}
              </span>
            </div>
          </div>
          <ChevronRight size={14} className={`shrink-0 ${message.isOwn ? 'text-white/40' : 'text-foreground-quaternary'}`} />
        </Link>
      </>
    );
  }
  return (
    <>
      {/* 여러 줄 메시지의 줄바꿈을 그대로 보인다(글자로만 그림 — HTML 해석 안 함) */}
      <p className="whitespace-pre-wrap break-words">{message.content}</p>
      {message.attachment && (
        <div className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg ${message.isOwn ? 'bg-foreground-secondary/30' : 'bg-white border border-border'}`}>
          <Paperclip size={14} className="shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-medium truncate">{message.attachment.name}</p>
            <p className={`text-xs ${message.isOwn ? 'text-white/70' : 'text-foreground-secondary'}`}>{message.attachment.size}</p>
          </div>
        </div>
      )}
    </>
  );
}

function FailedActions({ onRetry, onDiscard }: { onRetry: () => void; onDiscard: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2 text-xs">
      <span className="flex items-center gap-1 text-danger"><AlertCircle size={12} />전송 실패</span>
      <button onClick={onRetry} className="flex items-center gap-1 rounded-md px-2 py-1 text-foreground-secondary hover:bg-surface-secondary hover:text-primary transition-colors">
        <RotateCw size={12} />다시 보내기
      </button>
      <button onClick={onDiscard} className="flex items-center gap-1 rounded-md px-2 py-1 text-foreground-secondary hover:bg-surface-secondary hover:text-danger transition-colors">
        <X size={12} />지우기
      </button>
    </div>
  );
}

/**
 * 대화방 메시지 목록 — 날짜 구분선, 위로 올리면 이전 메시지, 전송 중·실패 표시.
 * 스크롤(불변식 ③ 읽던 위치는 사용자가 움직일 때만 바뀐다):
 *  - 대화방을 열면 맨 아래. 맨 아래 근처에서 보고 있었거나 내가 방금 보냈으면 새 메시지를 따라 내려간다
 *  - 그 밖의 모든 변화(위에 이전 메시지가 붙음·정렬이 바뀜·전송 확인)는 화면에 보이던 메시지 하나를 같은 자리에 되돌린다
 *    (높이 차이로 추정하면 위·아래가 동시에 바뀌거나 순서가 바뀔 때 어긋난다)
 */
export function MessageList({
  channelId, messages, hasMore, loadingOlder, olderFailed, onLoadOlder, onRetryOlder, onRetry, onDiscard, onDownloadSharedFile,
}: {
  channelId: string;
  messages: Msg[];
  hasMore: boolean;
  loadingOlder: boolean;
  /** 이전 메시지 조회 실패 — 자동으로 다시 부르지 않고 '다시 시도'를 보인다 */
  olderFailed: boolean;
  onLoadOlder: () => void;
  onRetryOlder: () => void;
  onRetry: (localId: string) => void;
  onDiscard: (localId: string) => void;
  onDownloadSharedFile: (fileId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<{ channelId: string; lastId?: string } | null>(null);
  // 마지막 스크롤 때 맨 아래 근처였는지 — 위로 올려 읽는 중이면 새 메시지가 와도 끌어내리지 않는다
  const nearBottomRef = useRef(true);
  // 화면 맨 위에 보이던 메시지와 그 위치 — 목록이 바뀐 뒤 이 메시지를 같은 자리에 되돌린다
  // 전송 키도 기억한다 — 임시 메시지가 저장된 메시지로 바뀌면 id 가 달라지므로 키로 다시 찾는다
  const anchorRef = useRef<{ id: string; key: string; offset: number } | null>(null);

  const captureAnchor = () => {
    const el = scrollRef.current;
    if (!el) return;
    anchorRef.current = null;
    for (const node of Array.from(el.querySelectorAll<HTMLElement>('[data-msg-id]'))) {
      if (node.offsetTop + node.offsetHeight > el.scrollTop) {
        anchorRef.current = { id: node.dataset.msgId ?? '', key: node.dataset.msgKey ?? '', offset: node.offsetTop - el.scrollTop };
        return;
      }
    }
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prev = snapshotRef.current;
    const last = messages[messages.length - 1];
    const lastId = last?.id;
    if (!prev || prev.channelId !== channelId || (!prev.lastId && lastId)) {
      el.scrollTop = el.scrollHeight; // 방을 열었거나 첫 메시지를 받음 — 맨 아래로
      nearBottomRef.current = true;
    } else if (lastId !== prev.lastId && (nearBottomRef.current || (last?.isOwn && last.status === 'sending'))) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); // 맨 아래에서 보던 중이거나 내가 방금 보냄
    } else if (anchorRef.current) {
      const { id, key, offset } = anchorRef.current;
      const node = el.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)
        ?? (key ? el.querySelector<HTMLElement>(`[data-msg-key="${CSS.escape(key)}"]`) : null);
      // 보던 메시지가 목록에서 빠짐(놓친 메시지가 많아 목록을 새로 시작) — 이어 볼 곳이 없으니 최신으로
      if (node) el.scrollTop = node.offsetTop - offset;
      else el.scrollTop = el.scrollHeight;
    }
    snapshotRef.current = { channelId, lastId };
    captureAnchor();
  }, [channelId, messages]);

  // 첫 페이지가 화면보다 짧으면 스크롤할 수 없으니 이어서 더 불러온다
  useEffect(() => {
    const el = scrollRef.current;
    if (el && hasMore && !loadingOlder && !olderFailed && messages.length > 0 && el.scrollHeight <= el.clientHeight) onLoadOlder();
  }, [hasMore, loadingOlder, olderFailed, messages.length, onLoadOlder]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_BOTTOM_PX;
    captureAnchor();
    if (hasMore && !loadingOlder && !olderFailed && el.scrollTop < LOAD_OLDER_THRESHOLD_PX) onLoadOlder();
  };

  return (
    <div ref={scrollRef} onScroll={onScroll} className="relative flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-5">
      {loadingOlder && <div className="flex justify-center py-1"><Spinner size="sm" /></div>}
      {olderFailed && !loadingOlder && (
        <div className="flex items-center justify-center gap-2 text-xs text-foreground-secondary">
          <span>이전 메시지를 불러오지 못했습니다.</span>
          <button onClick={onRetryOlder} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-surface-secondary hover:text-primary transition-colors"><RotateCw size={12} />다시 시도</button>
        </div>
      )}
      {!hasMore && messages.length > 0 && <p className="text-center text-[11px] text-foreground-quaternary">대화의 처음입니다</p>}
      {messages.length === 0 && <p className="text-center text-sm text-foreground-secondary py-10">아직 메시지가 없습니다. 첫 메시지를 보내보세요!</p>}
      {messages.map((message, i) => {
        const showDay = i === 0 || messageDayKey(messages[i - 1].createdAt) !== messageDayKey(message.createdAt);
        return (
          <Fragment key={message.id}>
            {showDay && <DayDivider iso={message.createdAt} />}
            <div data-msg-id={message.id} data-msg-key={message.clientKey ?? undefined} className={`flex gap-3 ${message.isOwn ? 'flex-row-reverse' : ''}`}>
              {!message.isOwn && <div className="w-8 h-8 rounded-full bg-foreground flex items-center justify-center shrink-0"><span className="text-xs font-medium text-white">{message.avatar}</span></div>}
              <div className={`flex max-w-[85%] flex-col gap-1 sm:max-w-[72%] ${message.isOwn ? 'items-end' : 'items-start'}`}>
                {!message.isOwn && <p className="text-xs text-foreground-secondary">{message.sender}</p>}
                <div className={`flex flex-col gap-2 px-4 py-3 rounded-2xl text-sm leading-relaxed ${message.isOwn ? 'bg-foreground text-white rounded-tr-md' : 'bg-surface-secondary text-foreground rounded-tl-md'} ${message.status === 'sending' ? 'opacity-60' : ''} ${message.status === 'failed' ? 'ring-1 ring-danger' : ''}`}>
                  <MessageBody message={message} onDownloadSharedFile={onDownloadSharedFile} />
                </div>
                {message.status === 'failed' ? (
                  <FailedActions onRetry={() => onRetry(message.id)} onDiscard={() => onDiscard(message.id)} />
                ) : (
                  <p className="text-xs text-foreground-secondary">
                    {message.status === 'sending' ? '보내는 중…' : message.time}
                  </p>
                )}
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
