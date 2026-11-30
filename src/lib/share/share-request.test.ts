import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShareCreate } from './share-request';

const ID = '0f13b768-1234-4abc-8def-0123456789ab';

test('정상 요청 — 공유 창이 보내는 형태', () => {
  assert.deepEqual(parseShareCreate({ resourceType: 'document', resourceId: ID, title: '계약서', expiresInDays: 7, password: 'pw-1130' }), {
    resourceType: 'document', resourceId: ID, title: '계약서', expiresInDays: 7, password: 'pw-1130',
  });
  // 만료 없음·비밀번호 없음은 필드를 빼고 보낸다
  assert.deepEqual(parseShareCreate({ resourceType: 'file', resourceId: ID }), {
    resourceType: 'file', resourceId: ID, title: null, expiresInDays: null, password: null,
  });
});

test('대상 종류·id 위조 거부', () => {
  for (const body of [
    null, 'x', {},
    { resourceType: 'memo', resourceId: ID },
    { resourceType: 'document', resourceId: 'abc' },
    { resourceType: 'document', resourceId: `${ID}' or 1=1` },
    { resourceType: ['document'], resourceId: ID },
  ]) assert.equal(typeof parseShareCreate(body), 'string', JSON.stringify(body));
});

test('만료 기간은 정수 1~365', () => {
  for (const d of [-1, 1.5, 366, '7', Number.NaN, Infinity]) {
    assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, expiresInDays: d }), 'string', String(d));
  }
  for (const d of [1, 365]) {
    const r = parseShareCreate({ resourceType: 'document', resourceId: ID, expiresInDays: d });
    assert.equal(typeof r === 'object' && r.expiresInDays, d);
  }
});

test('제목·비밀번호 형식', () => {
  const long = parseShareCreate({ resourceType: 'file', resourceId: ID, title: 'a'.repeat(255) });
  assert.equal(typeof long === 'object' && long.title?.length, 200, '긴 파일명은 잘라서 허용');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, title: 3 }), 'string');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, password: { $ne: '' } }), 'string');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, password: 'p'.repeat(73) }), 'string', '72바이트 초과');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, password: '가'.repeat(25) }), 'string', '한글 25자=75바이트');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, password: '12345' }), 'string', '6자 미만');
  assert.equal(typeof parseShareCreate({ resourceType: 'document', resourceId: ID, password: '123456' }), 'object');
});
