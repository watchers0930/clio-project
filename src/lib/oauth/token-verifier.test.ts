import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { JWK } from '@supabase/auth-js';
import { verifyOAuthAccessToken } from './token-verifier';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
test('real P-256 signatures: valid, wrong key, tampering, expired and invalid claims; no getUser fallback', async t => {
  setEnv(t, 'NEXT_PUBLIC_SUPABASE_URL', 'https://verify-test.supabase.co');
  setEnv(t, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'public-test-placeholder');
  let outbound = 0;
  t.mock.method(globalThis, 'fetch', async () => { outbound++; throw new Error('network forbidden'); });
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'test-key', alg: 'ES256' } as JWK;
  const jwks = { keys: [jwk] };
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://verify-test.supabase.co/auth/v1', aud: 'authenticated', role: 'authenticated', sub: '12345678-1234-1234-1234-123456789abc', iat: now, exp: now + 600, client_id: 'oauth-client' };
  async function sign(claims = payload, key = keys.privateKey, header: object = { alg: 'ES256', kid: 'test-key' }) {
    const body = encode(header) + '.' + encode(claims);
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(body));
    return body + '.' + Buffer.from(signature).toString('base64url');
  }
  const valid = await sign();
  assert.equal((await verifyOAuthAccessToken(valid, { jwks })).sub, payload.sub);
  const parts = valid.split('.');
  const tampered = parts[0] + '.' + encode({ ...payload, client_id: 'attacker' }) + '.' + parts[2];
  for (const token of [await sign(payload, other.privateKey), tampered, await sign({ ...payload, exp: now - 1 }), await sign({ ...payload, client_id: '' }), await sign({ ...payload, iss: 'https://evil.test' }), await sign({ ...payload, iat: now + 100 })]) {
    await assert.rejects(verifyOAuthAccessToken(token, { jwks }), { status: 401 });
  }
  for (const header of [{ alg: 'HS256', kid: 'test-key' }, { alg: 'none', kid: 'test-key' }, { alg: 'ES256' }]) {
    await assert.rejects(verifyOAuthAccessToken(await sign(payload, keys.privateKey, header), { jwks }), { status: 401 });
  }
  assert.equal(outbound, 0);
  // Unknown kid would make the SDK call getUser. The verifier blocks that HTTP request.
  t.mock.method(globalThis, 'fetch', async () => { outbound++; return Response.json({ keys: [] }); });
  await assert.rejects(verifyOAuthAccessToken(await sign(payload, keys.privateKey, { alg: 'ES256', kid: 'unknown' }), { jwks: { keys: [] } }), { status: 401 });
  assert.equal(outbound, 1); // JWKS only, never /user.
  // Distinct attacker-controlled kids must not bypass the refresh cooldown.
  for (let index = 0; index < 20; index++) {
    await assert.rejects(verifyOAuthAccessToken(await sign(payload, keys.privateKey, { alg: 'ES256', kid: `unknown-${index}` })), { status: 401 });
  }
  assert.equal(outbound, 1);
});

function setEnv(t: TestContext, key: string, value: string) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
}
