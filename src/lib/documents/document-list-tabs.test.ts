import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_TAB, buildListTabs, documentCategoryLabel, OTHER_CATEGORY, UNKNOWN_AUTHOR } from './document-list-tabs';
import { BUILTIN_WEEKLY_REPORT_TEMPLATE_ID } from '@/lib/templates/builtin-registry';

test('빌트인 양식은 저장된 양식명으로 분류된다(DB 조인 이름이 비어도)', () => {
  assert.equal(documentCategoryLabel({ title: '주간업무 (2026-12-11 생성)', input_values: { __template_name: '주간업무' } }, null), '주간업무');
  assert.equal(documentCategoryLabel({ title: 'x', template_id: BUILTIN_WEEKLY_REPORT_TEMPLATE_ID }, null), '주간업무');
});

test('커스텀 양식은 DB 이름, 이름이 없거나 판정 불가면 기타', () => {
  const customId = '6a3c0a5e-1111-4222-8333-444455556666';
  assert.equal(documentCategoryLabel({ title: '회의', template_id: customId }, '회의록'), '회의록');
  assert.equal(documentCategoryLabel({ title: '회의', template_id: customId }, null), OTHER_CATEGORY);
  assert.equal(documentCategoryLabel({ title: '메모', content: '본문만' }, null), OTHER_CATEGORY);
});

const docs = [
  { id: '1', category: '주간업무', author: '김동의' },
  { id: '2', category: '주간업무', author: '박세영' },
  { id: '3', category: '주간업무', author: '박세영' },
  { id: '4', category: '품의서', author: '김동의' },
  { id: '5', category: null, author: null },
];

test('종류 탭은 개수 많은 순, 작성자 탭은 고른 종류 안에서만 센다', () => {
  const r = buildListTabs(docs, '주간업무', ALL_TAB);
  assert.deepEqual(r.categoryTabs.map((t) => [t.label, t.count]), [['주간업무', 3], [OTHER_CATEGORY, 1], ['품의서', 1]]);
  assert.deepEqual(r.authorTabs.map((t) => [t.label, t.count]), [['박세영', 2], ['김동의', 1]]);
  assert.equal(r.visible.length, 3);
});

test('종류 > 작성자로 거른 문서만 보인다', () => {
  const r = buildListTabs(docs, '주간업무', '김동의');
  assert.deepEqual(r.visible.map((d) => d.id), ['1']);
});

test('고른 작성자가 새 종류에 없으면 전체로 본다(빈 화면에 갇히지 않음)', () => {
  const r = buildListTabs(docs, '품의서', '박세영');
  assert.equal(r.author, ALL_TAB);
  assert.deepEqual(r.visible.map((d) => d.id), ['4']);
});

test('사라진 종류는 전체로, 작성자 없는 문서는 작성자 미상 탭', () => {
  const r = buildListTabs(docs, '견적서', UNKNOWN_AUTHOR);
  assert.equal(r.category, ALL_TAB);
  assert.equal(r.author, UNKNOWN_AUTHOR);
  assert.deepEqual(r.visible.map((d) => d.id), ['5']);
});
