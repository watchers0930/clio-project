import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSemanticLinks } from '@/lib/memos/semantic-links';

const key = (p: { a: string; b: string }) => [p.a, p.b].sort().join('-');

test('기준 미만은 버리고, 메모마다 상위 k 개 — 한쪽이라도 고르면 연결', () => {
  const pairs = [
    { a: 'A', b: 'B', sim: 0.58 },
    { a: 'A', b: 'C', sim: 0.47 },
    { a: 'A', b: 'D', sim: 0.45 },
    { a: 'C', b: 'D', sim: 0.30 }, // 기준 미만
    { a: 'B', b: 'C', sim: 0.41 },
  ];
  const k1 = pickSemanticLinks(pairs, 0.4, 1).map(key).sort();
  // A→B, B→A(B 최고 0.58), C→A(0.47), D→A(0.45)
  assert.deepEqual(k1, ['A-B', 'A-C', 'A-D']);
  const k2 = pickSemanticLinks(pairs, 0.4, 2).map(key).sort();
  assert.deepEqual(k2, ['A-B', 'A-C', 'A-D', 'B-C']);
  assert.equal(pickSemanticLinks(pairs, 0.6, 3).length, 0);
});

test('운영 실측 분포(관리자 메모)에서 0.70 기준은 1개, 상위 3개·0.40 은 관련 쌍을 잡는다', () => {
  const pairs = [
    { a: 'voice1', b: 'voice2', sim: 0.706 },
    { a: 'voice1', b: 'ext', sim: 0.582 },
    { a: 'ext', b: 'mobile', sim: 0.575 },
    { a: 'voice1', b: 'mobile', sim: 0.54 },
    { a: 'patent', b: 'insurance', sim: 0.473 },
    { a: 'x', b: 'y', sim: 0.25 },
  ];
  assert.equal(pickSemanticLinks(pairs, 0.7, 99).length, 1);
  const picked = pickSemanticLinks(pairs, 0.4, 3).map(key);
  assert.ok(picked.includes('insurance-patent'));
  assert.ok(!picked.includes('x-y'));
});

test('메모가 많아도 한 메모가 고르는 연결은 k 개로 묶인다', () => {
  const pairs = Array.from({ length: 50 }, (_, i) => ({ a: 'hub', b: `n${i}`, sim: 0.5 + i / 1000 }));
  const picked = pickSemanticLinks(pairs, 0.4, 3);
  // hub 가 고른 3개 + 각 n 이 hub 를 고름(각자 유일 후보) → 50 개(그물은 n 쪽 선택)
  assert.equal(picked.length, 50);
  const hubChosen = [...pairs].sort((x, y) => y.sim - x.sim).slice(0, 3).map(key);
  hubChosen.forEach((k) => assert.ok(picked.map(key).includes(k)));
});
