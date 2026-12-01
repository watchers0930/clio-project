import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transpileModule, ModuleKind } from 'typescript';
import { NextRequest, NextResponse } from 'next/server';
import * as redirect from './safe-redirect';

test('proxy keeps the full consent query for missing config, anonymous and timed-out sessions', async () => {
  const source = readFileSync(new URL('../../proxy.ts', import.meta.url), 'utf8');
  const compiled = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText;
  const response = NextResponse.next();
  response.cookies.set('refreshed', 'session');
  for (const session of [null, { user: null, response }]) {
    const dependencies: Record<string, unknown> = {
      'next/server': { NextResponse }, '@/lib/auth/safe-redirect': redirect,
      '@/lib/supabase/middleware': { updateSession: async () => session },
    };
    const exports: { proxy?: (request: NextRequest) => Promise<NextResponse> } = {};
    new Function('require', 'exports', compiled)((name: string) => {
      assert.ok(name in dependencies); return dependencies[name];
    }, exports);
    const path = '/oauth/consent?authorization_id=A&state=x%2By&redirect=%2Fdashboard';
    const result = await exports.proxy!(new NextRequest('https://clio.test' + path));
    const location = new URL(result.headers.get('location')!);
    assert.equal(location.pathname, '/login');
    assert.deepEqual([...location.searchParams.keys()], ['redirect']);
    assert.equal(redirect.resolvePostLoginPath(location.searchParams.get('redirect')), path);
    if (session) assert.equal(result.cookies.get('refreshed')?.value, 'session');
    assert.equal((await exports.proxy!(new NextRequest('https://clio.test/.well-known/oauth-protected-resource/api/mcp'))).status, 200);
  }
});
