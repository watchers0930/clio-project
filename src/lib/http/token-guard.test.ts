import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withPersonalToken } from './token-guard';
import { hashToken } from '@/lib/tokens/personal-tokens';
const token = 'clio_pat_' + 'a'.repeat(43);
const request = () => new Request('https://test/api/mcp', { headers: { authorization: `Bearer ${token}` } });
function fake(options: { active?: boolean; scopes?: string[]; used?: string | null; missing?: boolean; broken?: boolean } = {}) {
  const calls: unknown[][] = [];
  const admin = { from(table: string) {
    calls.push(['from', table]);
    const q = {
      select(...args: unknown[]) { calls.push(['select', ...args]); return q; },
      eq(...args: unknown[]) { calls.push(['eq', ...args]); return q; },
      is(...args: unknown[]) { calls.push(['is', ...args]); return q; },
      gt(...args: unknown[]) { calls.push(['gt', ...args]); return q; },
      or(...args: unknown[]) { calls.push(['or', ...args]); return q; },
      update(...args: unknown[]) { calls.push(['update', ...args]); return q; },
      async maybeSingle() { return { error: options.broken ? { code: 'XX000' } : null, data: table === 'users'
        ? { is_active: options.active ?? true } : options.missing ? null
          : { id: 'token-id', user_id: 'owner', scopes: options.scopes ?? ['autolog:write'], last_used_at: options.used ?? null } }; },
      then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve({ error: null })); },
    }; return q;
  } } as unknown as SupabaseClient;
  return { calls, load: () => admin };
}
test('missing and malformed tokens return JSON-RPC 401 and Bearer challenge without DB calls', async () => {
  for (const value of ['', 'Bearer forged', `Basic ${token}`]) {
    const mock = fake();
    const result = await withPersonalToken(new Request('https://test/api/mcp', { headers: { authorization: value } }), 'autolog:write', mock.load);
    assert.equal(result.error?.status, 401);
    assert.equal(result.error?.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
    assert.equal((await result.error!.json()).jsonrpc, '2.0');
    assert.equal(mock.calls.length, 0);
  }
});
test('only hashed token lookup, unrevoked and future expiry filters; throttle last-used writes', async () => {
  const mock = fake({ used: new Date().toISOString() });
  const result = await withPersonalToken(request(), 'autolog:write', mock.load);
  assert.equal(result.userId, 'owner'); assert.equal(result.tokenId, 'token-id');
  assert.ok(mock.calls.some(c => c[0] === 'eq' && c[1] === 'token_hash' && c[2] === hashToken(token)));
  assert.ok(mock.calls.some(c => c[0] === 'is' && c[1] === 'revoked_at' && c[2] === null));
  assert.ok(mock.calls.some(c => c[0] === 'gt' && c[1] === 'expires_at'));
  assert.ok(!mock.calls.some(c => c[0] === 'update'));
  const old = fake(); await withPersonalToken(request(), 'autolog:write', old.load);
  assert.ok(old.calls.some(c => c[0] === 'update'));
});
test('revoked/expired, inactive, insufficient scope and database outages fail closed', async () => {
  for (const [options, status] of [[{ missing: true },401],[{ active: false },403],[{ scopes: [] },403],[{ broken: true },503]] as const) {
    const mock = fake(options as Parameters<typeof fake>[0]);
    assert.equal((await withPersonalToken(request(), 'autolog:write', mock.load)).error?.status, status);
    assert.ok(!mock.calls.some(c => c[0] === 'update'));
  }
});
