'use client';

import Link from 'next/link';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { Spinner } from '@/components/ui';
import { useDelayedValue } from '@/hooks/use-delayed-value';
import { MessageComposer } from './message-composer';
import { MessageList } from './message-list';
import type { Channel, DeptTree, Msg } from './types';

export function SupportToolBanner() {
  return (
    <div className="absolute top-4 left-[352px] right-4 z-10 hidden xl:flex items-center justify-between gap-3 rounded-2xl border border-border bg-white/95 px-5 py-3 shadow-sm backdrop-blur">
      <p className="text-[12px] text-foreground-secondary">메시지는 문서 공유와 코멘트 반영을 보조하는 협업 기능입니다.</p>
      <div className="flex items-center gap-2 shrink-0">
        <Link href="/files" className="rounded-lg bg-surface-secondary px-3.5 py-2 text-[11px] font-medium text-foreground hover:bg-primary-tint hover:text-primary transition-colors">문서허브</Link>
        <Link href="/search" className="rounded-lg bg-surface-secondary px-3.5 py-2 text-[11px] font-medium text-foreground hover:bg-primary-tint hover:text-primary transition-colors">AI 검색</Link>
        <Link href="/documents" className="rounded-lg bg-surface-secondary px-3.5 py-2 text-[11px] font-medium text-foreground hover:bg-primary-tint hover:text-primary transition-colors">문서 생성</Link>
      </div>
    </div>
  );
}

/** 안 읽은 메시지 수 뱃지 — 0이면 아무것도 그리지 않는다 */
function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ml-2 min-w-5 h-5 px-1.5 rounded-full bg-danger text-white text-xs flex items-center justify-center shrink-0 font-num">
      {count > 99 ? '99+' : count}
    </span>
  );
}

export function MessagesSidebar({
  showSidebar,
  currentUser,
  deptTree,
  expandedDepts,
  unassigned,
  dmChannels,
  unreadByUser,
  activeChannel,
  onCloseSidebar,
  onToggleDept,
  onOpenDm,
  onOpenChannel,
  onDeleteChannel,
}: {
  showSidebar: boolean;
  currentUser: { id?: string; name: string; email: string } | null;
  deptTree: DeptTree[];
  expandedDepts: Set<string>;
  unassigned: { id: string; name: string; email: string }[];
  dmChannels: Channel[];
  /** 사람 id → 그 사람이 보낸 안 읽은 메시지 수(1:1 대화방) */
  unreadByUser: Record<string, number>;
  activeChannel: string | null;
  onCloseSidebar: () => void;
  onToggleDept: (id: string) => void;
  onOpenDm: (userId: string) => void;
  onOpenChannel: (channelId: string) => void;
  onDeleteChannel: (channelId: string) => void;
}) {
  return (
    <>
      <div className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 lg:hidden ${showSidebar ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} onClick={onCloseSidebar} />
      <aside
        className={`fixed bottom-0 left-0 top-0 z-50 flex w-[86vw] max-w-[320px] shrink-0 flex-col overflow-hidden rounded-r-2xl border-r border-border bg-white shadow-xl transition-transform duration-300 ease-out lg:relative lg:w-80 lg:max-w-none lg:translate-x-0 lg:rounded-2xl lg:border lg:shadow-sm ${showSidebar ? 'translate-x-0' : '-translate-x-full'} lg:!transform-none`}
      >
        {currentUser && (
          <div className="px-4 pt-5 pb-3 flex items-center gap-3 border-b border-border">
            <div className="w-9 h-9 rounded-full bg-primary flex items-center justify-center shrink-0">
              <span className="text-sm font-medium text-white">{currentUser.name.charAt(0)}</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground truncate">{currentUser.name}</p>
              <p className="text-xs text-foreground-secondary truncate">{currentUser.email}</p>
            </div>
            <button onClick={onCloseSidebar} className="p-1.5 rounded-lg hover:bg-surface-secondary text-foreground-secondary transition-colors lg:hidden shrink-0">
              <X size={18} />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          <div className="px-4 pt-4 pb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-foreground-secondary uppercase tracking-wide">조직</p>
          </div>

          {deptTree.map((dept) => (
            <div key={dept.id}>
              <button onClick={() => onToggleDept(dept.id)} className="flex w-full items-center gap-2.5 px-4 py-3 text-left hover:bg-surface-secondary transition-colors">
                {expandedDepts.has(dept.id) ? <ChevronDown size={14} className="text-foreground-secondary" /> : <ChevronRight size={14} className="text-foreground-secondary" />}
                <Building2 size={14} className="text-primary" />
                <span className="text-sm font-medium text-foreground">{dept.name}</span>
                <span className="text-xs text-foreground-quaternary ml-auto">{dept.members.length}</span>
                {/* 접혀 있어도 이 부서 사람이 보낸 안 읽은 메시지가 있음을 보이게 */}
                {!expandedDepts.has(dept.id) && <UnreadBadge count={dept.members.reduce((sum, m) => sum + (unreadByUser[m.id] ?? 0), 0)} />}
              </button>
              {expandedDepts.has(dept.id) && dept.members.map((member) => {
                const isMe = member.id === currentUser?.id;
                return (
                  <button
                    key={member.id}
                    onClick={() => !isMe && onOpenDm(member.id)}
                    className={`flex w-full items-center gap-3 py-3 pl-10 pr-4 text-left transition-colors ${isMe ? 'cursor-default' : 'hover:bg-surface-secondary'}`}
                  >
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${isMe ? 'bg-primary' : 'bg-foreground'}`}>
                      <span className="text-xs font-medium text-white">{member.name.charAt(0)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm text-foreground truncate ${unreadByUser[member.id] ? 'font-semibold' : ''}`}>{member.name}{isMe && <span className="text-primary ml-1 text-xs">(나)</span>}</p>
                      <p className="text-[10px] text-foreground-quaternary truncate">{member.email}</p>
                    </div>
                    {!isMe && <UnreadBadge count={unreadByUser[member.id] ?? 0} />}
                  </button>
                );
              })}
            </div>
          ))}

          {unassigned.length > 0 && (
            <div>
              <div className="flex items-center gap-2 px-4 py-3">
                <User size={14} className="text-foreground-quaternary" />
                <span className="text-sm font-medium text-foreground-secondary">미배정</span>
              </div>
              {unassigned.map((member) => (
                <button key={member.id} onClick={() => onOpenDm(member.id)} className="flex w-full items-center gap-2.5 py-2.5 pl-10 pr-4 text-left hover:bg-surface-secondary transition-colors">
                  <div className="w-7 h-7 rounded-full bg-foreground-secondary flex items-center justify-center shrink-0">
                    <span className="text-xs font-medium text-white">{member.name.charAt(0)}</span>
                  </div>
                  <p className={`flex-1 min-w-0 text-sm text-foreground truncate ${unreadByUser[member.id] ? 'font-semibold' : ''}`}>{member.name}</p>
                  <UnreadBadge count={unreadByUser[member.id] ?? 0} />
                </button>
              ))}
            </div>
          )}

          {dmChannels.length > 0 && (
            <>
              <div className="px-4 pt-4 pb-1">
                <p className="text-xs font-semibold text-foreground-secondary uppercase tracking-wide">이전 대화 목록</p>
              </div>
              {dmChannels.map((channel) => (
                <div key={channel.id} className={`group w-full px-4 py-3 flex items-center gap-3 hover:bg-surface-secondary transition-colors ${activeChannel === channel.id ? 'bg-surface-secondary border-l-2 border-primary' : ''}`}>
                  <button onClick={() => onOpenChannel(channel.id)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                    <div className="w-8 h-8 rounded-full bg-foreground flex items-center justify-center shrink-0">
                      <span className="text-xs font-medium text-white">{channel.avatar}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className={`text-sm truncate ${channel.unread > 0 ? 'font-semibold' : 'font-medium'} text-foreground`}>{channel.name}</span>
                        <UnreadBadge count={channel.unread} />
                      </div>
                      {channel.lastMessage && <p className="text-xs text-foreground-secondary truncate">{channel.lastMessage}</p>}
                    </div>
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); onDeleteChannel(channel.id); }} className="p-1 rounded-lg text-transparent group-hover:text-foreground-quaternary hover:!text-danger hover:bg-red-50 transition-all shrink-0">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      </aside>
    </>
  );
}

export function MessagesMain({
  activeChannel,
  activeChannelData,
  messages,
  uploading,
  input,
  hasMore,
  loadingOlder,
  staleReason,
  olderFailed,
  onRetryOlder,
  onOpenDocumentContext,
  onSearchDocuments,
  onOpenFileHub,
  onOpenSidebar,
  onOpenAttach,
  onOpenShareModal,
  onInputChange,
  onSendMessage,
  onDownloadSharedFile,
  onLoadOlder,
  onRetryMessage,
  onDiscardMessage,
  onRefresh,
}: {
  activeChannel: string | null;
  activeChannelData?: Channel;
  messages: Msg[];
  uploading: boolean;
  input: string;
  hasMore: boolean;
  loadingOlder: boolean;
  /** 화면이 최신이 아닐 수 있는 이유 — fetch: 이 방 최신 확인 전(조회 실패·재연결 직후), realtime: 실시간 연결 끊김 */
  staleReason: 'fetch' | 'realtime' | null;
  /** 이전 메시지 조회가 실패함 — 목록 맨 위에 '다시 시도' */
  olderFailed: boolean;
  onRetryOlder: () => void;
  onOpenDocumentContext: () => void;
  onSearchDocuments: () => void;
  onOpenFileHub: () => void;
  onOpenSidebar: () => void;
  onOpenAttach: () => void;
  onOpenShareModal: () => void;
  onInputChange: (value: string) => void;
  onSendMessage: () => void;
  onDownloadSharedFile: (fileId: string) => void;
  onLoadOlder: () => void;
  onRetryMessage: (localId: string) => void;
  onDiscardMessage: (localId: string) => void;
  onRefresh: () => void;
}) {
  // 1초 넘게 이어질 때만 안내 — 가입 직후 다시 받는 0.x초 동안 깜빡이지 않게
  const notice = useDelayedValue(staleReason, 1000);
  return (
    <main className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      {!activeChannel ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6" style={{ marginTop: -30 }}>
          <MessageCircle size={32} className="text-border" style={{ marginBottom: 20 }} />
          <h3 className="text-lg font-semibold text-foreground" style={{ marginBottom: 20 }}>대화를 선택하세요</h3>
          <p className="text-sm text-foreground-secondary" style={{ marginBottom: 20 }}>왼쪽 조직도에서 대화할 사람을 클릭하세요.</p>
          <button onClick={onOpenSidebar} className="px-4 py-2.5 rounded-xl bg-foreground text-white text-sm font-medium lg:hidden hover:bg-primary transition-colors">
            조직도 보기
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
            <button onClick={onOpenSidebar} className="p-1 rounded-lg hover:bg-surface-secondary text-foreground-secondary lg:hidden"><Search size={20} /></button>
            <div className="w-8 h-8 rounded-full bg-foreground flex items-center justify-center"><span className="text-xs font-medium text-white">{activeChannelData?.avatar ?? '?'}</span></div>
            <div>
              <h3 className="font-semibold text-foreground">{activeChannelData?.name}</h3>
              <p className="text-xs text-foreground-secondary">{activeChannelData?.type === 'department' ? '부서 채널' : '다이렉트 메시지'}</p>
            </div>
          </div>

          <div className="border-b border-border bg-surface-tertiary px-4 py-3 sm:px-5">
            <div className="flex flex-col gap-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground-secondary">Document Collaboration</p>
              <p className="text-[12px] leading-5 text-foreground-secondary">
                이 대화는 독립 채팅이 아니라 문서 공유와 피드백 반영을 위한 협업 공간입니다.
              </p>
              <div className="flex flex-wrap gap-2">
              <button onClick={onSearchDocuments} className="rounded-lg border border-border-tint bg-white px-3.5 py-2.5 text-[12px] font-medium text-primary hover:bg-primary-tint transition-colors">
                관련 문서 검색
              </button>
              <button onClick={onOpenDocumentContext} className="rounded-lg border border-success/30 bg-white px-3.5 py-2.5 text-[12px] font-medium text-success hover:bg-success/5 transition-colors">
                대화 요약 문서 작성
              </button>
              <button onClick={onOpenFileHub} className="rounded-lg border border-border bg-white px-3.5 py-2.5 text-[12px] font-medium text-foreground-secondary hover:bg-surface-secondary transition-colors">
                문서허브 열기
              </button>
              </div>
            </div>
          </div>

          {notice && (
            <div className="flex items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-2.5 sm:px-5" role="status">
              <p className="text-[12px] text-foreground">
                {notice === 'realtime'
                  ? '실시간 연결이 끊겼습니다. 새 메시지가 바로 보이지 않을 수 있습니다(다시 연결되면 자동으로 받아 옵니다).'
                  : '최신 메시지인지 확인하지 못했습니다. 아래 대화가 최신이 아닐 수 있습니다.'}
              </p>
              <button onClick={onRefresh} className="shrink-0 rounded-lg border border-border bg-white px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-surface-secondary transition-colors">다시 시도</button>
            </div>
          )}
          <MessageList
            channelId={activeChannel}
            messages={messages}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            olderFailed={olderFailed}
            onLoadOlder={onLoadOlder}
            onRetryOlder={onRetryOlder}
            onRetry={onRetryMessage}
            onDiscard={onDiscardMessage}
            onDownloadSharedFile={onDownloadSharedFile}
          />

          <div className="border-t border-border px-4 py-4">
            <div className="flex items-end gap-2.5">
              <button onClick={onOpenAttach} disabled={uploading} className="p-2.5 rounded-xl hover:bg-surface-secondary text-foreground-secondary transition-colors shrink-0 disabled:opacity-40" title="파일 첨부">
                {uploading ? <Spinner size="sm" /> : <Paperclip size={20} />}
              </button>
              <button onClick={onOpenShareModal} className="p-2.5 rounded-xl hover:bg-surface-secondary text-foreground-secondary transition-colors shrink-0" title="파일함에서 공유"><FolderOpen size={20} /></button>
              <MessageComposer value={input} onChange={onInputChange} onSend={onSendMessage} />
              <button onClick={onSendMessage} disabled={!input.trim() || uploading} className="p-3 rounded-xl bg-foreground text-white hover:bg-primary transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"><Send size={20} /></button>
            </div>
          </div>
        </>
      )}
    </main>
  );
}

export function MobileSidebarButton({ visible, onOpen }: { visible: boolean; onOpen: () => void }) {
  if (!visible) return null;

  return (
    <button
      onClick={onOpen}
      className="absolute right-5 bottom-5 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg shadow-primary/40 lg:hidden active:scale-95 transition-transform"
      aria-label="조직도 열기"
    >
      <User size={22} />
    </button>
  );
}
