import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personalMcpHandler } from './server';
function req(body: unknown) {
  return new Request('https://test/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-03-26' }, body: JSON.stringify(body) });
}
async function payload(response: Response) {
  const text = await response.text();
  if (response.headers.get('content-type')?.includes('text/event-stream')) return JSON.parse(text.split('\n').find(l => l.startsWith('data: '))!.slice(6));
  return JSON.parse(text);
}
test('MCP initialize, Korean tool schemas, notifications and library input validation', async () => {
  const handler = personalMcpHandler('owner');
  const initialized = await payload(await handler(req({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })));
  assert.equal(initialized.result.serverInfo.name, 'clio-autolog');
  const tools = await payload(await handler(req({ jsonrpc: '2.0', id: 2, method: 'tools/list' })));
  assert.deepEqual(tools.result.tools.map((t: { name: string }) => t.name).sort(), ['autolog_delete','autolog_list','autolog_next_week_get','autolog_next_week_set','autolog_upsert','memo_create']);
  const invalid = await payload(await handler(req({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'autolog_upsert', arguments: { task_key: '한글', title: '한'.repeat(61) } } })));
  assert.equal(invalid.result.isError, true);
  const notification = await handler(req({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  assert.equal(notification.status, 202);
});

test('사용 도구 이름은 User-Agent 첫 제품 토큰만, 허용 문자·40자(설계 §21 R7)', async () => {
  const { clientFromUserAgent } = await import('./server');
  assert.equal(clientFromUserAgent('claude-code/2.1.0 (darwin)'), 'claude-code');
  assert.equal(clientFromUserAgent('<script>/1'), 'script');
  assert.equal(clientFromUserAgent(null), 'mcp');
  assert.equal(clientFromUserAgent('a'.repeat(60)).length, 40);
});

test('MCP 응답은 항목별 한국어 요약(설계 §21 R6)', async () => {
  const { summarizeItemResult, summarizeList } = await import('@/lib/autolog/result-text');
  const item = { id: 'i', user_id: 'u', work_date: '2026-12-01', task_key: 'k', title: '설계', content: '', progress: '완료',
    source: 'mcp' as const, client: 'claude-code', sync_status: 'user_edited' as const, pending_reason: null, notified_at: null, created_at: '', updated_at: '' };
  const text = summarizeItemResult({ status: 'updated', item, sync: { state: 'locked', document_id: 'd' } });
  assert.match(text, /'설계': 내용을 갱신했습니다/); assert.match(text, /결재 중/); assert.match(text, /직접 고친 행/);
  assert.match(summarizeList([item]), /2026-12-01 \[k\] 설계 \(완료\)/);
  assert.equal(summarizeList([]), '해당 기간에 올린 작업이 없습니다.');
});

test('concurrent MCP users keep separate database identities', async t => {
  const names = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const previous = names.map(name => process.env[name]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://isolation-test.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-service-key';
  t.after(() => names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; }));
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/consume_rate_limit')) {
      const body = JSON.parse(String(init?.body));
      assert.ok(['alice', 'bob'].includes(body.p_user));
      return Response.json([{ allowed: true, remaining: 100, reset: new Date(Date.now() + 3600000).toISOString() }]);
    }
    assert.ok(url.pathname.endsWith('/autolog_items'));
    const owner = url.searchParams.get('user_id');
    assert.ok(owner === 'eq.alice' || owner === 'eq.bob');
    seen.push(owner);
    await Promise.resolve();
    return Response.json([{ work_date: '2026-12-01', task_key: owner, title: owner, progress: '', content: '' }]);
  });
  const call = async (owner: string) => payload(await personalMcpHandler(owner)(req({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'autolog_list', arguments: {} } })));
  const [alice, bob] = await Promise.all([call('alice'), call('bob')]);
  assert.deepEqual(seen.sort(), ['eq.alice', 'eq.bob']);
  assert.match(alice.result.content[0].text, /alice/);
  assert.doesNotMatch(alice.result.content[0].text, /bob/);
  assert.match(bob.result.content[0].text, /bob/);
  assert.doesNotMatch(bob.result.content[0].text, /alice/);
});
