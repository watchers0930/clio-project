import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '@/lib/http/api-error';
import { submitDocumentApproval } from './submit-guard';

const line = [{ step_order: 1, approver_id: 'actor', rank_title: '담당' }, { step_order: 2, approver_id: 'manager', rank_title: '팀장' }];
test('submission sends the whole workflow through one DB transaction', async () => {
  const calls: unknown[] = [];
  const admin = { rpc: async (...args: unknown[]) => {
    calls.push(args); return { data: 'request', error: null };
  } } as unknown as SupabaseClient;
  assert.equal(await submitDocumentApproval(admin, 'doc', 'actor', line, 'signature'), 'request');
  assert.deepEqual(calls, [['submit_document_approval', { p_document: 'doc', p_actor: 'actor', p_line: line, p_signature: 'signature' }]]);
});
test('unknown committed outcome never triggers compensation or automatic resubmission', async () => {
  let calls = 0;
  const admin = { rpc: async () => { calls++; return { data: null, error: { code: '08006' } }; } } as unknown as SupabaseClient;
  await assert.rejects(submitDocumentApproval(admin,'doc','actor',line,null), (e: unknown) => e instanceof ApiError && e.status===503);
  assert.equal(calls,1);
});
test('deleted, duplicate, locked and inactive submissions return actionable errors', async () => {
  for (const [code,status] of [['23503',409],['23505',409],['23001',409],['55P03',409],['P0002',404],['42501',403],['22023',400]] as const) {
    const admin = { rpc: async () => ({ data: null, error: { code } }) } as unknown as SupabaseClient;
    await assert.rejects(submitDocumentApproval(admin,'doc','actor',line,null), (e: unknown) => e instanceof ApiError && e.status===status);
  }
});
test('DB 거부 사유(DETAIL)별로 실제 사유 문구를 돌려준다 — 공용 "연결된 자료" 문구로 뭉개지지 않는다', async () => {
  const cases = [
    ['23001', 'workflow_locked', 409, /이미 결재가 진행 중/],
    ['23001', 'leave_linkage_required', 409, /휴가 신청 연결/],
    ['42501', 'not_owner', 403, /본인이 작성한/],
  ] as const;
  for (const [code, details, status, message] of cases) {
    const admin = { rpc: async () => ({ data: null, error: { code, details } }) } as unknown as SupabaseClient;
    await assert.rejects(submitDocumentApproval(admin, 'doc', 'actor', line, null),
      (e: unknown) => e instanceof ApiError && e.status === status && message.test(e.message));
  }
});
