import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgrestClient } from '@supabase/postgrest-js';
import { deleteChainError, deleteDocumentChain } from './delete-chain';
import { errorResponse } from '@/lib/http/api-error';
import type { SupabaseClient } from '@supabase/supabase-js';

test('PostgREST RPC decoding preserves SQLSTATE and DETAIL keys', async () => {
  const client = new PostgrestClient('https://example.invalid/rest/v1', {
    fetch: async () => Response.json({ code: '23001', details: 'leave_linked', hint: null, message: 'unparsed database message' }, { status: 400 }),
  });
  const { error } = await client.rpc('delete_document_chain', {});
  assert.equal(error?.details, 'leave_linked');
  const response = errorResponse(deleteChainError(error!));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { success: false, error: '휴가 신청에 연결된 문서는 삭제할 수 없습니다.', code: 'leave_linked' });
});
test('delete failures map code and DETAIL together, never message text', () => {
  for (const [code, details, expected] of [
    ['22023','invalid_argument',400], ['42501','actor_inactive',403], ['42501','not_owner',403],
    ['42501','workflow_locked',403], ['P0002','document_not_found',404], ['23001','locked_reference',409],
    ['23001','leave_linked',409], ['23503','',409], ['40P01','',409], ['40001','',409], ['55P03','',409],
    ['XX000','',503], ['23001','unrecognized',503],
  ] as const) {
    assert.equal(deleteChainError({ code, details }).status, expected);
  }
});
test('RPC is the only deletion operation and returns actual deleted IDs', async () => {
  const calls: unknown[] = [];
  const admin = { rpc: async (...args: unknown[]) => { calls.push(args); return { data: [{ id: 'child', storage_path: 'generated/a' }, { id: 'root', storage_path: null }], error: null }; } } as unknown as SupabaseClient;
  const result = await deleteDocumentChain(admin, 'root', 'actor', false);
  assert.deepEqual(result, { rootId: 'root', deletedIds: ['child','root'], storagePaths: ['generated/a'] });
  assert.deepEqual(calls, [['delete_document_chain', { p_root: 'root', p_actor: 'actor', p_actor_is_admin: false }]]);
});


test('persistent FK references are distinguished from retryable concurrency conflicts', () => {
  const error = deleteChainError({ code: '23503' });
  assert.equal(error.extra.code, 'linked_resource');
  assert.doesNotMatch(error.message, /잠시 후/);
  assert.equal(deleteChainError({ code: '40P01' }).extra.code, 'conflict');
});
