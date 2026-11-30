import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { hashLinkPassword, verifyLinkPassword } from './link-password';

test('새 링크 비밀번호는 bcrypt 로 저장·검증', async () => {
  const stored = await hashLinkPassword('pw-1130');
  assert.match(stored, /^\$2[aby]\$10\$/);
  assert.equal(await verifyLinkPassword('pw-1130', stored), true);
  assert.equal(await verifyLinkPassword('pw-1131', stored), false);
});

test('이전 sha256 링크도 그대로 열린다', async () => {
  const legacy = createHash('sha256').update('old-pw' + 'clio-salt').digest('hex');
  assert.equal(await verifyLinkPassword('old-pw', legacy), true);
  assert.equal(await verifyLinkPassword('other', legacy), false);
});

test('손상된 저장값은 예외 없이 불일치', async () => {
  assert.equal(await verifyLinkPassword('x', 'not-hex'), false);
  assert.equal(await verifyLinkPassword('x', ''), false);
});
