export interface Channel {
  id: string;
  name: string;
  type: 'department' | 'dm' | 'group';
  unread: number;
  lastMessage?: string;
  /** 1:1 대화방의 상대 — 조직 목록의 사람 이름 옆 뱃지에 쓴다 */
  peerUserId?: string;
  avatar?: string;
}

export interface SharedFileInfo {
  id: string;
  name: string;
  type: string | null;
  size: number;
}

export interface SharedDocumentInfo {
  id: string;
  title: string;
  status: string;
}

export interface Msg {
  id: string;
  sender: string;
  avatar: string;
  content: string;
  /** 보낸 시각(ISO) — 정렬·날짜 구분선·이전 메시지 조회 기준 */
  createdAt: string;
  time: string;
  isOwn: boolean;
  /**
   * 아직 최근 페이지로 받지 않은 내 메시지만 — 전송 중이면 흐리게, 실패면 다시 보내기·지우기,
   * sent 는 저장은 확인됐지만 빈틈 없는 목록에 아직 편입 전(목록 끝에 둔다)
   */
  status?: 'sending' | 'failed' | 'sent';
  /** 내 메시지의 전송 키(089 client_key) — 임시 메시지와 저장된 메시지를 짝짓는다 */
  clientKey?: string | null;
  attachment?: { name: string; size: string };
  sharedFile?: SharedFileInfo | null;
  document?: SharedDocumentInfo | null;
}

export interface DeptTree {
  id: string;
  name: string;
  members: { id: string; name: string; email: string }[];
}

export interface MyFile {
  id: string;
  name: string;
  type: string;
  size: string;
}
