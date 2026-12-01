import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withOAuthToken } from './oauth-token-guard';
import { ApiError } from './api-error';
function deps(options: { missing?: boolean; inactive?: boolean; broken?: boolean } = {}) {
  const calls: unknown[][] = [];
  const admin = { from(table: string) {
    calls.push(['from', table]);
    const q = {
      select(...args: unknown[]) { calls.push(['select', ...args]); return q; },
      eq(...args: unknown[]) { calls.push(['eq', ...args]); return q; },
      async maybeSingle() {
        return { data: options.missing ? null : { is_active: !options.inactive }, error: options.broken ? {} : null };
      },
    }; return q;
  } } as unknown as SupabaseClient;
  return { calls, verify: async () => ({ sub: 'owner', clientId: 'client', exp: 2000, iat: 1000 }), loadAdmin: () => admin };
}
test('OAuth token: one projected users lookup by sub, never touches PAT or a grant table', async () => {
  const mock = deps(); const result = await withOAuthToken('signed', mock);
  assert.equal(result.userId, 'owner');
  assert.deepEqual(mock.calls, [['from', 'users'], ['select', 'is_active'], ['eq', 'id', 'owner']]);
});
test('inactive/missing user → 403, DB error → 503', async () => {
  for (const [options, status] of [[{ missing: true }, 403], [{ inactive: true }, 403], [{ broken: true }, 503]] as const) {
    const result = await withOAuthToken('signed', deps(options)); assert.equal(result.error?.status, status);
  }
});
test('invalid signatures return JSON-RPC 401 without loading the database', async () => {
  const result = await withOAuthToken('bad', { verify: async () => { throw new ApiError('invalid', 401); }, loadAdmin: () => { throw new Error('must not load'); } });
  assert.equal(result.error?.status, 401);
  assert.equal((await result.error!.json()).error.code, -32001);
});
