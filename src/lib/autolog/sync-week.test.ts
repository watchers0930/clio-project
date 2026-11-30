import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AutologItem } from '@/types/autolog';
import { syncWeek } from './sync-week';
import { mergeWeekRows } from './rows';

test('sync looks up foreign markers once and fails closed when the ownership lookup fails', async () => {
  const item: AutologItem = {
    id: '12345678-0000-4000-8000-000000000001', user_id: 'owner', work_date: '2026-12-01',
    task_key: 'task', title: '이번주', content: '', progress: '', source: 'mcp', client: '',
    sync_status: 'pending', pending_reason: null, notified_at: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  };
  const copied = mergeWeekRows([], [{ ...item, id: 'abcdef12-0000-4000-8000-000000000001', title: '지난주', work_date: '2026-11-24' }]).rows[0];
  for (const mode of ['ok', 'error', 'null', 'invalid']) {
    const broken = mode !== 'ok';
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const admin = {
      from(table: string) {
        const q = {
          select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; },
          order() { return q; }, limit() { return q; }, maybeSingle() { return q; }, single() { return q; },
          then(resolve: (r: unknown) => unknown) {
            const data = table === 'autolog_items' ? [item] : table === 'users' ? { name: 'owner' }
              : table === 'documents' ? { id: 'doc', status: 'draft', input_values: { work_rows: JSON.stringify([copied]) } }
                : { rows_hash: null, period_written: null, report_date_written: null };
            return Promise.resolve(resolve({ data, error: null }));
          },
        };
        return q;
      },
      async rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        if (name === 'autolog_ensure_week_document') return { data: [{ document_id: 'doc', state: 'existing' }], error: null };
        if (name === 'autolog_existing_markers') return {
          data: mode === 'ok' ? ['abcdef12'] : mode === 'invalid' ? [42] : null,
          error: mode === 'error' ? { code: 'XX000' } : null,
        };
        if (name === 'autolog_apply_rows') return { data: 'applied', error: null };
        throw new Error(`unexpected RPC ${name}`);
      },
    } as unknown as SupabaseClient;
    if (broken) await assert.rejects(syncWeek('owner', '2026-11-30', [], admin), /자동기록 처리에 실패|Invalid autolog marker lookup result/);
    else assert.equal((await syncWeek('owner', '2026-11-30', [], admin)).state, 'applied');
    assert.deepEqual(calls.filter(c => c.name === 'autolog_existing_markers'), [
      { name: 'autolog_existing_markers', args: { p_user: 'owner', p_prefixes: ['abcdef12'] } },
    ]);
    const applied = calls.find(c => c.name === 'autolog_apply_rows');
    if (broken) assert.equal(applied, undefined, 'failed lookup must never delete a row');
    else assert.ok(JSON.parse(applied!.args.p_rows as string).some((r: { note: string }) => r.note === copied.note));
  }
});

test("'문서에서 빠진 행' 알림은 새로 빠진 항목이 있을 때만 — 이미 빠진 상태면 매일 정리가 다시 알리지 않는다(설계 §21 R4)", async () => {
  const base: AutologItem = {
    id: '22345678-0000-4000-8000-000000000001', user_id: 'owner', work_date: '2026-12-01',
    task_key: 'task', title: '작업', content: '', progress: '', source: 'mcp', client: '',
    sync_status: 'applied', pending_reason: null, notified_at: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  };
  for (const [previous, expectNotify] of [['applied', true], ['missing_in_doc', false]] as const) {
    const item = { ...base, sync_status: previous };
    const tables: string[] = [];
    const admin = {
      from(table: string) {
        tables.push(table);
        const q = {
          select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; }, in() { return q; },
          order() { return q; }, limit() { return q; }, maybeSingle() { return q; }, single() { return q; },
          update() { return q; }, insert() { return q; },
          then(resolve: (r: unknown) => unknown) {
            const data = table === 'autolog_items' ? [item] : table === 'users' ? { name: 'owner' }
              : table === 'documents' ? { id: 'doc', status: 'draft', input_values: { work_rows: '[]' } } // 자동 행이 문서에서 사라진 상태
                : table === 'notifications' ? [{ id: 'n' }] : { rows_hash: null, period_written: null, report_date_written: null };
            return Promise.resolve(resolve({ data, error: null, count: 1 }));
          },
        };
        return q;
      },
      async rpc(name: string) {
        if (name === 'autolog_ensure_week_document') return { data: [{ document_id: 'doc', state: 'existing' }], error: null };
        if (name === 'autolog_apply_rows') return { data: 'applied', error: null };
        throw new Error(`unexpected RPC ${name}`);
      },
    } as unknown as SupabaseClient;
    const result = await syncWeek('owner', '2026-11-30', [], admin);
    assert.equal(result.state, 'applied');
    assert.equal(tables.includes('notifications'), expectNotify, `이전 상태 ${previous}`);
  }
});
