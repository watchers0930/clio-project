import type { Msg, SharedDocumentInfo, SharedFileInfo } from '@/components/messages/types';

/** 메시지 한 건 최대 글자 수 — 화면(textarea maxLength)과 전송 API 가 같은 값을 쓴다 */
export const MESSAGE_MAX_LENGTH = 4000;
/** 대화방을 열 때·위로 올릴 때 한 번에 받는 메시지 수 */
export const MESSAGE_PAGE_SIZE = 50;

/**
 * 전송 키(089 client_key) — 화면이 메시지마다 만들어 서버에 같이 보낸다.
 * 서버는 보낸 사람 범위에서 같은 키를 한 번만 저장하므로, 응답만 끊겨 다시 보내도 두 번 저장되지 않는다.
 * 저장된 메시지가 같은 키를 갖고 돌아오므로, 실시간 재조회가 응답보다 먼저 와도 임시 메시지와 겹치지 않는다.
 */
export function newClientKey(): string {
  return crypto.randomUUID();
}
/** 임시 메시지의 화면용 id — 서버 id 와 섞이지 않게 접두어를 붙인다 */
export function localIdFor(clientKey: string): string {
  return `local:${clientKey}`;
}
/** 아직 최근 페이지로 받지 않은 내 메시지(전송 중·실패·업로드 중·저장 확인됨) — 빈틈 없는 서버 목록 밖, 목록 끝에 둔다 */
export function isLocalMessage(m: Pick<Msg, 'status'>): boolean {
  return m.status !== undefined;
}

export interface ApiMessage {
  id: string;
  userId: string;
  userName: string;
  content: string;
  createdAt: string;
  sharedFile?: SharedFileInfo | null;
  document?: SharedDocumentInfo | null;
  attachmentName?: string | null;
  attachmentSize?: string | null;
  /** 내 메시지만 내려온다 */
  clientKey?: string | null;
}

export function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}

export function apiToMsg(m: ApiMessage, currentUserId: string | undefined): Msg {
  return {
    id: m.id,
    sender: m.userName,
    avatar: m.userName?.charAt(0) ?? '?',
    content: m.content,
    createdAt: m.createdAt,
    time: formatMessageTime(m.createdAt),
    isOwn: m.userId === currentUserId,
    sharedFile: m.sharedFile ?? null,
    document: m.document ?? null,
    attachment: m.attachmentName ? { name: m.attachmentName, size: m.attachmentSize ?? '' } : undefined,
    clientKey: m.clientKey ?? null,
  };
}

/** 서버 메시지 순서 — 보낸 시각, 같으면 id(조회 API 의 정렬·커서와 같은 기준) */
export function compareServer(a: Msg, b: Msg): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 받은 서버 메시지를 지금 목록에 id 기준으로 합친다(통째로 바꾸지 않음).
 * - 이전 페이지·최근 페이지·실시간 재조회가 어떤 순서로 와도 결과가 같다(같은 id 는 새 값으로)
 * - 서버 메시지는 늘 (보낸 시각, id) 순서. 아직 서버에서 받지 않은 내 메시지(전송 중·실패)는 그 뒤에 보낸 순서대로
 * - 임시 메시지는 같은 전송 키의 서버 메시지가 오면 그것으로 바뀐다(하나만 남음)
 * - 바뀐 게 없으면 같은 배열을 돌려준다(불필요한 다시 그리기 방지)
 */
export function mergeMessages(current: Msg[], incoming: Msg[]): Msg[] {
  if (incoming.length === 0) return current;
  const incomingKeys = new Set(incoming.map((m) => m.clientKey).filter((k): k is string => Boolean(k)));
  const byId = new Map<string, Msg>();
  const locals: Msg[] = [];
  let changed = false;
  for (const m of current) {
    if (!isLocalMessage(m)) byId.set(m.id, m);
    else if (m.clientKey && incomingKeys.has(m.clientKey)) changed = true; // 저장 확인됨 — 서버 메시지로 대체
    else locals.push(m);
  }
  for (const m of incoming) {
    const prev = byId.get(m.id);
    if (!prev || !sameMessage(prev, m)) changed = true;
    byId.set(m.id, m);
  }
  if (!changed) return current;
  return [...Array.from(byId.values()).sort(compareServer), ...locals];
}

function sameMessage(a: Msg, b: Msg): boolean {
  return a.content === b.content && a.createdAt === b.createdAt && a.sender === b.sender
    && a.sharedFile?.id === b.sharedFile?.id && a.document?.status === b.document?.status
    && a.attachment?.size === b.attachment?.size;
}

/** 가장 오래된 서버 메시지 — 이전 페이지 조회 기준점(created_at + id) */
export function oldestServerMessage(list: Msg[]): Msg | null {
  for (const m of list) if (!isLocalMessage(m)) return m;
  return null;
}

const KST = 'Asia/Seoul';
const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayLabelFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });

/** 날짜 구분선 기준(한국 시간 날짜) — 'YYYY-MM-DD' */
export function messageDayKey(iso: string): string {
  return dayKeyFormat.format(new Date(iso));
}

/** 날짜 구분선 문구 — '2026년 12월 18일 (금)' */
export function messageDayLabel(iso: string): string {
  const parts = dayLabelFormat.formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}년 ${get('month')} ${get('day')}일 (${get('weekday')})`;
}
