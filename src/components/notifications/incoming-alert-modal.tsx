'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { MessagesSquare, FileSignature, ChevronRight } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/store/auth-store';
import { useIncomingAlertStore } from '@/store/incoming-alert-store';
import { useIncomingMessageAlerts, messagesHref } from '@/hooks/use-incoming-message-alerts';
import { closeAllSystemNotifications, requestNotificationPermissionOnGesture } from '@/lib/notifications/system-notification';
import { clearMessagePopup } from '@/lib/notifications/message-popup';

function CountBadge({ count }: { count: number }) {
  return (
    <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-semibold text-white">
      {count > 99 ? '99+' : count}
    </span>
  );
}

function AlertRow({ icon, label, sub, right, onClick }: {
  icon: ReactNode; label: string; sub?: string | null; right?: ReactNode; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border px-4 py-3 text-left transition-colors hover:bg-surface-secondary"
    >
      <span className="flex-shrink-0 text-primary">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[13px] font-semibold text-foreground">{label}</span>
        {sub && <span className="truncate text-[12px] text-foreground-secondary">{sub}</span>}
      </span>
      {right}
      <ChevronRight size={16} className="flex-shrink-0 text-foreground-quaternary" />
    </button>
  );
}

/**
 * 새 메시지·결재 요청을 한 모달에 모아 보여 준다(메시지마다 띄우지 않음).
 * 메시지는 Realtime 메시지 수신, 결재 요청은 알림 토스터가 이 모달 목록으로 넘긴다.
 * AppLayout 에 한 번만 마운트한다.
 */
export function IncomingAlertModal() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const messagesEnabled = ((user?.sidebar_menus ?? []) as string[]).includes('messages');
  useIncomingMessageAlerts(messagesEnabled, user?.id);

  useEffect(() => (user?.id ? requestNotificationPermissionOnGesture() : undefined), [user?.id]);
  // 로그아웃·계정 전환 시 앞 사용자 알림을 남기지 않는다
  useEffect(() => {
    const signedInId = user?.id;
    return () => {
      useIncomingAlertStore.getState().clearAll();
      closeAllSystemNotifications();
      // 데스크탑 알림 창은 [닫기]를 누를 때까지 유지 — 로그인했던 사람이 바뀔 때만 닫는다(처음 사용자 정보를 받는 순간엔 닫지 않음)
      if (signedInId) clearMessagePopup();
    };
  }, [user?.id]);

  const messages = useIncomingAlertStore((s) => s.messages);
  const approvals = useIncomingAlertStore((s) => s.approvals);
  const clearAll = useIncomingAlertStore((s) => s.clearAll);
  const removeMessage = useIncomingAlertStore((s) => s.removeMessage);
  const removeApproval = useIncomingAlertStore((s) => s.removeApproval);

  const groups = useMemo(
    () => Object.values(messages).sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)),
    [messages],
  );
  const messageTotal = groups.reduce((sum, g) => sum + g.count, 0);
  const open = groups.length > 0 || approvals.length > 0;

  // 고른 항목만 목록에서 뺀다 — 나머지는 남아 다시 확인할 수 있다(메시지는 메시지 화면에 들어가면 화면 목록·뱃지가 이어받는다)
  const openMessage = (channelId: string) => {
    removeMessage(channelId);
    router.push(messagesHref(channelId));
  };
  const openApproval = (id: string, link: string | null) => {
    removeApproval(id);
    router.push(link ?? '/approvals');
  };

  // [보기] — 가장 최근에 온 것으로 이동
  const openLatest = () => {
    const latestMsg = groups[0];
    const latestApproval = approvals[0];
    if (latestMsg && (!latestApproval || latestMsg.lastAt >= latestApproval.createdAt)) openMessage(latestMsg.channelId);
    else if (latestApproval) openApproval(latestApproval.id, latestApproval.link);
  };

  const summary = [
    messageTotal > 0 ? `새 메시지 ${messageTotal}건` : null,
    approvals.length > 0 ? `결재 요청 ${approvals.length}건` : null,
  ].filter(Boolean).join(' · ');

  return (
    <Modal open={open} onClose={clearAll} title="새 알림" description={summary} size="sm">
      <div className="flex flex-col gap-5 px-6 py-6">
        {groups.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[12px] font-semibold text-foreground-secondary">새 메시지</h3>
            {groups.map((g) => (
              <AlertRow
                key={g.channelId}
                icon={<MessagesSquare size={18} />}
                label={g.name ?? '대화방'}
                right={<CountBadge count={g.count} />}
                onClick={() => openMessage(g.channelId)}
              />
            ))}
          </section>
        )}
        {approvals.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[12px] font-semibold text-foreground-secondary">결재 요청</h3>
            {approvals.map((a) => (
              <AlertRow
                key={a.id}
                icon={<FileSignature size={18} />}
                label={a.title}
                sub={a.body}
                onClick={() => openApproval(a.id, a.link)}
              />
            ))}
          </section>
        )}
        <div className="flex justify-end gap-2.5 pt-1">
          <Button variant="secondary" size="sm" onClick={clearAll}>닫기</Button>
          <Button variant="primary" size="sm" onClick={openLatest}>보기</Button>
        </div>
      </div>
    </Modal>
  );
}
