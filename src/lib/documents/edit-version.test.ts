import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editVersionOf, isContentEdit, isEditVersion, resolveEditBase } from './edit-version';
import { validateDocumentUpdate } from '@/schemas/document-update';

test('내용 저장만 수정 번호를 확인한다 — 상태만 바꾸면 아님', () => {
  assert.equal(isContentEdit({ content: 'a' }), true);
  assert.equal(isContentEdit({ title: '제목' }), true);
  assert.equal(isContentEdit({}), false);
});

test('화면이 본 번호와 같을 때만 저장, 다르면 충돌', () => {
  assert.deepEqual(resolveEditBase(3, 3), { ok: true, base: 3 });
  assert.deepEqual(resolveEditBase(4, 3), { ok: false });
  assert.deepEqual(resolveEditBase(2, 3), { ok: false });
});

test('번호를 안 보낸 옛 화면은 현재 번호 기준(확인 없이 저장하되 번호는 올라감)', () => {
  assert.deepEqual(resolveEditBase(5, undefined), { ok: true, base: 5 });
});

test('수정 번호 형식 — 0 이상 정수만', () => {
  for (const ok of [0, 1, 2_147_483_647]) assert.equal(isEditVersion(ok), true);
  for (const bad of [-1, 1.5, '1', null, undefined, Number.NaN, 2_147_483_648]) assert.equal(isEditVersion(bad), false);
  assert.equal(editVersionOf({ edit_version: 7 }), 7);
  assert.equal(editVersionOf({ edit_version: null }), 0);
  assert.equal(editVersionOf(null), 0);
});

test('PATCH 입력 — baseEditVersion 은 정수만 받고 저장 대상(updates)에는 넣지 않는다', () => {
  const ok = validateDocumentUpdate({ content: 'x', baseEditVersion: 2 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.baseEditVersion, 2);
    assert.equal('baseEditVersion' in ok.updates, false);
  }
  const none = validateDocumentUpdate({ content: 'x' });
  assert.equal(none.ok && none.baseEditVersion, undefined);
  for (const bad of ['2', -1, 1.2, null]) assert.equal(validateDocumentUpdate({ content: 'x', baseEditVersion: bad }).ok, false);
});
