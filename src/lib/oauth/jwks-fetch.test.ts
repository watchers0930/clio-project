import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJwksFetch } from './jwks-fetch';
const issuer = 'https://jwks.test/auth/v1';
const url = issuer + '/.well-known/jwks.json';

test('unknown kids share a bounded cache, concurrent refresh and rotation window', async () => {
  let time = 0; let calls = 0;
  const request = createJwksFetch(issuer, async () => {
    calls++;
    return Response.json({ keys: [{ kid: `rotation-${calls}` }] });
  }, () => time);
  const batch = await Promise.all(Array.from({ length: 100 }, () => request(url)));
  assert.equal(calls, 1);
  for (const response of batch) assert.deepEqual(await response.json(), { keys: [{ kid: 'rotation-1' }] });
  time = 59_999;
  await request(url); assert.equal(calls, 1);
  time = 60_000;
  const rotated = await request(url);
  assert.equal(calls, 2);
  assert.deepEqual(await rotated.json(), { keys: [{ kid: 'rotation-2' }] });
  assert.equal((await request(issuer + '/user')).status, 401);
  assert.equal(calls, 2);
});

test('outages and malformed responses are coalesced and recover after five seconds', async () => {
  for (const failure of [() => Response.json({}, { status: 404 }), () => Response.json({ broken: true }), () => new Response('invalid'), () => { throw new TypeError('offline'); }]) {
    let calls = 0; let time = 0;
    const request = createJwksFetch(issuer, async () => { calls++; return calls === 1 ? failure() : Response.json({ keys: [] }); }, () => time);
    const responses = await Promise.all(Array.from({ length: 20 }, () => request(url)));
    assert.ok(responses.every(response => response.status === 503));
    time = 4999; assert.equal((await request(url)).status, 503);
    assert.equal(calls, 1);
    time = 5000; assert.equal((await request(url)).status, 200);
    assert.equal(calls, 2);
  }
});
