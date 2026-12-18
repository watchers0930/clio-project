import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLink } from '@/lib/messages/realtime-link';

test('④ 가입되면(처음이든 끊김 뒤든) 기준선을 올리고 다시 받는다, 연결된 뒤 중복 신호는 무시', () => {
  assert.deepEqual(nextLink('pending', { type: 'subscribed' }), { phase: 'live', action: 'invalidate-and-refresh' });
  assert.deepEqual(nextLink('live', { type: 'lost' }), { phase: 'lost', action: null });
  assert.deepEqual(nextLink('lost', { type: 'subscribed' }), { phase: 'live', action: 'invalidate-and-refresh' });
  assert.deepEqual(nextLink('live', { type: 'subscribed' }), { phase: 'live', action: null });
});

test('④ 처음 열고 가입이 안 되면 시간 초과로 끊김, 이미 연결된 뒤의 시간 초과는 무시', () => {
  assert.equal(nextLink('pending', { type: 'pending-timeout' }).phase, 'lost');
  assert.equal(nextLink('live', { type: 'pending-timeout' }).phase, 'live');
});
