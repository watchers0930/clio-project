'use client';

import { csrfFetch } from '@/hooks/csrf-client';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth-store';
import { useMessageFiles } from '@/hooks/use-message-files';
import { useToast } from '@/components/ui/toast';
import { useMessageInserts } from '@/hooks/use-message-inserts';
import { useChannelMessages } from '@/hooks/use-channel-messages';
import { useRealtimeLink } from '@/hooks/use-realtime-link';
import { useUnreadMessages } from '@/hooks/use-unread-messages';
import { OPEN_CHANNEL_EVENT } from '@/hooks/use-incoming-message-alerts';
import { ConfirmDialog } from '@/components/ui';
import { FileShareModal } from '@/components/messages/message-file-modals';
import {
  MessagesMain,
  MessagesSidebar,
  MobileSidebarButton,
  SupportToolBanner,
} from '@/components/messages/messages-layout';
import type { Channel, DeptTree } from '@/components/messages/types';

export default function MessagesPage() {
  const router = useRouter();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannel, setActiveChannel] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [showSidebar, setShowSidebar] = useState(false);

  // 모바일: 부모 스크롤 방지 (footer 안 보이게)
  useEffect(() => {
    const main = document.querySelector('main.flex-1.overflow-y-auto') as HTMLElement;
    if (main) main.style.overflow = 'hidden';
    return () => { if (main) main.style.overflow = ''; };
  }, []);

  const currentUser = useAuthStore((s) => s.user);
  const toast = useToast();

  // 부서 트리
  const [deptTree, setDeptTree] = useState<DeptTree[]>([]);
  const [expandedDepts, setExpandedDepts] = useState<Set<string>>(new Set());
  const [unassigned, setUnassigned] = useState<{ id: string; name: string; email: string }[]>([]);

  // 채널 삭제 확인
  const [confirmDelete, setConfirmDelete] = useState<{ open: boolean; channelId: string | null }>({ open: false, channelId: null });

  // Realtime 콜백·목록 재조회가 최신 값을 보도록 ref 로도 들고 있음
  const activeChannelRef = useRef<string | null>(null);
  const channelsRef = useRef<Channel[]>([]);
  useEffect(() => { activeChannelRef.current = activeChannel; }, [activeChannel]);
  useEffect(() => { channelsRef.current = channels; }, [channels]);
  // 처음 들어왔을 때 안 읽은 메시지가 있으면 가장 최근 채널을 연다(한 번만, 사용자가 먼저 고르면 안 함)
  const initialOpenDoneRef = useRef(false);
  const userPickedRef = useRef(false);
  // 메시지가 몰려 올 때 같은 조회를 한 번으로 묶는다
  const fetchTimersRef = useRef<Record<string, ReturnType<typeof setTimeout> | undefined>>({});


  const {
    channels: unreadByChannel, latestChannelId: latestUnreadChannel, loaded: unreadLoaded,
    refresh: refreshUnread, scheduleRefresh: scheduleUnreadRefresh,
  } = useUnreadMessages({ enabled: Boolean(currentUser), userId: currentUser?.id, background: false });

  // 전송 확인 뒤 새로고침 — 실시간 재조회와 같은 묶음 키(msgs:방)로 한 번만 받는다.
  // 묶음 함수·조회 함수는 아래에서 만들어지므로 ref 로 잇는다(이벤트 때 호출되므로 그때는 채워져 있음)
  const refreshRef = useRef<(channelId: string) => void>(() => undefined);
  const requestRefresh = useCallback((channelId: string) => refreshRef.current(channelId), []);

  const {
    timelines, update: updateTimeline, loadingOlder,
    fetchMessages, invalidateAll, loadOlder, sendMessage: sendToChannel, retryMessage, discardMessage,
  } = useChannelMessages({ currentUser, scheduleUnreadRefresh, requestRefresh, toast });

  // 채널 + 부서/사용자 트리 로드
  const loadData = useCallback(async () => {
    try {
      const [chRes, deptRes, userRes] = await Promise.all([
        fetch('/api/messages/channels'),
        fetch('/api/departments'),
        fetch('/api/users'),
        refreshUnread(),
      ]);

      if (chRes.ok) {
        const json = await chRes.json();
        const previous = new Map(channelsRef.current.map((c) => [c.id, c.lastMessage]));
        setChannels((json.data ?? []).map((c: { id: string; name: string; type: string; peerUserId?: string; peerName?: string | null }) => ({
          // 1:1 대화방은 '나, 상대' 대신 상대 이름으로 보인다
          id: c.id, name: (c.type === 'direct' && c.peerName) || c.name, peerUserId: c.peerUserId,
          type: c.type === 'direct' ? 'dm' as const : c.type === 'group' ? 'group' as const : 'department' as const,
          unread: 0, // 화면 표시는 useUnreadMessages 의 서버 값으로 채운다(channelsView)
          lastMessage: previous.get(c.id) ?? '', avatar: c.name?.charAt(0),
        })));
      }

      if (deptRes.ok && userRes.ok) {
        const depts = (await deptRes.json()).data ?? [];
        const users = (await userRes.json()).data ?? [];

        const tree: DeptTree[] = depts
          .filter((d: { is_active: boolean }) => d.is_active !== false)
          .map((d: { id: string; name: string }) => {
            const deptUsers = users
              .filter((u: { department_id: string | null }) => u.department_id === d.id)
              .map((u: { id: string; name: string; email: string }) => ({ id: u.id, name: u.name, email: u.email }));
            // 본인을 맨 위로
            deptUsers.sort((a: { id: string }, b: { id: string }) => a.id === currentUser?.id ? -1 : b.id === currentUser?.id ? 1 : 0);
            return { id: d.id, name: d.name, members: deptUsers };
          });
        setDeptTree(tree);
        setUnassigned(users.filter((u: { department_id: string | null }) => !u.department_id)
          .map((u: { id: string; name: string; email: string }) => ({ id: u.id, name: u.name, email: u.email })));
        // 모든 부서 기본 펼침
        setExpandedDepts(new Set(tree.map((d: DeptTree) => d.id)));
      }
    } catch (e) { console.warn("[ui]", e); }
    finally { setLoading(false); }
  }, [currentUser?.id, refreshUnread]);

  useEffect(() => { if (currentUser) loadData(); }, [currentUser, loadData]);

  // 페이지 전환/탭 활성화 시 트리 갱신 (설정에서 부서 변경 후 돌아올 때)
  useEffect(() => {
    // 보고 있는 방도 다시 받는다 — 절전·연결 끊김 동안 실시간 알림 없이 쌓인 메시지(빈 구간은 mergeLatestPage 가 처리)
    const refreshActive = () => { if (activeChannelRef.current) void fetchMessages(activeChannelRef.current); };
    const onVisible = () => { if (document.visibilityState === 'visible' && currentUser) { loadData(); refreshActive(); } };
    const onFocus = () => { if (currentUser) { loadData(); refreshActive(); } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [currentUser, loadData, fetchMessages]);

  const activeTimeline = activeChannel ? timelines[activeChannel] : undefined;
  const messages = useMemo(() => activeTimeline?.messages ?? [], [activeTimeline]);

  const toggleDept = (id: string) => {
    setExpandedDepts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // 사용자 클릭 → DM 생성/열기 (중복 호출 방지)
  const dmCreatingRef = useRef(false);
  const openDmWith = async (targetUserId: string) => {
    if (dmCreatingRef.current) return;
    dmCreatingRef.current = true;
    userPickedRef.current = true;
    try {
      const res = await csrfFetch('/api/messages/channels', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'direct', targetUserId }),
      });
      if (res.ok) {
        const json = await res.json();
        await loadData();
        if (json.data?.id) openChannel(json.data.id);
      } else toast.error((await res.json().then((j) => j?.error as string | undefined, () => undefined)) ?? '대화방을 열지 못했습니다.');
    } catch (e) { console.warn("[ui]", e); } finally {
      dmCreatingRef.current = false;
    }
  };

  const openChannel = async (channelId: string) => {
    activeChannelRef.current = channelId; // 렌더 전 도착하는 실시간 이벤트·자동 열기도 바로 알도록
    setActiveChannel(channelId);
    setShowSidebar(false);
    await fetchMessages(channelId);
  };
  const openChannelRef = useRef(openChannel);
  useEffect(() => { openChannelRef.current = openChannel; });

  // 뱃지를 보고 들어왔을 때 가장 최근 안 읽은 채널 자동 열기 — 안 읽은 수를 처음 성공적으로 받았을 때 한 번
  useEffect(() => {
    if (!unreadLoaded || initialOpenDoneRef.current) return;
    initialOpenDoneRef.current = true;
    // 새 알림 모달·시스템 알림에서 고른 방(?channel=)이 있으면 그 방, 없으면 가장 최근 안 읽은 방 — 권한은 조회 API 가 확인
    const requested = new URLSearchParams(window.location.search).get('channel');
    const target = requested || latestUnreadChannel;
    if (target && !activeChannelRef.current && !userPickedRef.current) void openChannel(target);
    // openChannel 은 매 렌더 새로 만들어지지만 첫 판단 시점에만 실행하면 된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadLoaded, latestUnreadChannel]);

  // 메시지 화면을 띄워 둔 채 시스템 알림을 누르면 그 방을 연다
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id !== 'string' || !id) return;
      userPickedRef.current = true;
      void openChannelRef.current(id);
    };
    window.addEventListener(OPEN_CHANNEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHANNEL_EVENT, onOpen);
  }, []);

  // 이미 예약돼 있으면 그 예약에 합친다(계속 몰려도 300ms 안에는 반드시 한 번 실행)
  const coalesced = (key: string, run: () => void) => {
    if (fetchTimersRef.current[key]) return;
    fetchTimersRef.current[key] = setTimeout(() => {
      fetchTimersRef.current[key] = undefined;
      run();
    }, 300);
  };
  useEffect(() => {
    refreshRef.current = (channelId) => coalesced(`msgs:${channelId}`, () => { void fetchMessages(channelId); });
  });
  useEffect(() => () => { Object.values(fetchTimersRef.current).forEach(clearTimeout); }, []);

  // 실시간 연결 상태 — 끊김·복구 중이면 안내, 가입되면 보고 있는 방을 바로 다시 받는다(불변식 ④)
  const realtimeLink = useRealtimeLink({ activeChannelRef, fetchMessages, invalidateAll });

  // 내가 속한 모든 채널의 새 메시지(RLS 가 범위 제한) — 보고 있는 채널은 다시 읽고, 다른 채널은 안 읽은 수를 다시 센다
  useMessageInserts(Boolean(currentUser), (row) => {
    const channelId = row.channel_id;
    if (!channelId) return;
    if (channelId === activeChannelRef.current) {
      coalesced(`msgs:${channelId}`, () => { void fetchMessages(channelId); });
      return;
    }
    if (row.sender_id === currentUser?.id) return;
    if (!channelsRef.current.some((c) => c.id === channelId)) {
      // 상대가 새로 만든 대화방 — 목록부터 다시 받는다(안 읽은 수 포함)
      coalesced('load', () => { void loadData(); });
      return;
    }
    setChannels((prev) => prev.map((c) => (c.id === channelId && row.content ? { ...c, lastMessage: row.content } : c)));
    scheduleUnreadRefresh();
  }, realtimeLink.onStatus);

  const sendMessage = () => {
    const content = input.trim();
    if (!content || !activeChannel) return;
    setInput('');
    setChannels(prev => prev.map(c => (c.id === activeChannel ? { ...c, lastMessage: content } : c)));
    sendToChannel(activeChannel, content);
  };

  const {
    showFileModal, setShowFileModal, myFiles, filesLoading, selectedFileId, setSelectedFileId,
    expiresInDays, setExpiresInDays, sharing, uploading, fileInputRef,
    openFileModal, shareFile, downloadFile, handleAttachFile,
  } = useMessageFiles({ activeChannel, currentUser, fetchMessages, update: updateTimeline, toast });

  // 안 읽은 수는 서버 값(보고 있는 채널은 0)
  const channelsView = useMemo(
    () => channels.map((c) => ({ ...c, unread: c.id === activeChannel ? 0 : (unreadByChannel[c.id] ?? 0) })),
    [channels, activeChannel, unreadByChannel],
  );
  const activeChannelData = channelsView.find(c => c.id === activeChannel);
  const dmChannels = channelsView.filter(c => c.type === 'dm' || c.type === 'group');
  // 보낸 사람별 안 읽은 수(1:1 대화방 기준) — 조직 목록의 사람 이름 옆에 각각 표시
  const unreadByUser = useMemo(() => {
    const byUser: Record<string, number> = {};
    for (const c of channelsView) {
      if (c.type === 'dm' && c.peerUserId && c.unread > 0) byUser[c.peerUserId] = (byUser[c.peerUserId] ?? 0) + c.unread;
    }
    return byUser;
  }, [channelsView]);
  const conversationLabel = activeChannelData?.name ?? '현재 대화';
  const loadOlderActive = useCallback(() => { if (activeChannel) void loadOlder(activeChannel); }, [activeChannel, loadOlder]);

  if (loading) {
    return <div className="flex h-[calc(100dvh-190px-env(safe-area-inset-bottom))] gap-3 animate-pulse lg:h-[calc(100vh-120px)] lg:gap-4"><div className="hidden w-80 rounded-2xl border border-border bg-white lg:block" /><div className="flex-1 rounded-2xl border border-border bg-white" /></div>;
  }

  return (
    <div className="relative flex h-[calc(100dvh-190px-env(safe-area-inset-bottom))] gap-3 lg:h-[calc(100vh-120px)] lg:gap-4">
      <SupportToolBanner />

      <input ref={fileInputRef} type="file" className="hidden" onChange={handleAttachFile} />

      <FileShareModal
        open={showFileModal}
        filesLoading={filesLoading}
        myFiles={myFiles}
        selectedFileId={selectedFileId}
        expiresInDays={expiresInDays}
        sharing={sharing}
        onClose={() => setShowFileModal(false)}
        onSelectFile={setSelectedFileId}
        onChangeExpires={setExpiresInDays}
        onShare={() => { void shareFile(); }}
      />

      <MessagesSidebar
        showSidebar={showSidebar}
        currentUser={currentUser}
        deptTree={deptTree}
        expandedDepts={expandedDepts}
        unassigned={unassigned}
        dmChannels={dmChannels}
        unreadByUser={unreadByUser}
        activeChannel={activeChannel}
        onCloseSidebar={() => setShowSidebar(false)}
        onToggleDept={toggleDept}
        onOpenDm={(userId) => { void openDmWith(userId); }}
        onOpenChannel={(channelId) => { userPickedRef.current = true; void openChannel(channelId); }}
        onDeleteChannel={(channelId) => setConfirmDelete({ open: true, channelId })}
      />

      <MessagesMain
        activeChannel={activeChannel}
        activeChannelData={activeChannelData}
        messages={messages}
        uploading={uploading}
        input={input}
        hasMore={activeTimeline?.hasMore ?? false}
        staleReason={realtimeLink.lost ? 'realtime' : activeTimeline?.stale ? 'fetch' : null}
        olderFailed={activeTimeline?.olderFailed ?? false}
        onRetryOlder={() => { if (activeChannel) void loadOlder(activeChannel, true); }}
        loadingOlder={loadingOlder === activeChannel}
        onOpenDocumentContext={() => {
          const params = new URLSearchParams({
            create: 'true',
            instructions: `${conversationLabel} 대화 내용을 바탕으로 공유용 회의/업무 정리 문서를 작성하세요.`,
          });
          router.push(`/documents?${params.toString()}`);
        }}
        onSearchDocuments={() => {
          const params = new URLSearchParams({ q: conversationLabel });
          router.push(`/search?${params.toString()}`);
        }}
        onOpenFileHub={() => router.push('/files')}
        onOpenSidebar={() => setShowSidebar(true)}
        onOpenAttach={() => fileInputRef.current?.click()}
        onOpenShareModal={openFileModal}
        onInputChange={setInput}
        onSendMessage={sendMessage}
        onDownloadSharedFile={(fileId) => { void downloadFile(fileId); }}
        onLoadOlder={loadOlderActive}
        onRefresh={() => { if (activeChannel) void fetchMessages(activeChannel); }}
        onRetryMessage={(localId) => { if (activeChannel) retryMessage(activeChannel, localId); }}
        onDiscardMessage={(localId) => { if (activeChannel) discardMessage(activeChannel, localId); }}
      />

      <MobileSidebarButton visible={!showSidebar} onOpen={() => setShowSidebar(true)} />

      {/* 대화 삭제 확인 다이얼로그 */}
      <ConfirmDialog
        open={confirmDelete.open}
        title="이 대화를 삭제하시겠습니까?"
        description="삭제된 대화는 복구할 수 없습니다."
        confirmLabel="삭제"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDelete.channelId) return;
          try {
            const res = await csrfFetch('/api/messages/channels?id=' + confirmDelete.channelId, { method: 'DELETE' });
            if (res.ok) {
              if (activeChannel === confirmDelete.channelId) setActiveChannel(null);
              await loadData();
            } else toast.error((await res.json().then((j) => j?.error as string | undefined, () => undefined)) ?? '대화를 삭제하지 못했습니다.');
          } catch (e) { console.warn('[ui]', e); }
          setConfirmDelete({ open: false, channelId: null });
        }}
        onCancel={() => setConfirmDelete({ open: false, channelId: null })}
      />
    </div>
  );
}
