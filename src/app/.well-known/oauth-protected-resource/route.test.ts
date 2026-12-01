import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET, runtime } from './route';
import { GET as pathGET } from './[...path]/route';
test('both discovery route handlers return the same public resource document', async t => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://discovery.supabase.co';
  t.after(() => { if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = previous; });
  assert.equal(runtime, 'nodejs');
  const root = GET(); const path = pathGET();
  assert.equal(root.status, 200); assert.equal(path.status, 200);
  assert.equal(root.headers.get('cache-control'), 'public, max-age=300');
  const body = await root.json();
  assert.deepEqual(body.authorization_servers, ['https://discovery.supabase.co/auth/v1']);
  assert.ok(body.resource.endsWith('/api/mcp'));
  assert.deepEqual(await path.json(), body);
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  for (const handler of [GET, pathGET]) {
    const response = handler();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});
