import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { reconcileDaily } from './daily-reconcile';
import { addDays, todayKst, weekStart } from './week';

function fixture() {
  const start = weekStart(todayKst());
  let page = 0;
  const updates: string[] = [];
  const admin = {
    from(table: string) {
      let updating = false;
      const q = {
        select() { return q; }, eq() { return q; }, gt() { return q; }, order() { return q; },
        limit() { return q; }, in() { return q; }, lt() { return q; }, not() { return q; }, gte() { return q; },
        update() { updating = true; updates.push(table); return q; },
        then(resolve: (r: unknown) => unknown) {
          const data = updating ? null : table === 'autolog_settings' ? (page++ === 0 ? [{ user_id: 'owner' }] : [])
            : [{ user_id: 'owner', week_start: start, document_id: 'doc', embedded_at: null,
              changed_at: new Date().toISOString(), documents: { content: 'private document body', parent_id: null } }];
          return Promise.resolve(resolve({ data, error: null }));
        },
      };
      return q;
    },
    async rpc() { return { data: [], error: null }; },
  } as unknown as SupabaseClient;
  const tasks: Parameters<typeof reconcileDaily>[1] = {
    autologAdmin: () => admin,
    syncWeek: async () => ({ state: 'unchanged', document_id: 'doc' }),
    runAiTask: async (_scope, call) => call(),
    embedDocument: async () => 'embedded',
  };
  return { start, tasks, updates };
}

test('daily reconciliation logs sync/embed failures with owner/week and continues other work', async t => {
  const { start, tasks, updates } = fixture();
  const logs = t.mock.method(console, 'error', () => {});
  const synced: string[] = [];
  tasks.syncWeek = async (_user, week) => {
    synced.push(week);
    if (week === start) throw new Error('sync unavailable');
    return { state: 'unchanged', document_id: 'doc' };
  };
  tasks.embedDocument = async () => { throw { message: 'embedding unavailable', details: 'private document body', token: 'private-token' }; };
  const result = await reconcileDaily(Date.now() + 10000, tasks);
  assert.deepEqual(result, { synced: 1, embedded: 0, failed: 2, partial: false });
  assert.deepEqual(synced, [start, addDays(start, -7)]);
  assert.deepEqual(logs.mock.calls.map(c => c.arguments), [
    ['[autolog-daily] sync', { userId: 'owner', start, message: 'sync unavailable' }],
    ['[autolog-daily] embed', { userId: 'owner', start, documentId: 'doc', message: 'embedding unavailable' }],
  ]);
  assert.ok(!updates.includes('autolog_weeks'), 'failed embedding must remain eligible for retry');
  assert.ok(!JSON.stringify(logs.mock.calls).includes('private document body'));
  assert.ok(!JSON.stringify(logs.mock.calls).includes('private-token'));
});

test('daily success records embedding completion; deadline expiry returns partial without processing', async () => {
  const { tasks, updates } = fixture();
  assert.deepEqual(await reconcileDaily(Date.now() + 10000, tasks), { synced: 2, embedded: 1, failed: 0, partial: false });
  assert.ok(updates.includes('autolog_weeks'));
  assert.deepEqual(await reconcileDaily(0, tasks), { synced: 0, embedded: 0, failed: 0, partial: true });
});
