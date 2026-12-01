import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from './route';
test('unauthenticated MCP requests never consume the request stream or call downstream services', async t => {
  let network = 0;
  t.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('must not call'); });
  const request = new Request('https://hostile.test/api/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","method":"tools/list"}', headers: { cookie: 'session=ignored' } });
  const response = await POST(request);
  assert.equal(response.status, 401); assert.equal(request.bodyUsed, false); assert.equal(network, 0);
  assert.equal((await response.json()).error.code, -32001);
});
