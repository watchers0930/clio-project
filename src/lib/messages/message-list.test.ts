import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Msg } from '@/components/messages/types';
import { localIdFor, mergeMessages, messageDayKey, messageDayLabel, newClientKey, oldestServerMessage } from '@/lib/messages/message-list';
import { beforeCursorFilter, parseBeforeCursor, validateMessageContent } from '@/lib/messages/message-cursor';

function msg(id: string, createdAt: string, content = id): Msg {
  return { id, sender: 'a', avatar: 'a', content, createdAt, time: '', isOwn: false };
}
const ids = (list: Msg[]) => list.map((m) => m.id);

test('합치기: 이전 페이지를 붙인 뒤에도 실시간 최근 페이지의 새 메시지가 들어간다(옛 결함 회귀)', () => {
  const older = Array.from({ length: 50 }, (_, i) => msg(`o${String(i).padStart(2, '0')}`, `2026-12-01T00:00:${String(i).padStart(2, '0')}.000000+00:00`));
  const latest = Array.from({ length: 50 }, (_, i) => msg(`n${String(i).padStart(2, '0')}`, `2026-12-02T00:00:${String(i).padStart(2, '0')}.000000+00:00`));
  let list = mergeMessages([], latest);
  list = mergeMessages(list, older); // 100개
  const refreshed = [...latest.slice(1), msg('new', '2026-12-03T00:00:00.000000+00:00')]; // 최근 50개 다시 받음
  list = mergeMessages(list, refreshed);
  assert.equal(list.length, 101);
  assert.equal(list[list.length - 1].id, 'new');
  assert.equal(list[0].id, 'o00');
});

test('합치기: 순서 무관·같은 id 는 하나, 같은 시각이면 id 순', () => {
  const t = '2026-12-01T00:00:00.000001+00:00';
  const a = mergeMessages([msg('b', t)], [msg('a', t), msg('c', '2026-11-30T00:00:00+00:00'), msg('b', t)]);
  assert.deepEqual(ids(a), ['c', 'a', 'b']);
});

test('합치기: 전송 중·실패 메시지는 서버 메시지 뒤에 그대로 남는다', () => {
  const key = newClientKey();
  const local = { ...msg(localIdFor(key), '2099-01-01T00:00:00Z'), clientKey: key, status: 'failed' as const };
  const list = mergeMessages([msg('a', '2026-12-01T00:00:00+00:00'), local], [msg('b', '2026-12-02T00:00:00+00:00')]);
  assert.deepEqual(ids(list), ['a', 'b', local.id]);
  assert.equal(oldestServerMessage([local, ...list])?.id, 'a');
});

test('합치기: 같은 전송 키의 서버 메시지가 오면 임시 메시지를 대체(하나만 남음), 남의 같은 키는 무관', () => {
  const key = newClientKey();
  const local = { ...msg(localIdFor(key), '2099-01-01T00:00:00Z', '안녕'), clientKey: key, status: 'sending' as const };
  const saved = { ...msg('srv1', '2026-12-02T00:00:00+00:00', '안녕'), clientKey: key };
  const list = mergeMessages([msg('a', '2026-12-01T00:00:00+00:00'), local], [saved]);
  assert.deepEqual(ids(list), ['a', 'srv1']);
  assert.equal(list[1].status, undefined);
  const other = mergeMessages([local], [{ ...msg('srv2', '2026-12-02T00:00:00+00:00'), clientKey: null }]);
  assert.deepEqual(ids(other), ['srv2', local.id]);
});

test('합치기: 바뀐 게 없으면 같은 배열(다시 그리기 생략)', () => {
  const list = [msg('a', '2026-12-01T00:00:00+00:00')];
  assert.equal(mergeMessages(list, [msg('a', '2026-12-01T00:00:00+00:00')]), list);
  assert.equal(mergeMessages(list, []), list);
});

test('날짜 구분선: 한국 시간 기준(UTC 15시 = 다음날)', () => {
  assert.equal(messageDayKey('2026-12-17T14:59:59+00:00'), '2026-12-17');
  assert.equal(messageDayKey('2026-12-17T15:00:00+00:00'), '2026-12-18');
  assert.equal(messageDayLabel('2026-12-18T01:00:00+00:00'), '2026년 12월 18일 (금)');
});

test('이전 페이지 기준점: DB 시각 형식만 통과, 필터 주입 차단', () => {
  const id = '1b2c3d4e-0000-4000-8000-000000000000';
  assert.equal(parseBeforeCursor(null, null), null);
  assert.deepEqual(parseBeforeCursor('2026-12-18T01:02:03.123456+00:00', id), { createdAt: '2026-12-18T01:02:03.123456+00:00', id });
  assert.deepEqual(parseBeforeCursor('2026-12-18T01:02:03Z', null), { createdAt: '2026-12-18T01:02:03Z', id: null });
  assert.equal(parseBeforeCursor('2026-12-18T01:02:03Z",id.gt.0', id), 'invalid');
  assert.equal(parseBeforeCursor('2026-12-18T01:02:03Z', 'x),or(id.gt.0'), 'invalid');
  assert.equal(parseBeforeCursor(null, id), 'invalid');
  assert.equal(parseBeforeCursor('2026-13-45T99:99:99Z', null), 'invalid');
  assert.equal(
    beforeCursorFilter({ createdAt: '2026-12-18T01:02:03Z', id }),
    `created_at.lt."2026-12-18T01:02:03Z",and(created_at.eq."2026-12-18T01:02:03Z",id.lt.${id})`,
  );
});

test('메시지 내용: 빈 글·4,000자 초과 거절, 앞뒤 공백 정리·줄바꿈 유지', () => {
  assert.equal(validateMessageContent('   ').ok, false);
  assert.equal(validateMessageContent(123).ok, false);
  assert.equal(validateMessageContent('가'.repeat(4001)).ok, false);
  assert.deepEqual(validateMessageContent('가'.repeat(4000)), { ok: true, content: '가'.repeat(4000) });
  assert.deepEqual(validateMessageContent('  첫 줄\n둘째 줄  '), { ok: true, content: '첫 줄\n둘째 줄' });
});
