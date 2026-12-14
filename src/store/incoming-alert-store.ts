import { create } from 'zustand';

/** 대화방 하나에 쌓인 새 메시지 묶음 — 모달에 "박세영 2"처럼 한 줄로 보인다 */
export interface MessageAlertGroup {
  channelId: string;
  /** 1:1 은 상대 이름, 그룹은 방 이름. 아직 못 받았으면 null */
  name: string | null;
  count: number;
  lastAt: string;
}

/** 결재 요청 알림(notifications 'approval_requested' 행) */
export interface ApprovalAlert {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: string;
}

// 모달에 쌓아 두는 결재 요청 상한 — 오래 자리를 비워도 목록이 끝없이 늘지 않게
const MAX_APPROVALS = 20;

interface IncomingAlertState {
  messages: Record<string, MessageAlertGroup>;
  approvals: ApprovalAlert[];
  addMessage: (channelId: string, at: string, name: string | null) => void;
  setChannelNames: (names: Record<string, string | null>) => void;
  addApproval: (alert: ApprovalAlert) => void;
  removeMessage: (channelId: string) => void;
  removeApproval: (id: string) => void;
  clearMessages: () => void;
  clearApprovals: () => void;
  clearAll: () => void;
}

export const useIncomingAlertStore = create<IncomingAlertState>((set) => ({
  messages: {},
  approvals: [],
  addMessage: (channelId, at, name) =>
    set((s) => {
      const prev = s.messages[channelId];
      return {
        messages: {
          ...s.messages,
          [channelId]: {
            channelId,
            name: name ?? prev?.name ?? null,
            count: (prev?.count ?? 0) + 1,
            lastAt: prev && prev.lastAt > at ? prev.lastAt : at,
          },
        },
      };
    }),
  setChannelNames: (names) =>
    set((s) => {
      let changed = false;
      const next = { ...s.messages };
      for (const [id, group] of Object.entries(next)) {
        const name = names[id];
        if (name && name !== group.name) {
          next[id] = { ...group, name };
          changed = true;
        }
      }
      return changed ? { messages: next } : s;
    }),
  addApproval: (alert) =>
    set((s) =>
      s.approvals.some((a) => a.id === alert.id)
        ? s
        : { approvals: [alert, ...s.approvals].slice(0, MAX_APPROVALS) },
    ),
  removeMessage: (channelId) =>
    set((s) => {
      if (!s.messages[channelId]) return s;
      const next = { ...s.messages };
      delete next[channelId];
      return { messages: next };
    }),
  removeApproval: (id) => set((s) => ({ approvals: s.approvals.filter((a) => a.id !== id) })),
  clearMessages: () => set({ messages: {} }),
  clearApprovals: () => set({ approvals: [] }),
  clearAll: () => set({ messages: {}, approvals: [] }),
}));
