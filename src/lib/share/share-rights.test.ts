import test from 'node:test';
import assert from 'node:assert/strict';
import { decideExternalShareRight } from './share-rights';

const ME = 'me';
const active = (role: string) => ({ role, is_active: true });

test('작성자·업로더는 역할과 관계없이 외부 공개 가능', () => {
  for (const role of ['user', 'manager', 'admin']) {
    assert.equal(decideExternalShareRight(ME, { user: active(role), owner: { ownerId: ME, gmail: false } }), 'ok', role);
  }
  assert.equal(decideExternalShareRight(ME, { user: active('user'), owner: { ownerId: ME, gmail: true } }), 'ok', '본인 Gmail');
});

test('같은 부서 직원·매니저 등 남의 것은 거부(대장 결정), 관리자만 허용', () => {
  assert.equal(decideExternalShareRight(ME, { user: active('user'), owner: { ownerId: 'other', gmail: false } }), 'denied');
  assert.equal(decideExternalShareRight(ME, { user: active('manager'), owner: { ownerId: 'other', gmail: false } }), 'denied');
  assert.equal(decideExternalShareRight(ME, { user: active('admin'), owner: { ownerId: 'other', gmail: false } }), 'ok');
});

test('남의 Gmail 메일은 관리자도 거부', () => {
  assert.equal(decideExternalShareRight(ME, { user: active('admin'), owner: { ownerId: 'other', gmail: true } }), 'denied');
});

test('비활성·없는 계정은 거부(퇴사 후 기존 링크도 닫힘), 없는 대상은 missing', () => {
  assert.equal(decideExternalShareRight(ME, { user: { role: 'admin', is_active: false }, owner: { ownerId: ME, gmail: false } }), 'denied');
  assert.equal(decideExternalShareRight(ME, { user: { role: 'admin', is_active: null }, owner: { ownerId: ME, gmail: false } }), 'denied');
  assert.equal(decideExternalShareRight(ME, { user: null, owner: { ownerId: ME, gmail: false } }), 'denied');
  assert.equal(decideExternalShareRight(ME, { user: active('admin'), owner: null }), 'missing', '관리자라도 없는 id 로는 못 만듦');
  assert.equal(decideExternalShareRight(ME, { user: active('user'), owner: { ownerId: null, gmail: false } }), 'denied', '작성자 없는(탈퇴) 문서');
});
