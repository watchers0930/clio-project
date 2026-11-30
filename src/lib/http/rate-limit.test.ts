import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, errorResponse } from './api-error';
import { enforceAiLimit, rateLimitExceeded, withProviderBudget } from './rate-limit';
import { runAiBudget, budgetedFetch, chargeAiFeature, runAiTask } from './ai-budget-context';

function db(handler: (bucket: string) => unknown) {
  return { rpc: async (_: string, args: { p_bucket: string }) => handler(args.p_bucket) } as unknown as SupabaseClient;
}
const allowed = () => ({ data: [{ allowed: true, remaining: 1, reset: new Date(Date.now() + 60_000).toISOString() }], error: null });
const actorId = '00000000-0000-4000-8000-000000000001';
const scope = (admin: SupabaseClient) => ({ admin, actorId, bucket: 'ai:chat' as const, internal: false });

test('429 includes exact retry metadata, rounded up and bounded at one second', async () => {
  const error = rateLimitExceeded('2026-01-01T00:00:01.001Z', Date.parse('2026-01-01T00:00:00Z'));
  const response = errorResponse(error);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '2');
  assert.equal((await response.json()).retryAfterSeconds, 2);
  assert.equal(rateLimitExceeded('2025-01-01', Date.now()).extra.headers?.['Retry-After'], '1');
  assert.equal(rateLimitExceeded('invalid').status, 503);
});
test('bucket denial consumes previous budget, does not refund or invoke provider', async () => {
  const buckets: string[] = [];
  const admin = db(bucket => {
    buckets.push(bucket);
    return bucket === 'ai:all' ? allowed() : { data: [{ allowed: false, remaining: 0, reset: new Date(Date.now() + 1000).toISOString() }], error: null };
  });
  const response = await runAiBudget(scope(admin), async () => {
    await chargeAiFeature(); throw new Error('Provider must not run');
  });
  assert.equal(response.status, 429);
  assert.deepEqual(buckets, ['ai:all', 'ai:chat']);
});
test('RPC exception, DB error, missing and malformed rows all fail closed', async () => {
  for (const result of [{ data: null, error: {} }, { data: [], error: null }, { data: [{ allowed: true, reset: 'bad' }], error: null }]) {
    let providerCalls = 0;
    const admin = db(() => result);
    const response = await runAiBudget(scope(admin), async () => {
      await chargeAiFeature(); providerCalls++; return Response.json({});
    });
    assert.equal(response.status, 503); assert.equal(providerCalls, 0);
  }
  await assert.rejects(enforceAiLimit(db(() => { throw new Error('offline'); }), actorId, 'ai:chat'), (e: unknown) => e instanceof ApiError && e.status === 503);
});
test('concurrent provider work charges feature only once and every actual attempt', async () => {
  const buckets: string[] = [];
  const admin = db(bucket => { buckets.push(bucket); return allowed(); });
  const original = globalThis.fetch;
  let network = 0;
  globalThis.fetch = async () => { network++; return Response.json({}); };
  try {
    const response = await runAiBudget(scope(admin), async () => {
      await Promise.all(Array.from({ length: 5 }, () => budgetedFetch('https://example.invalid/chat/completions', { body: '{}' })));
      return Response.json({ success: true });
    });
    assert.equal(response.status, 200); assert.equal(network, 5);
    assert.equal(buckets.filter(b => b === 'ai:all').length, 1);
    assert.equal(buckets.filter(b => b === 'ai:chat').length, 1);
    assert.equal(buckets.filter(b => b === 'ai:provider').length, 5);
  } finally { globalThis.fetch = original; }
});
test('only one retry, every retry charged, rate errors never retried', async () => {
  let charges = 0, calls = 0;
  const admin = db(() => { charges++; return allowed(); });
  const ctx = { actorId, internal: false, featureCharged: true };
  await assert.rejects(withProviderBudget(admin, ctx, async () => { calls++; throw { status: 500 }; }));
  assert.equal(calls, 2); assert.equal(charges, 2);
  calls = 0;
  await assert.rejects(withProviderBudget(admin, ctx, async () => { calls++; throw { status: 429 }; }));
  assert.equal(calls, 1);
});
test('swallowed budget denial cannot enable fallback or a successful response', async () => {
  const admin = db(() => ({ data: null, error: { code: '42501' } }));
  const original = globalThis.fetch;
  let network = 0;
  globalThis.fetch = async () => { network++; return Response.json({}); };
  try {
    const response = await runAiBudget(scope(admin), async () => {
      await budgetedFetch('https://example.invalid').catch(() => {});
      await budgetedFetch('https://example.invalid').catch(() => {});
      return Response.json({ success: true });
    });
    assert.equal(response.status, 503); assert.equal(network, 0);
  } finally { globalThis.fetch = original; }
});
test('provider-only reprocessing charges the trusted actor without ai:ingest', async () => {
  const buckets: string[] = [];
  const admin = db(bucket => { buckets.push(bucket); return allowed(); });
  await runAiTask({ ...scope(admin), providerOnly: true, internal: true }, async () => {
    const ctx = await chargeAiFeature();
    await withProviderBudget(admin, ctx, async () => 'done');
  });
  assert.deepEqual(buckets, ['ai:provider:internal']);
});
test('large inputs and 16k output settings reach the provider unchanged and retain caller cancellation', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  const init = { method: 'POST', body: JSON.stringify({ messages: [{ content: 'x'.repeat(200_001) }], max_tokens: 16_000 }), signal: controller.signal };
  let calls = 0;
  globalThis.fetch = async (_input, actual) => {
    calls++; assert.equal(actual?.body, init.body); assert.equal(actual?.signal, controller.signal);
    return Response.json({});
  };
  try {
    const response = await runAiBudget(scope(db(() => allowed())), async () => {
      await budgetedFetch('https://example.invalid/chat/completions', init);
      return Response.json({});
    });
    assert.equal(response.status, 200); assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
test('section generation can exceed 20 calls while hourly provider quota remains enforced', async () => {
  let calls = 0;
  const admin = db(bucket => {
    assert.equal(bucket, 'ai:provider'); calls++;
    return calls <= 25 ? allowed() : { data: [{ allowed: false, remaining: 0, reset: new Date(Date.now()+1000).toISOString() }], error: null };
  });
  const ctx = { actorId, internal: false, featureCharged: true };
  for (let i=0;i<25;i++) await withProviderBudget(admin,ctx,async () => {});
  await assert.rejects(withProviderBudget(admin,ctx,async () => assert.fail('over quota')), (e: unknown) => e instanceof ApiError && e.status === 429);
});
test('continuation pages consume provider quota without charging another reembed job', async () => {
  const buckets: string[] = [];
  const admin = db(bucket => { buckets.push(bucket); return allowed(); });
  for (const providerOnly of [false,true,true])
    await runAiTask({ admin, actorId, bucket: 'ai:reembed', internal: false, providerOnly }, async () => {
      await withProviderBudget(admin, await chargeAiFeature(), async () => {});
    });
  assert.deepEqual(buckets, ['ai:all','ai:reembed','ai:provider','ai:provider','ai:provider']);
});
test('no paid work means no feature charge', async () => {
  let charges = 0;
  const response = await runAiBudget(scope(db(() => { charges++; return allowed(); })), async () => Response.json({ cacheHit: true }));
  assert.equal(response.status, 200); assert.equal(charges, 0);
});

