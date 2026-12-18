import type { Msg } from '@/components/messages/types';
import { compareServer, isLocalMessage, mergeMessages } from './message-list';

/**
 * 대화방 하나의 화면 목록 상태 — 모든 변경은 아래 순수 함수로만 한다(경합 순서를 테스트로 고정하기 위해).
 *
 * 불변식 ① 화면의 서버 메시지 목록에는 빈 구간이 없다.
 *  - anchor: 마지막으로 '페이지'로 받은 가장 새 메시지. 그 앞까지는 빈틈 없이 받았다는 기준점이다.
 *    전송·업로드 확인으로 한 건씩 들어온 메시지는 기준점으로 쓰지 않는다(그 사이에 놓친 메시지가 있을 수 있음).
 *  - 가득 찬 최근 페이지가 기준점보다 전부 뒤면 그 사이가 비어 있을 수 있으므로 목록을 그 페이지로 새로 시작하고
 *    세대(gen)를 올린다. 새로 시작하기 전에 출발한 이전 페이지 응답은 세대가 달라 버린다.
 *  - 최근 페이지 응답은 요청 순번(seq)으로 순서를 지킨다 — 더 늦게 출발한 응답이 이미 반영됐으면 앞 응답은 버린다
 *    (늦게 온 옛 페이지가 새로 시작한 목록 앞에 옛 구간을 다시 붙이지 않게).
 *  - 전송·업로드 확인 한 건은 빈틈 없는 목록에 넣지 않고 'sent' 로 목록 끝에 둔다. 최근 페이지가 같은 전송 키로
 *    가져오면 그때 편입된다(확인 행이 놓친 메시지 뒤에 바로 붙어 빈 구간을 가리지 않게).
 *    최근 페이지보다 오래된 확인 행은 서버 목록이 이미 갖고 있으므로(위로 올리면 받음) 뺀다.
 * 불변식 ② 내 메시지는 한 번만 보인다 — mergeMessages 가 전송 키로 임시 메시지를 서버 메시지로 바꾼다.
 * 불변식 ④ 화면이 최신이 아닐 수 있으면 그렇다고 보인다 — 최근 페이지 조회가 실패하면 stale.
 *  해제는 '마지막 실패보다 늦게 출발한' 조회가 성공했을 때만(failedSeq) — 먼저 출발한 옛 응답이 표시를 지우지 못하게.
 *  실시간 가입(처음·끊김 뒤)마다 전역 기준선(baseline)을 올린다 — 기준선보다 먼저 출발한 조회는 '최신 확인 불가'.
 *  아직 목록이 없는 방(첫 조회 진행 중)도 같은 기준선으로 판정된다(방별 무효화만으로는 빠짐: 8차 검토).
 *  실시간 연결 끊김 자체는 화면(page)이 구독 상태로 따로 표시한다(use-message-inserts onStatus).
 */
export interface Timeline {
  messages: Msg[];
  /** 페이지로 받은 가장 새 서버 메시지(빈틈 없음 기준점) — 아직 없으면 null */
  anchor: Msg | null;
  /** 목록을 새로 시작할 때마다 오른다 — 그 전에 출발한 이전 페이지 응답을 가려낸다 */
  gen: number;
  /** 더 이전 메시지가 있을 수 있는가 */
  hasMore: boolean;
  /** 반영된 최근 페이지 요청 중 가장 늦게 출발한 것의 순번 */
  latestSeq: number;
  /** 최근 페이지 조회가 실패해 화면이 최신이 아닐 수 있다 */
  stale: boolean;
  /** 실패한(또는 기준선에 걸린) 최근 페이지 요청 중 가장 늦은 순번 — 이보다 늦게 출발한 성공만 stale 을 푼다 */
  failedSeq: number;
  /** 이전 페이지 조회가 실패함 — 자동 재요청을 멈추고 '다시 시도'를 보인다 */
  olderFailed: boolean;
}

const EMPTY: Timeline = { messages: [], anchor: null, gen: 0, hasMore: false, latestSeq: 0, stale: false, failedSeq: 0, olderFailed: false };

function sortServer(page: Msg[]): Msg[] {
  return [...page].sort(compareServer);
}

function newer(a: Msg | null, b: Msg | null): Msg | null {
  if (!a) return b;
  if (!b) return a;
  return compareServer(a, b) >= 0 ? a : b;
}

/** 최근 페이지보다 오래된 확인 행(sent)은 뺀다 — 서버 목록 쪽에서 받는다 */
function dropStaleSent(list: Msg[], pageOldest: Msg | null): Msg[] {
  if (!pageOldest) return list;
  const next = list.filter((m) => !(m.status === 'sent' && compareServer(m, pageOldest) < 0));
  return next.length === list.length ? list : next;
}

/**
 * 최근 페이지(대화방 열기·실시간 새 메시지·화면 복귀) — seq 는 요청을 보낼 때 받은 순번,
 * baseline 은 지금의 전역 기준선(이보다 먼저 출발한 조회는 목록은 합치되 '최신'으로 확정하지 못한다)
 */
export function applyLatestPage(t: Timeline | undefined, rawPage: Msg[], pageSize: number, seq: number, baseline = 0): Timeline {
  const page = sortServer(rawPage);
  const pageNewest = page.length > 0 ? page[page.length - 1] : null;
  const full = page.length >= pageSize;
  const beforeBaseline = seq < baseline;
  if (!t) {
    return {
      ...EMPTY, messages: mergeMessages([], page), anchor: pageNewest, hasMore: full, latestSeq: seq,
      stale: beforeBaseline, failedSeq: beforeBaseline ? baseline : 0,
    };
  }
  // 처음 조회 전에 보낸 메시지로 목록이 먼저 생긴 경우(기준점 없음)도 아래 규칙이 맞게 처리한다:
  // 가득 찬 첫 페이지는 '새로 시작'(hasMore=true), 덜 찬 페이지는 대화 처음부터 다 받은 것(hasMore 그대로 false)
  if (seq <= t.latestSeq) return t; // 더 늦게 출발한 응답이 이미 반영됨 — 옛 응답은 버린다
  // 마지막 실패·기준선보다 먼저 출발한 응답은 목록만 합치고 표시를 풀지 못한다
  const stale = beforeBaseline || (t.stale && seq < t.failedSeq);
  const failedSeq = beforeBaseline ? Math.max(t.failedSeq, baseline) : t.failedSeq;
  // 가득 찬 페이지가 기준점과 겹치지 않음(또는 기준점이 아직 없음) → 사이가 비었을 수 있다. 새로 시작
  if (full && (!t.anchor || compareServer(page[0], t.anchor) > 0)) {
    const locals = dropStaleSent(t.messages.filter(isLocalMessage), page[0]);
    return { ...t, messages: mergeMessages(locals, page), anchor: pageNewest, gen: t.gen + 1, hasMore: true, latestSeq: seq, stale, failedSeq, olderFailed: false };
  }
  const messages = dropStaleSent(mergeMessages(t.messages, page), full ? page[0] : null);
  return { ...t, messages, anchor: newer(t.anchor, pageNewest), latestSeq: seq, stale, failedSeq };
}

/** 최근 페이지 조회 실패 — 그보다 늦게 출발한 조회가 이미 성공했으면 무시. 처음 열 때 실패해도 빈 목록 + stale */
export function markStale(t: Timeline | undefined, seq: number): Timeline {
  if (!t) return { ...EMPTY, stale: true, failedSeq: seq };
  if (seq <= t.latestSeq) return t;
  if (t.stale && seq <= t.failedSeq) return t;
  return { ...t, stale: true, failedSeq: Math.max(t.failedSeq, seq) };
}

/** 이전 페이지(위로 올림) — 요청을 보낼 때의 세대와 다르면(그사이 새로 시작함) 버린다 */
export function applyOlderPage(t: Timeline | undefined, rawPage: Msg[], pageSize: number, genAtRequest: number): Timeline | undefined {
  if (!t || t.gen !== genAtRequest) return t;
  return { ...t, messages: mergeMessages(t.messages, sortServer(rawPage)), hasMore: rawPage.length >= pageSize, olderFailed: false };
}

/** 이전 페이지 조회 실패(시간 초과 포함) — 같은 세대일 때만. 자동 재요청을 멈춘다 */
export function markOlderFailed(t: Timeline | undefined, genAtRequest: number): Timeline | undefined {
  if (!t || t.gen !== genAtRequest || t.olderFailed) return t;
  return { ...t, olderFailed: true };
}

/**
 * 전송·업로드가 저장됐다는 응답 — 같은 전송 키의 임시 행을 저장된 내용의 'sent' 로 바꾼다(목록 끝 그대로, 기준점 그대로).
 * 최근 페이지가 이미 그 메시지를 가져왔으면(서버 목록에 같은 id) 아무것도 하지 않는다.
 */
export function applySaved(t: Timeline | undefined, saved: Msg): Timeline | undefined {
  if (!t) return t;
  if (t.messages.some((m) => !isLocalMessage(m) && m.id === saved.id)) return t;
  const target = t.messages.find((m) => isLocalMessage(m) && m.clientKey && m.clientKey === saved.clientKey);
  const confirmed: Msg = { ...saved, status: 'sent', id: target ? target.id : saved.id };
  // 목록 끝 순서: 서버 목록 → 확인 행(서버 저장 시각 순) → 전송 중·실패(보낸 순서)
  const rest = t.messages.filter((m) => m !== target);
  const server = rest.filter((m) => !isLocalMessage(m));
  const sent = [...rest.filter((m) => m.status === 'sent'), confirmed].sort(compareServer);
  const pending = rest.filter((m) => m.status === 'sending' || m.status === 'failed');
  return { ...t, messages: [...server, ...sent, ...pending] };
}

/** 임시 메시지 추가(전송 중·업로드 중) */
export function addLocal(t: Timeline | undefined, local: Msg): Timeline {
  const base = t ?? EMPTY;
  return { ...base, messages: [...base.messages, local] };
}

/**
 * 임시 메시지 바꾸기·지우기 — 전송 중·실패인 것만. 이미 저장이 확인됐거나(sent) 서버 메시지로 바뀐 것은 건드리지 않는다
 * (저장된 메시지에 '실패'가 붙거나 지워지지 않게)
 */
export function patchLocal(t: Timeline | undefined, localId: string, patch: Partial<Msg> | null): Timeline | undefined {
  if (!t) return t;
  const target = t.messages.find((m) => m.id === localId && (m.status === 'sending' || m.status === 'failed'));
  if (!target) return t;
  const messages = patch === null
    ? t.messages.filter((m) => m !== target)
    : t.messages.map((m) => (m === target ? { ...m, ...patch } : m));
  return { ...t, messages };
}
