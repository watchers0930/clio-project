import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLoginUrl, resolvePostLoginPath } from './safe-redirect';
test('login roundtrip preserves encoded query without leaking top-level parameters', () => {
  const path = '/oauth/consent?authorization_id=A&state=a%2Fb%26c';
  const url = buildLoginUrl(new URL('https://clio.test/old?evil=1'), '/oauth/consent', path.slice(path.indexOf('?')));
  assert.equal(url.searchParams.size, 1);
  assert.equal(resolvePostLoginPath(url.searchParams.get('redirect')), path);
});
test('unsafe and locked destinations fall back', () => {
  for (const raw of [null, '//evil', '/\\evil', 'https://evil', 'javascript:alert(1)', '/x\n', '/memos', '/memos/one', '/account-credentials?x=1', '/%6demos', '/%5cevil', '/x/../memos', '/x/..//evil.test', '/x/%2e%2e//evil.test', '/a/..//%2fevil.test', '/x/../%2f%2fevil.test']) {
    assert.equal(resolvePostLoginPath(raw), '/dashboard', String(raw));
  }
});
test('legacy rest is copied only without an existing query and preserves fragment order', () => {
  const rest = new URLSearchParams('redirect=/x&foo=1');
  assert.equal(resolvePostLoginPath('/x#part', rest), '/x?foo=1#part');
  assert.equal(resolvePostLoginPath('/x?bar=2', rest), '/x?bar=2');
  assert.equal(rest.get('redirect'), '/x');
});
