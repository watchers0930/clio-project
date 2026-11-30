import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { requireAccountUnlock } from './account-unlock';

const request = { cookies: { get: () => undefined } } as unknown as NextRequest;
const session = {} as SupabaseClient;
const admin = (result: { data: unknown; error: unknown }) => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }),
}) as unknown as SupabaseClient;

test('잠금 해시 조회가 실패하면 잠금을 풀지 않는다(fail-closed, 423)', async () => {
  const res = await requireAccountUnlock(session, request, 'user', admin({ data: null, error: { message: 'permission denied for column account_lock_hash' } }));
  assert.equal(res?.status, 423);
  const missing = await requireAccountUnlock(session, request, 'user', admin({ data: null, error: null }));
  assert.equal(missing?.status, 423, '사용자 행을 못 찾아도 잠금 유지');
});

test('잠금 미설정이면 통과, 설정돼 있고 해제 쿠키가 없으면 423', async () => {
  assert.equal(await requireAccountUnlock(session, request, 'user', admin({ data: { account_lock_hash: null }, error: null })), null);
  const locked = await requireAccountUnlock(session, request, 'user', admin({ data: { account_lock_hash: '$2a$10$hash' }, error: null }));
  assert.equal(locked?.status, 423);
});
