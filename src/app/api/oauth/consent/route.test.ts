import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transpileModule, ModuleKind } from 'typescript';
import { NextRequest } from 'next/server';
import * as helper from '@/lib/api-helper';
import * as csrf from '@/lib/csrf';
import * as errors from '@/lib/http/api-error';
import * as origins from '@/lib/http/mutation-origins';
import * as codes from '@/lib/http/csrf-codes';
import * as bounded from '@/lib/http/bounded-body';
import * as consent from '@/lib/oauth/consent-input';

// Evaluate only these two modules with explicit dependencies. The real mutation guard,
// Origin policy, session-bound CSRF and streaming body limit run unchanged.
function load(path: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText;
  const exports: Record<string, unknown> = {};
  new Function('require', 'exports', compiled)((name: string) => {
    assert.ok(name in dependencies, `unexpected import ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}
test('consent route enforces Origin/CSRF before body reads and validates bounded JSON/action', async t => {
  const previous = process.env.CSRF_SECRET;
  process.env.CSRF_SECRET = 'test-only-csrf-key';
  t.after(() => { if (previous === undefined) delete process.env.CSRF_SECRET; else process.env.CSRF_SECRET = previous; });
  let decisions = 0;
  const query = { select() { return query; }, eq() { return query; }, maybeSingle: async () => ({ data: { is_active: true }, error: null }) };
  const supabase = { from: () => query, auth: { getClaims: async () => ({ data: { claims: { session_id: 'session' } }, error: null }) } };
  const guard = load('../../../../lib/http/mutation-guard.ts', {
    'next/server': await import('next/server'), 'node:crypto': await import('node:crypto'),
    '@/lib/api-helper': { ...helper, withAuth: async () => ({ error: null, userId: 'owner', supabase }) },
    '@/lib/supabase/admin': { createAdminSupabaseClient: () => ({}) },
    '@/lib/csrf': csrf, './api-error': errors, './mutation-origins': origins, './csrf-codes': codes,
  });
  const route = load('./route.ts', {
    '@/lib/http/mutation-guard': guard, '@/lib/http/bounded-body': bounded,
    '@/lib/http/api-error': errors, '@/lib/api-helper': helper,
    // 실제 서비스처럼 형식 검증은 decideConsent 안(consentInput)에서 — 라우트는 본문만 읽는다(G4)
    '@/lib/oauth/consent-service': { decideConsent: async (_s: unknown, _u: string, input: Record<string, unknown>) => { const valid = consent.consentInput(input); decisions++; return { action: valid.action, redirect_url: 'https://app.test/cb' }; } },
  });
  const post = route.POST as (request: NextRequest) => Promise<Response>;
  const valid = csrf.issueCsrfToken('owner', 'session').token;
  const req = (headers: Record<string, string>, body = '{"authorization_id":"a","action":"approve"}') => new NextRequest('https://clioai.vercel.app/api/oauth/consent', { method: 'POST', headers, body });
  const rejectedHeaders: Record<string, string>[] = [{}, { origin: 'https://evil.test', 'x-csrf-token': valid }, { origin: 'https://clioai.vercel.app' }, { origin: 'https://clioai.vercel.app', 'x-csrf-token': 'forged' }, { origin: 'https://clioai.vercel.app', 'x-csrf-token': csrf.issueCsrfToken('owner', 'other-session').token }];
  for (const headers of rejectedHeaders) {
    const request = req(headers); const response = await post(request);
    assert.equal(response.status, 403); assert.equal(request.bodyUsed, false);
  }
  assert.equal(decisions, 0);
  const headers = { origin: 'https://clioai.vercel.app', 'x-csrf-token': valid };
  for (const body of ['{', '[]', 'null', '{"authorization_id":"a","action":"bad"}', '{"authorization_id":"../x","action":"approve"}']) {
    const response = await post(req(headers, body));
    assert.equal(response.status, 400); assert.equal((await response.json()).code, 'invalid_request');
  }
  assert.equal((await post(req(headers, 'x'.repeat(4097)))).status, 413);
  const response = await post(req(headers)); assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: { action: 'approve', redirect_url: 'https://app.test/cb' } });
  assert.equal(decisions, 1);
});
