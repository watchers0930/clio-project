import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { getNextWeekPlan, setNextWeekPlan, nextWeekSetSchema } from './next-week';
import { todayKst, weekStart } from './week';
import { ApiError } from '@/lib/http/api-error';

// services.test.ts 와 같은 방식 — Supabase REST 호출 수준에서 규칙 확인
type Call = { path: string; method: string; body: unknown };
function fakeSupabase(t: TestContext, respond: (c: Call) => Response) {
  const env = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const previous = env.map(n => process.env[n]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://autolog-next.invalid';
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
const DOC = '22222222-0000-4000-8000-000000000002';

/** 공통 응답 — set 함수 결과만 바꿔 가며 */
function base(setResults: string[], plan = '기존 계획') {
  let i = 0;
  return (c: Call) => {
    if (c.path === 'rpc/consume_rate_limit') return allowed();
    if (c.path === 'users') return Response.json({ name: '김직원', position: '사원', departments: { name: '개발팀' } });
    if (c.path === 'autolog_weeks') return Response.json({ document_id: DOC });
    if (c.path === 'documents') return Response.json({ input_values: { next_week_plan: plan, work_rows: '[]' } });
    if (c.path === 'rpc/autolog_set_next_week_plan') return Response.json(setResults[Math.min(i++, setResults.length - 1)]);
    return Response.json({ message: 'unexpected ' + c.path }, { status: 500 });
  };
}

test('쓰기: 읽은 값을 예상값으로 보내 이 주 문서에 반영, 줄바꿈 유지·제어 문자 제거', async t => {
  const calls = fakeSupabase(t, base(['applied']));
  const r = await setNextWeekPlan('owner', { plan: '  할 일 1\r\n할 일 2\u0007  ' });
  assert.equal(r.state, 'applied');
  assert.equal(r.previous, '기존 계획');
  const rpc = calls.find(c => c.path === 'rpc/autolog_set_next_week_plan')?.body as Record<string, string>;
  assert.equal(rpc.p_expected, '기존 계획');
  assert.equal(rpc.p_plan, '할 일 1\n할 일 2');
  assert.equal(rpc.p_week_start, weekStart(todayKst()));
});

test('쓰기: 동시 수정(conflict)은 다시 읽고 재시도, 잠긴 문서는 안내만', async t => {
  fakeSupabase(t, base(['conflict', 'applied']));
  assert.equal((await setNextWeekPlan('owner', { plan: 'x' })).state, 'applied');
  t.mock.restoreAll();
  fakeSupabase(t, base(['locked']));
  const locked = await setNextWeekPlan('owner', { plan: 'x' });
  assert.equal(locked.state, 'locked');
  assert.match(locked.message, /결재 중/);
});

test('쓰기: 085 가 운영에 없으면(함수 없음) 503 안내, 이 주 문서가 없으면 만들지 않고 안내', async t => {
  fakeSupabase(t, (c) => c.path === 'rpc/autolog_set_next_week_plan'
    ? Response.json({ code: 'PGRST202', message: 'Could not find the function public.autolog_set_next_week_plan' }, { status: 404 })
    : base(['applied'])(c));
  await assert.rejects(setNextWeekPlan('owner', { plan: 'x' }), (e: unknown) => e instanceof ApiError && e.status === 503);
  t.mock.restoreAll();
  // 이 주 반영 대상 문서가 없으면 새로 만들지 않고 안내만(빈 주간업무 생성 방지)
  const calls = fakeSupabase(t, (c) => c.path === 'autolog_weeks' ? Response.json(null) : base(['applied'])(c));
  const r = await setNextWeekPlan('owner', { plan: 'x' });
  assert.equal(r.state, 'no_document');
  assert.match(r.message, /아직 없습니다/);
  assert.ok(!calls.some(c => c.path.startsWith('rpc/autolog_ensure') || c.path === 'rpc/autolog_set_next_week_plan'));
});

test('입력 검사: 5000자 초과·지난 14일 이전 날짜·모르는 키는 거부, 읽기는 문서를 만들지 않음', async t => {
  assert.equal(nextWeekSetSchema.safeParse({ plan: 'x'.repeat(5001) }).success, false);
  await assert.rejects(setNextWeekPlan('owner', { plan: 'x'.repeat(5001) }), /5000자 이하/);
  assert.equal(nextWeekSetSchema.safeParse({ plan: 'x', extra: 1 }).success, false);
  await assert.rejects(setNextWeekPlan('owner', { plan: 'x', date: '2020-01-01' }));
  const calls2 = fakeSupabase(t, base(['applied'], '읽은 계획'));
  const got = await getNextWeekPlan('owner', {});
  assert.equal(got.plan, '읽은 계획');
  assert.ok(!calls2.some(c => c.path === 'rpc/autolog_ensure_week_document'), '읽기는 문서를 만들지 않는다');
});

test('화면 저장: 화면이 안 바꾼 차주 할 일은 커넥터가 쓴 DB 값을 유지, 화면이 고쳤으면 화면 값', async () => {
  const { keepUnchangedWeekFields } = await import('@/lib/documents/weekly-work-rows');
  const prev = { work_rows: '[]', next_week_plan: '커넥터가 쓴 계획' };
  assert.equal(keepUnchangedWeekFields(prev, { work_rows: '[]', next_week_plan: '옛 화면 값' }, { next_week_plan: '옛 화면 값' }).next_week_plan, '커넥터가 쓴 계획');
  assert.equal(keepUnchangedWeekFields(prev, { work_rows: '[]', next_week_plan: '사람이 고친 값' }, { next_week_plan: '옛 화면 값' }).next_week_plan, '사람이 고친 값');
});

