import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadConsentState, decideConsent } from './consent-service';
import { assertSafeOAuthRedirect } from './consent-input';
const details = { authorization_id: 'request-1', client: { id: 'client', name: 'App', uri: 'https://app.test' }, user: { id: 'owner', email: 'owner@test' }, redirect_uri: 'https://app.test/callback', scope: 'openid email' };
function fixture(options: { active?: boolean; dbError?: boolean; sdkStatus?: number; otherUser?: boolean; processed?: boolean; redirect?: string; approvalError?: boolean } = {}) {
  const calls: string[] = [];
  const supabase = {
    from(table: string) {
      calls.push(table);
      const q = { select() { return q; }, eq() { return q; }, async maybeSingle() { return { data: { is_active: options.active ?? true }, error: options.dbError ? {} : null }; } };
      return q;
    },
    auth: { oauth: {
      async getAuthorizationDetails() { calls.push('details'); return { data: options.processed ? { redirect_url: options.redirect ?? 'https://app.test/callback?code=secret' } : { ...details, user: options.otherUser ? { id: 'other' } : details.user }, error: options.sdkStatus ? { status: options.sdkStatus } : null }; },
      async approveAuthorization(_id: string, opts: object) { calls.push('approve'); assert.deepEqual(opts, { skipBrowserRedirect: true }); return { data: { redirect_url: options.redirect ?? 'https://app.test/callback?code=secret' }, error: options.approvalError ? { status: 500 } : null }; },
      async denyAuthorization(_id: string, opts: object) { calls.push('deny'); assert.deepEqual(opts, { skipBrowserRedirect: true }); return { data: { redirect_url: options.redirect ?? 'https://app.test/callback?error=access_denied' }, error: null }; },
    } },
  } as unknown as SupabaseClient;
  return { calls, supabase };
}
const input = { authorization_id: 'request-1', action: 'approve' as const };
test('view: details, processed, unsafe redirect, inactive, database/SDK failures and ownership', async () => {
  const f = fixture(); const state = await loadConsentState(f.supabase, 'owner', 'request-1');
  assert.equal(state.kind, 'consent');
  if (state.kind === 'consent') assert.deepEqual(state.view.scopes, ['openid', 'email']);
  for (const [opts, expected] of [[{ processed: true }, 'already_approved'], [{ processed: true, redirect: 'javascript:alert(1)' }, 'unsafe_redirect'], [{ active: false }, 'forbidden'], [{ otherUser: true }, 'forbidden'], [{ dbError: true }, 'unavailable'], [{ sdkStatus: 404 }, 'not_found'], [{ sdkStatus: 401 }, 'forbidden'], [{ sdkStatus: 500 }, 'unavailable']] as const) {
    const mock = fixture(opts); const result = await loadConsentState(mock.supabase, 'owner', 'request-1');
    assert.equal(result.kind === 'error' ? result.code : result.kind, expected);
  }
});
test('invalid IDs including duplicates never access SDK or database', async () => {
  for (const id of [undefined, ['a', 'b'], '../path', 'a%2fb', '', 'a'.repeat(129)]) {
    const f = fixture(); const result = await loadConsentState(f.supabase, 'owner', id);
    assert.equal(result.kind === 'error' && result.code, 'invalid_request'); assert.deepEqual(f.calls, []);
  }
});
test('approve/deny call only the Supabase consent SDK — no separate grant table (B안)', async () => {
  const f = fixture();
  assert.equal((await decideConsent(f.supabase, 'owner', input)).action, 'approve');
  assert.deepEqual(f.calls, ['details', 'approve']);
  const deny = fixture(); await decideConsent(deny.supabase, 'owner', { ...input, action: 'deny' });
  assert.deepEqual(deny.calls, ['details', 'deny']);
});
test('repeated/foreign/unsafe/invalid requests fail closed', async () => {
  for (const [opts, status, code] of [[{ processed: true }, 409, 'already_processed'], [{ otherUser: true }, 403, 'forbidden'], [{ redirect: 'https://evil.test/callback' }, 502, 'unsafe_redirect'], [{ redirect: 'http://app.test/callback' }, 502, 'unsafe_redirect'], [{ approvalError: true }, 503, 'unavailable']] as const) {
    const f = fixture(opts);
    await assert.rejects(decideConsent(f.supabase, 'owner', input), { status, extra: { code } });
    if ('processed' in opts || 'otherUser' in opts) assert.ok(!f.calls.includes('approve'));
  }
});
test('invalid decision input is rejected before any SDK call (route no longer pre-validates, G4)', async () => {
  for (const bad of [{}, { authorization_id: '../x', action: 'approve' }, { authorization_id: 'request-1', action: 'grant' }]) {
    const f = fixture();
    await assert.rejects(decideConsent(f.supabase, 'owner', bad), { status: 400, extra: { code: 'invalid_request' } });
    assert.deepEqual(f.calls, []);
  }
});
test('redirect comparison uses exact origin/path; only loopback permits plain HTTP', () => {
  assert.equal(assertSafeOAuthRedirect('http://localhost:3333/cb?code=x', 'http://localhost:3333/cb'), 'http://localhost:3333/cb?code=x');
  for (const value of ['http://evil.test/cb', 'https://user:pass@app.test/callback', 'https://app.test/callback/other', 'https://app.test:444/callback', 'javascript:alert(1)']) {
    assert.throws(() => assertSafeOAuthRedirect(value, details.redirect_uri), { status: 502 });
  }
});
