import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertOAuthHeader, validateOAuthClaims } from './token-claims';
const issuer = 'https://test.supabase.co/auth/v1';
const claims = { iss: issuer, sub: '12345678-1234-1234-1234-123456789abc', aud: 'authenticated', role: 'authenticated', exp: 2000, iat: 900, client_id: 'client' };
test('claim policy rejects session tokens, incorrect issuer/audience/role/subject and invalid times', () => {
  assert.equal(validateOAuthClaims({ alg: 'ES256' }, claims, issuer, 1000).clientId, 'client');
  assert.ok(validateOAuthClaims({ alg: 'ES256' }, { ...claims, aud: ['authenticated'] }, issuer, 1000));
  for (const patch of [{ client_id: undefined }, { client_id: ' ' }, { iss: issuer + '/' }, { aud: 'anon' }, { role: 'service_role' }, { sub: 'owner' }, { iat: 1061 }, { iat: NaN }, { exp: 1000 }, { exp: '2000' }]) {
    assert.throws(() => validateOAuthClaims({ alg: 'ES256' }, { ...claims, ...patch }, issuer, 1000), { status: 401 });
  }
  assert.throws(() => validateOAuthClaims({ alg: 'HS256' }, claims, issuer, 1000), { status: 401 });
});
test('header only allows bounded, three-part ES256 JWT with nonempty kid', () => {
  for (const header of [{ alg: 'none', kid: 'a' }, { alg: 'HS256', kid: 'a' }, { alg: 'ES256' }, { alg: 'ES256', kid: '' }, ...['a'.repeat(65), ' ', 'bad/key', 'bad.key', '한글'].map(kid => ({ alg: 'ES256', kid })), null]) {
    const token = Buffer.from(JSON.stringify(header)).toString('base64url') + '.e30.YQ';
    assert.throws(() => assertOAuthHeader(token), { status: 401 });
  }
  for (const token of ['', 'a.b', 'a.b.c.d', 'a'.repeat(4097)]) assert.throws(() => assertOAuthHeader(token), { status: 401 });
  const validHeader = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'a' })).toString('base64url');
  for (const payload of [null, [], 'text', 123]) {
    assert.throws(() => assertOAuthHeader(validHeader + '.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.YQ'), { status: 401 });
  }
});
