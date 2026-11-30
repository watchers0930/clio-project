import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from './route';

test('daily cron rejects unauthorized calls and returns HTTP 500 with partial failure counts', async t => {
  const names = ['CRON_SECRET', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const previous = names.map(name => process.env[name]);
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://autolog-test.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  const logs = t.mock.method(console, 'error', () => {});
  let broken = false, pages = 0, calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, 'https://autolog-test.invalid');
    const table = url.pathname.split('/').at(-1);
    if (table === 'autolog_settings') return Response.json(pages++ === 0 ? [{ user_id: 'owner' }] : []);
    // 4주 만료는 주 잠금 안 RPC(설계 §21.1 R17) — 잠금 밖 PATCH 는 더 이상 없어야 한다
    if (table === 'autolog_expire_items') { assert.equal(init?.method, 'POST'); return Response.json(0); }
    if (table === 'autolog_items') {
      assert.notEqual(init?.method, 'PATCH', '만료를 잠금 밖에서 갱신하면 안 된다');
      return broken ? Response.json({ code: 'XX000', message: 'unavailable' }, { status: 400 }) : Response.json([]);
    }
    if (table === 'autolog_pending_weeks' || table === 'autolog_weeks') return Response.json([]);
    throw new Error(`Unexpected test endpoint ${table}`);
  });
  try {
    const request = (authorization?: string) => new Request('https://test/api/cron/autolog-daily', {
      headers: authorization ? { authorization } : {},
    });
    for (const authorization of [undefined, 'Bearer wrong-secret']) {
      assert.equal((await GET(request(authorization))).status, 401);
    }
    assert.equal(calls, 0);
    for (broken of [false, true]) {
      pages = 0;
      const response = await GET(request('Bearer test-cron-secret'));
      assert.equal(response.status, broken ? 500 : 200);
      const body = await response.json();
      assert.equal(body.success, !broken);
      assert.equal(body.data.failed, broken ? 2 : 0);
      assert.equal(body.data.synced, broken ? 0 : 2);
      assert.equal(body.data.partial, false);
    }
    // dbCheck 의 원인 코드 로그([autolog-db])는 별도 — 매일 정리 실패 로그만 센다
    assert.equal(logs.mock.calls.filter(c => String(c.arguments[0]).startsWith('[autolog-daily]')).length, 2);
    delete process.env.CRON_SECRET;
    assert.equal((await GET(request('Bearer test-cron-secret'))).status, 401);
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
  }
});
