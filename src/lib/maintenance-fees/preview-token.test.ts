import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signPreviewToken, verifyPreviewToken, type PreviewTokenPayload } from './preview-token';

test('토큰은 변조, 다른 사용자, 만료 및 시크릿 누락을 거부한다', () => {
  const csrf = process.env.CSRF_SECRET, jwt = process.env.JWT_SECRET;
  try {
    process.env.CSRF_SECRET = 'test-secret';
    const payload: PreviewTokenPayload = { v: 1, uid: 'user', iat: 100, exp: 1900, month: '2026-11', rows: [], totals: { supply: 0, vat: 0, taxableTotal: 0, exemptTotal: 0, grandTotal: 0, other: 0 }, items: [], entries: [] };
    const token = signPreviewToken(payload);
    assert.equal(verifyPreviewToken(token, 'user', 101).ok, true);
    assert.equal(verifyPreviewToken(token.replace(/^./, token[0] === 'A' ? 'B' : 'A'), 'user', 101).ok, false);
    assert.equal(verifyPreviewToken(token, 'other', 101).ok, false);
    assert.deepEqual(verifyPreviewToken(token, 'user', 1900), { ok: false, reason: 'expired' });
    delete process.env.CSRF_SECRET; delete process.env.JWT_SECRET;
    assert.throws(() => signPreviewToken(payload), (e: unknown) => (e as { status: number }).status === 503);
  } finally {
    if (csrf === undefined) delete process.env.CSRF_SECRET; else process.env.CSRF_SECRET = csrf;
    if (jwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = jwt;
  }
});
