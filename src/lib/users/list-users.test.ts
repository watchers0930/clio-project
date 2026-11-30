import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '@/lib/http/api-error';
import { listUsers, parseListUsersQuery } from './list-users';

test('includeInactive accepts only a single literal 1', () => {
  assert.equal(parseListUsersQuery(new URLSearchParams()).includeInactive, false);
  assert.equal(parseListUsersQuery(new URLSearchParams('includeInactive=1')).includeInactive, true);
  for (const flag of ['true','0','false','','2']) assert.throws(() => parseListUsersQuery(new URLSearchParams({ includeInactive: flag })), (e: unknown) => e instanceof ApiError && e.status === 400);
  assert.throws(() => parseListUsersQuery(new URLSearchParams('includeInactive=1&includeInactive=1')));
});
function client(actor: { role: string; is_active: boolean } | null) {
  const filters: unknown[][] = [];
  const selects: string[] = [];
  const query = {
    select(cols?: string) { if (cols) selects.push(cols); return this; }, order() { return this; },
    eq(...args: unknown[]) { filters.push(args); return this; },
    async maybeSingle() { return { data: actor, error: null }; },
    then(resolve: (result: unknown) => unknown) { return Promise.resolve(resolve({ data: [], error: null })); },
  };
  return { admin: { from: () => query } as unknown as SupabaseClient, filters, selects };
}
test('default list applies active filter, including for administrators', async () => {
  const { admin, filters } = client({ role: 'admin', is_active: true });
  await listUsers(admin, 'actor', { includeInactive: false }, () => admin);
  assert.deepEqual(filters, [['id', 'actor'], ['is_active', true]]);
});
test('only active admins can include inactive rows', async () => {
  for (const actor of [null, { role: 'manager', is_active: true }, { role: 'user', is_active: true }, { role: 'admin', is_active: false }]) {
    const { admin } = client(actor);
    await assert.rejects(listUsers(admin, 'actor', { includeInactive: true }, () => admin), (e: unknown) => e instanceof ApiError && e.status === 403);
  }
  const { admin, filters } = client({ role: 'admin', is_active: true });
  await listUsers(admin, 'actor', { includeInactive: true }, () => admin);
  assert.deepEqual(filters, [['id', 'actor']]);
});


test('개인정보 칼럼(전화·주소·주민번호·입사일)은 활성 관리자 목록에만, 비관리자는 세션으로 기본 칼럼만', async () => {
  for (const actor of [{ role: 'user', is_active: true }, { role: 'manager', is_active: true }, { role: 'admin', is_active: false }]) {
    const session = client(actor);
    let serviceUsed = false;
    await listUsers(session.admin, 'actor', { includeInactive: false }, () => { serviceUsed = true; return session.admin; });
    const listSelect = session.selects[session.selects.length - 1];
    assert.ok(!/phone|address|resident_no|hire_date|lock_hash/.test(listSelect), `${actor.role} 목록에 개인정보 칼럼`);
    assert.equal(serviceUsed, false, '비관리자는 서버 권한으로 읽지 않는다');
  }
  const session = client({ role: 'admin', is_active: true });
  const service = client({ role: 'admin', is_active: true });
  await listUsers(session.admin, 'actor', { includeInactive: false }, () => service.admin);
  assert.match(service.selects[0], /phone/);
  assert.ok(!/lock_hash/.test(service.selects[0]), '잠금 해시는 관리자에게도 보내지 않는다');
});
