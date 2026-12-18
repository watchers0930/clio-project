import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSemanticLinks } from '@/lib/memos/semantic-links';

const key = (p: { a: string; b: string }) => [p.a, p.b].sort().join('-');

test('기준 미만은 버리고, 서로 상위 k 안에 넣은 쌍만 연결', () => {
  const pairs = [
    { a: 'A', b: 'B', sim: 0.58 },
    { a: 'A', b: 'C', sim: 0.47 },
    { a: 'A', b: 'D', sim: 0.45 },
    { a: 'C', b: 'D', sim: 0.30 }, // 기준 미만
    { a: 'B', b: 'C', sim: 0.41 },
  ];
  // k=1: A→B, B→A 서로 → A-B 만. C·D 는 A 를 골랐지만 A 는 B 를 골라 '서로'가 아님
  assert.deepEqual(pickSemanticLinks(pairs, 0.4, 1).map(key), ['A-B']);
  // k=2: A→{B,C}, B→{A,C}, C→{A,B}, D→{A} → A-B, A-C, B-C (A-D 는 A 가 고르지 않음)
  assert.deepEqual(pickSemanticLinks(pairs, 0.4, 2).map(key).sort(), ['A-B', 'A-C', 'B-C']);
  assert.equal(pickSemanticLinks(pairs, 0.6, 3).length, 0);
});

test('허브 메모로 선이 몰려 전부 한 덩어리가 되지 않는다(대장 메모 실측 반례)', () => {
  // hub 와 50개가 모두 비슷 — 한쪽만 골라도 연결하면 50개 선이 hub 로 몰렸다
  const pairs = Array.from({ length: 50 }, (_, i) => ({ a: 'hub', b: `n${i}`, sim: 0.5 + i / 1000 }));
  const picked = pickSemanticLinks(pairs, 0.4, 3);
  assert.equal(picked.length, 3); // hub 가 고른 3개만(각 n 은 hub 를 골랐고 hub 도 그들을 고름)
  picked.forEach((p) => assert.ok(p.sim >= 0.547));
});

test('한 메모의 연결은 k 개를 넘지 않는다', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `m${i}`);
  const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b, j) => ({ a, b, sim: 0.4 + ((i * 7 + j * 3) % 50) / 100 })));
  const picked = pickSemanticLinks(pairs, 0.4, 3);
  const deg = new Map<string, number>();
  picked.forEach((p) => { deg.set(p.a, (deg.get(p.a) ?? 0) + 1); deg.set(p.b, (deg.get(p.b) ?? 0) + 1); });
  deg.forEach((d) => assert.ok(d <= 3));
});
