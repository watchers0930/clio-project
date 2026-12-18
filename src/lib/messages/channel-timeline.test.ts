import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Msg } from '@/components/messages/types';
import { addLocal, applyLatestPage, applyOlderPage, applySaved, markOlderFailed, markStale, patchLocal, type Timeline } from '@/lib/messages/channel-timeline';
import { localIdFor } from '@/lib/messages/message-list';

const P = 3; // 페이지 크기(시험용)
let seq = 0;
/** 요청을 보낸 순서대로 순번을 받는 최근 페이지 — 응답 순서를 섞을 때는 순번을 직접 준다 */
const latest = (t: Timeline | undefined, page: Msg[], s = ++seq) => applyLatestPage(t, page, P, s);
function msg(id: string, sec: number, extra: Partial<Msg> = {}): Msg {
  const createdAt = `2026-12-18T00:00:${String(sec).padStart(2, '0')}.000000+00:00`;
  return { id, sender: 'a', avatar: 'a', content: id, createdAt, time: '', isOwn: false, ...extra };
}
const ids = (t: Timeline | undefined) => (t?.messages ?? []).map((m) => m.id);

test('① 최근 페이지가 겹치면 합치고, 가득 찬 페이지가 기준점보다 전부 뒤면 새로 시작(세대 증가)', () => {
  let t = latest(undefined, [msg('a', 1), msg('b', 2), msg('c', 3)]);
  assert.deepEqual([ids(t), t.gen, t.hasMore], [['a', 'b', 'c'], 0, true]);
  t = latest(t, [msg('b', 2), msg('c', 3), msg('d', 4)]); // 겹침
  assert.deepEqual([ids(t), t.gen, t.anchor?.id], [['a', 'b', 'c', 'd'], 0, 'd']);
  t = latest(t, [msg('x', 10), msg('y', 11), msg('z', 12)]); // 사이 메시지 놓침
  assert.deepEqual([ids(t), t.gen, t.hasMore], [['x', 'y', 'z'], 1, true]);
});

test('① 새로 시작하기 전에 출발한 이전 페이지 응답은 버린다(빈 구간 재발 방지·hasMore 오염 방지)', () => {
  let t = latest(undefined, [msg('m', 20), msg('n', 21), msg('o', 22)]);
  const genAtRequest = t.gen; // 이전 페이지 요청 출발
  t = latest(t, [msg('x', 40), msg('y', 41), msg('z', 42)]); // 그사이 새로 시작
  const after = applyOlderPage(t, [msg('k', 18)], P, genAtRequest); // 늦게 온 이전 페이지(덜 참)
  assert.equal(after, t);
  assert.deepEqual([ids(after), after?.hasMore], [['x', 'y', 'z'], true]);
  const ok = applyOlderPage(t, [msg('w', 39)], P, t.gen); // 같은 세대면 붙이고 hasMore 를 정한다
  assert.deepEqual([ids(ok), ok?.hasMore], [['w', 'x', 'y', 'z'], false]);
});

test('① 늦게 도착한 옛 최근 페이지는 새로 시작한 목록에 옛 구간을 다시 붙이지 못한다', () => {
  let t = latest(undefined, [msg('m', 20), msg('n', 21), msg('o', 22)]);
  const sA = ++seq; // 조회 A 출발(응답 지연)
  const sB = ++seq; // 조회 B 출발
  t = latest(t, [msg('x', 40), msg('y', 41), msg('z', 42)], sB); // B 먼저 도착 — 새로 시작
  const late = latest(t, [msg('n', 21), msg('o', 22), msg('p', 23)], sA); // A 늦게 도착
  assert.equal(late, t);
  assert.deepEqual(ids(late), ['x', 'y', 'z']);
});

test('① 전송 확인 행은 빈틈 없는 목록 밖(끝)에 두고 기준점도 아니다 — 놓친 메시지는 다음 최근 페이지가 채운다', () => {
  const key = 'k0';
  let t = addLocal(latest(undefined, [msg('a', 1), msg('b', 2), msg('c', 3)]), msg(localIdFor(key), 59, { clientKey: key, status: 'sending', isOwn: true }));
  t = applySaved(t, msg('mine', 30, { isOwn: true, clientKey: key }))!; // 사이(4~29초) 메시지를 놓친 상태
  assert.equal(t.anchor?.id, 'c');
  assert.deepEqual(t.messages.map((m) => m.status ?? '-'), ['-', '-', '-', 'sent']);
  t = latest(t, [msg('p', 28), msg('q', 29), msg('mine', 30, { isOwn: true, clientKey: key })]);
  assert.deepEqual([ids(t), t.gen, t.messages.every((m) => !m.status)], [['p', 'q', 'mine'], 1, true]);
});

test('① 최근 페이지보다 오래된 확인 행은 뺀다(서버 목록 쪽에서 받음)', () => {
  let t = applySaved(latest(undefined, [msg('a', 1)]), msg('old', 5, { isOwn: true, clientKey: 'k9' }))!;
  t = latest(t, [msg('x', 10), msg('y', 11), msg('z', 12)]);
  assert.deepEqual(ids(t), ['x', 'y', 'z']);
});

test('② 실시간 재조회가 전송 응답보다 먼저 와도 하나만 보이고, 늦게 온 응답·실패 응답은 아무것도 바꾸지 않는다', () => {
  const key = 'k1';
  const local = msg(localIdFor(key), 59, { clientKey: key, status: 'sending', isOwn: true });
  let t = addLocal(latest(undefined, [msg('a', 1)]), local);
  t = latest(t, [msg('a', 1), msg('srv', 5, { clientKey: key, isOwn: true })]);
  assert.deepEqual(ids(t), ['a', 'srv']);
  assert.equal(patchLocal(t, local.id, { status: 'failed' }), t);
  assert.equal(applySaved(t, msg('srv', 5, { clientKey: key, isOwn: true })), t);
});

test('② 저장 확인된(sent) 메시지는 실패로 바뀌거나 지워지지 않는다', () => {
  const key = 'k3';
  const local = msg(localIdFor(key), 59, { clientKey: key, status: 'sending', isOwn: true });
  let t = addLocal(latest(undefined, [msg('a', 1)]), local);
  t = applySaved(t, msg('srv', 5, { clientKey: key, isOwn: true }))!;
  assert.equal(patchLocal(t, local.id, { status: 'failed' }), t);
  assert.equal(patchLocal(t, local.id, null), t);
});

test('② 새로 시작해도 아직 저장 전인 내 메시지(실패)는 남는다', () => {
  const failed = msg(localIdFor('k2'), 59, { clientKey: 'k2', status: 'failed', isOwn: true });
  let t = addLocal(latest(undefined, [msg('a', 1), msg('b', 2), msg('c', 3)]), failed);
  t = latest(t, [msg('x', 10), msg('y', 11), msg('z', 12)]);
  assert.deepEqual(ids(t), ['x', 'y', 'z', failed.id]);
});

test('① 빈 대화방에서 시작했는데 가득 찬 페이지가 오면 새로 시작(위로 올려 이전을 받을 수 있게)', () => {
  let t = latest(undefined, []);
  assert.equal(t.hasMore, false);
  t = latest(t, [msg('x', 10), msg('y', 11), msg('z', 12)]);
  assert.deepEqual([t.hasMore, t.gen], [true, 1]);
});

test('④ 최근 페이지 조회가 실패하면 최신 아님 표시, 성공하면 해제 — 더 늦게 출발한 조회가 이미 성공했으면 실패는 무시', () => {
  let t = latest(undefined, [msg('a', 1)]);
  const sOld = ++seq;
  t = latest(t, [msg('a', 1), msg('b', 2)]); // 더 늦게 출발한 조회 성공
  assert.equal(markStale(t, sOld), t); // 앞서 출발한 조회의 실패는 무시
  t = markStale(t, ++seq);
  assert.equal(t.stale, true);
  t = latest(t, [msg('a', 1), msg('b', 2)]);
  assert.equal(t.stale, false);
  // 처음 열 때 실패해도 빈 목록 + 최신 아님
  assert.deepEqual([markStale(undefined, ++seq).stale, markStale(undefined, seq).messages.length], [true, 0]);
});

test('② 확인 행이 여러 개면 서버 저장 순서대로, 전송 중·실패는 그 뒤에 보낸 순서대로', () => {
  const l1 = msg(localIdFor('q1'), 50, { clientKey: 'q1', status: 'sending', isOwn: true });
  const l2 = msg(localIdFor('q2'), 51, { clientKey: 'q2', status: 'sending', isOwn: true });
  const l3 = msg(localIdFor('q3'), 52, { clientKey: 'q3', status: 'failed', isOwn: true });
  let t = addLocal(addLocal(addLocal(latest(undefined, [msg('a', 1)]), l1), l2), l3);
  // 응답 도착 순서(s1 먼저)와 서버 저장 순서(s2 가 더 이른 시각)가 다르다
  t = applySaved(t, msg('s1', 9, { clientKey: 'q1', isOwn: true }))!;
  t = applySaved(t, msg('s2', 7, { clientKey: 'q2', isOwn: true }))!;
  assert.deepEqual(ids(t), ['a', l2.id, l1.id, l3.id]);
  assert.deepEqual(t.messages.map((m) => m.status ?? '-'), ['-', 'sent', 'sent', 'failed']);
});

test('④ 늦게 출발한 조회가 실패한 뒤 먼저 출발한 조회가 성공해도 표시는 남는다(목록은 합침)', () => {
  let t = latest(undefined, [msg('a', 1)]);
  const sA = ++seq; // 조회 A 출발
  const sB = ++seq; // 조회 B 출발(뒤에 온 메시지까지 볼 수 있음)
  t = markStale(t, sB); // B 실패
  t = latest(t, [msg('a', 1), msg('b', 2)], sA); // A 성공(옛 결과)
  assert.deepEqual([ids(t), t.stale], [['a', 'b'], true]);
  t = latest(t, [msg('a', 1), msg('b', 2), msg('c', 3)]); // 실패 뒤에 출발한 조회 성공 → 해제
  assert.equal(t.stale, false);
});

test('④ 재연결 무효화(새 순번 예약) 뒤에는 방마다 그 뒤에 출발한 조회만 표시를 푼다 — 방을 바꿔도 같은 규칙', () => {
  let a = latest(undefined, [msg('a1', 1)]);
  let b = latest(undefined, [msg('b1', 1)]);
  const sBefore = ++seq; // 재연결 전에 출발해 멈춰 있던 B 조회
  const reserved = ++seq; // 재연결 — 모든 방 무효화
  a = markStale(a, reserved);
  b = markStale(b, reserved);
  assert.deepEqual([a.stale, b.stale], [true, true]);
  a = latest(a, [msg('a1', 1), msg('a2', 2)]); // A 다시 받음(예약 뒤 출발) → A 만 풀림
  assert.deepEqual([a.stale, b.stale], [false, true]);
  b = latest(b, [msg('b1', 1)], sBefore); // 예약 전에 출발한 B 조회가 늦게 성공 → 풀리지 않음
  assert.equal(b.stale, true);
  b = latest(b, [msg('b1', 1), msg('b2', 2)]); // B 를 열어 새로 받음 → 풀림
  assert.equal(b.stale, false);
});

test('④ 전역 기준선: 아직 목록이 없는 방의 첫 조회도 기준선보다 먼저 출발했으면 최신으로 확정하지 않는다', () => {
  const sFirst = ++seq; // 방을 열며 첫 조회 출발(응답 지연)
  const baseline = ++seq; // 그사이 가입(처음 또는 재연결) — 기준선
  let t = applyLatestPage(undefined, [msg('a', 1)], P, sFirst, baseline);
  assert.deepEqual([ids(t), t.stale], [['a'], true]);
  t = applyLatestPage(t, [msg('a', 1), msg('b', 2)], P, ++seq, baseline); // 가입 뒤 출발한 조회 → 확정
  assert.deepEqual([ids(t), t.stale], [['a', 'b'], false]);
  // 이미 목록이 있는 방도 같다
  let u = latest(undefined, [msg('x', 1)]);
  const sOld = ++seq;
  const b2 = ++seq;
  u = applyLatestPage(u, [msg('x', 1), msg('y', 2)], P, sOld, b2);
  assert.equal(u.stale, true);
});

test('① (회귀 고정) 첫 조회 전에 보낸 메시지가 있어도 가득 찬 첫 페이지면 이전 메시지를 더 불러올 수 있다', () => {
  const key = 'k7';
  let t: Timeline | undefined = addLocal(undefined, msg(localIdFor(key), 59, { clientKey: key, status: 'sending', isOwn: true }));
  t = latest(t, [msg('a', 1), msg('b', 2), msg('c', 3)]);
  assert.deepEqual([ids(t), t.hasMore], [['a', 'b', 'c', localIdFor(key)], true]);
});

test('MED 이전 페이지 실패는 같은 세대일 때만 표시, 성공하거나 새로 시작하면 해제', () => {
  let t = latest(undefined, [msg('m', 20), msg('n', 21), msg('o', 22)]);
  const g = t.gen;
  t = markOlderFailed(t, g)!;
  assert.equal(t.olderFailed, true);
  assert.equal(applyOlderPage(t, [msg('l', 19)], P, g)?.olderFailed, false);
  const restarted = latest(t, [msg('x', 40), msg('y', 41), msg('z', 42)]);
  assert.deepEqual([restarted.olderFailed, markOlderFailed(restarted, g)], [false, restarted]);
});
