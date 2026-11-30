import assert from 'node:assert/strict';
import test from 'node:test';
import { readDeleteError, summarizeDeleteFailures } from './delete-error-message';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('서버 error 문구를 그대로 쓴다', async () => {
  const msg = '결재 중이거나 승인된 문서는 관리자만 삭제할 수 있습니다.';
  assert.equal(await readDeleteError(json(403, { success: false, error: msg, code: 'workflow_locked' }), '실패'), msg);
});

test('잠금 참조 409에는 재시도 안내를 붙이지 않는다', async () => {
  const msg = '휴가 신청에 연결된 문서는 삭제할 수 없습니다.';
  assert.equal(await readDeleteError(json(409, { success: false, error: msg, code: 'leave_linked' }), '실패'), msg);
});

test('conflict 409는 재시도 안내를 보장하고 중복으로 붙이지 않는다', async () => {
  assert.equal(await readDeleteError(json(409, { success: false, error: '다른 작업과 충돌했습니다.', code: 'conflict' }), '실패'), '다른 작업과 충돌했습니다. 잠시 후 다시 시도해 주세요.');
  const full = '다른 작업과 충돌했습니다. 잠시 후 다시 시도해 주세요.';
  assert.equal(await readDeleteError(json(409, { success: false, error: full, code: 'conflict' }), '실패'), full);
});

test('본문이 없거나 JSON이 아니면 상태별 기본 문구를 쓴다', async () => {
  assert.equal(await readDeleteError(new Response('<html>bad gateway</html>', { status: 502 }), '실패'), '일시적인 오류입니다. 잠시 후 다시 시도해 주세요.');
  assert.equal(await readDeleteError(json(409, { success: false }), '실패'), '다른 작업과 충돌했습니다. 잠시 후 다시 시도해 주세요.');
  assert.equal(await readDeleteError(json(418, { error: '   ' }), '실패'), '실패');
});

test('일괄 실패를 사유별로 묶는다', () => {
  assert.equal(summarizeDeleteFailures(['A'], '문서를'), '1개 문서를 삭제하지 못했습니다. A');
  assert.equal(summarizeDeleteFailures(['A', 'A', 'B'], '문서를'), '3개 문서를 삭제하지 못했습니다. A(2건) / B(1건)');
  assert.equal(summarizeDeleteFailures(['A', 'B', 'C', 'C'], '항목을'), '4개 항목을 삭제하지 못했습니다. C(2건) / A(1건) 외 1가지 사유');
  assert.equal(summarizeDeleteFailures([], '문서를'), '');
});
