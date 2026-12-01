import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextResponse } from 'next/server';
import { withMcpAuth } from './mcp-auth-guard';
const request = (authorization?: string) => new Request('https://hostile.test/api/mcp', { headers: authorization ? { authorization } : {} });
function fixture(status = 200) {
  const calls: string[] = [];
  const result = () => status === 200 ? { error: null, userId: 'owner' } : {
    error: NextResponse.json({ original: true }, { status }), userId: null,
  };
  return { calls,
    pat: async () => { calls.push('pat'); return { ...result(), tokenId: null, admin: null }; },
    oauth: async () => { calls.push('oauth'); return result(); },
  };
}
test('missing/malformed Bearer ignores cookies and returns discovery challenge', async () => {
  for (const header of [undefined, 'Basic aaa', 'Bearer a b', 'Bearer a,Bearer b', 'Bearer ' + 'x'.repeat(4097)]) {
    const f = fixture(); const result = await withMcpAuth(request(header), f);
    assert.equal(result.error?.status, 401); assert.deepEqual(f.calls, []);
    assert.equal(result.error?.headers.get('www-authenticate'), 'Bearer ' + (header ? 'error="invalid_token", ' : '') + 'resource_metadata="https://clioai.vercel.app/.well-known/oauth-protected-resource"');
    assert.equal((await result.error!.json()).error.code, -32001);
  }
});
test('PAT delegation never falls through to OAuth and preserves error payload/status', async () => {
  for (const status of [200, 401, 403, 503]) {
    const f = fixture(status); const result = await withMcpAuth(request('Bearer clio_pat_malformed'), f);
    assert.deepEqual(f.calls, ['pat']);
    if (status === 200) { assert.equal(result.method, 'pat'); assert.equal(result.userId, 'owner'); }
    else {
      assert.equal(result.error?.status, status);
      assert.deepEqual(await result.error!.json(), { original: true });
      assert.equal(result.error?.headers.has('www-authenticate'), status === 401);
    }
  }
});
test('OAuth delegation keeps 403/503 and annotates only 401', async () => {
  for (const status of [200, 401, 403, 503]) {
    const f = fixture(status); const result = await withMcpAuth(request('Bearer jwt'), f);
    assert.deepEqual(f.calls, ['oauth']);
    assert.equal(result.method, status === 200 ? 'oauth' : null);
    if (status !== 200) assert.equal(result.error?.status, status);
  }
});
