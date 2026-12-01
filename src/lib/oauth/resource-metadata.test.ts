import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { resourceMetadataResponse, resourceMetadataUrl, bearerChallenge } from './resource-metadata';
test('metadata uses configured origins and never advertises business scopes', async t => {
  setEnv(t, 'NEXT_PUBLIC_APP_URL', 'https://name:password@clio.test/ignored');
  setEnv(t, 'NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co/');
  const response = resourceMetadataResponse();
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(await response.json(), { resource: 'https://clio.test/api/mcp', authorization_servers: ['https://project.supabase.co/auth/v1'], bearer_methods_supported: ['header'], resource_name: 'CLIO 주간업무' });
  assert.equal(resourceMetadataUrl(), 'https://clio.test/.well-known/oauth-protected-resource');
  assert.equal(bearerChallenge('invalid_token'), 'Bearer error="invalid_token", resource_metadata="https://clio.test/.well-known/oauth-protected-resource"');
});
test('invalid app settings fall back and absent issuer fails closed', async t => {
  for (const value of ['', 'bad', 'http://evil.test', 'javascript:alert(1)']) {
    setEnv(t, 'NEXT_PUBLIC_APP_URL', value);
    assert.equal(resourceMetadataUrl(), 'https://clioai.vercel.app/.well-known/oauth-protected-resource');
  }
  setEnv(t, 'NEXT_PUBLIC_SUPABASE_URL', '');
  assert.equal(resourceMetadataResponse().status, 503);
  assert.deepEqual(await resourceMetadataResponse().json(), { success: false, error: '인증 서버 설정이 없습니다.' });
});

function setEnv(t: TestContext, key: string, value: string) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
}
