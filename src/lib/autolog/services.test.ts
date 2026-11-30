import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { updateSettings } from './settings-service';
import { upsertItem } from './items-service';
import { todayKst } from './week';

// 서비스 규칙을 Supabase REST 호출 수준에서 확인 — 수정을 빼면 실패해야 한다(설계 §21.1 R19·R20)
type Call = { path: string; method: string; body: unknown };
function fakeSupabase(t: TestContext, respond: (c: Call) => Response) {
  const env = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const previous = env.map(n => process.env[n]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://autolog-svc.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  t.after(() => env.forEach((n, i) => { if (previous[i] === undefined) delete process.env[n]; else process.env[n] = previous[i]; }));
  const calls: Call[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const call = { path: url.pathname.replace('/rest/v1/', ''), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return respond(call);
  });
  return calls;
}
const allowed = () => Response.json([{ allowed: true, remaining: 100, reset: new Date(Date.now() + 3600e3).toISOString() }]);

test('R20 — 아직 안 쓴 사람이 알림만 바꿔도 기능은 켠 상태로 저장, 명시적으로 끄면 꺼짐', async t => {
  for (const [body, expected] of [[{ reminder: false }, true], [{ enabled: false }, false]] as const) {
    const calls = fakeSupabase(t, c => c.path === 'autolog_settings' && c.method === 'GET'
      ? Response.json([]) : Response.json({ enabled: expected, reminder: true }));
    await updateSettings('owner', body);
    const upsert = calls.find(c => c.path === 'autolog_settings' && c.method === 'POST');
    assert.equal((upsert?.body as { enabled: boolean }).enabled, expected, JSON.stringify(body));
    t.mock.restoreAll();
  }
});

test('R19 — 같은 내용 재전송이라도 항목이 대기(pending)면 반영을 다시 시도, 반영된 항목이면 시도하지 않음', async t => {
  for (const [status, expectSync] of [['pending', true], ['applied', false]] as const) {
    const item = { id: '12345678-0000-4000-8000-000000000001', title: '작업', work_date: todayKst(), sync_status: status };
    const calls = fakeSupabase(t, c => {
      if (c.path === 'rpc/consume_rate_limit') return allowed();
      if (c.path === 'rpc/autolog_save_item') return Response.json({ status: 'unchanged', item, sync: null });
      return Response.json({ message: 'stop here' }, { status: 500 }); // 반영 경로에 들어갔는지만 본다
    });
    await upsertItem('owner', { title: '작업', task_key: 'task' }, 'mcp').catch(() => undefined);
    const afterSave = calls.slice(calls.findIndex(c => c.path === 'rpc/autolog_save_item') + 1);
    assert.equal(afterSave.length > 0, expectSync, `상태 ${status}`);
    t.mock.restoreAll();
  }
});
