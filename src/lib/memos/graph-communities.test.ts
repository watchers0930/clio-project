import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectCommunities, type WeightedEdge } from '@/lib/memos/graph-communities';

const clique = (ids: string[], w = 1): WeightedEdge[] =>
  ids.flatMap((a, i) => ids.slice(i + 1).map((b) => ({ a, b, w })));
const shape = (groups: string[][]) => groups.map((g) => g.join(',')).sort();

test('촘촘한 두 무리 사이에 선 하나 — 연결 요소면 한 묶음, 여기서는 두 묶음(12-18 운영 관리자 16개 한 덩어리 반례)', () => {
  const edges = [...clique(['A', 'B', 'C', 'D']), ...clique(['E', 'F', 'G', 'H']), { a: 'D', b: 'E', w: 0.4 }];
  const got = detectCommunities(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], edges);
  assert.deepEqual(shape(got), ['A,B,C,D', 'E,F,G,H']);
});

test('같은 그래프는 입력 순서가 달라도 같은 묶음(묶음 이름 캐시 유지)', () => {
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'];
  const edges = [...clique(['m1', 'm2', 'm3'], 0.6), ...clique(['m4', 'm5', 'm6'], 0.5), { a: 'm3', b: 'm4', w: 0.45 }, { a: 'm6', b: 'm7', w: 0.42 }];
  const a = detectCommunities(ids, edges);
  const b = detectCommunities([...ids].reverse(), [...edges].reverse().map((e) => ({ a: e.b, b: e.a, w: e.w })));
  assert.deepEqual(shape(a), shape(b));
});

test('선 방향을 뒤집고 같은 쌍의 중복 선 순서를 바꿔도 같은 묶음(코덱스 MED — 합산 순서 고정)', () => {
  const ids = ['p', 'q', 'r', 's', 't', 'u'];
  const edges: WeightedEdge[] = [
    ...clique(['p', 'q', 'r'], 0.1 + 0.2), ...clique(['s', 't', 'u'], 0.3),
    { a: 'r', b: 's', w: 0.1 }, { a: 'r', b: 's', w: 0.2 }, { a: 'p', b: 'q', w: 0.7 },
  ];
  const flipped = [...edges].reverse().map((e) => ({ a: e.b, b: e.a, w: e.w }));
  assert.deepEqual(shape(detectCommunities(ids, edges)), shape(detectCommunities(ids, flipped)));
});

test('홀로 남은 메모는 묶음에 넣지 않고, 선이 없으면 묶음도 없다', () => {
  assert.deepEqual(detectCommunities(['A', 'B', 'C'], []), []);
  const got = detectCommunities(['A', 'B', 'C'], [{ a: 'A', b: 'B', w: 0.5 }]);
  assert.deepEqual(shape(got), ['A,B']);
});

test('모르는 메모·자기 자신·가중치 0 이하 선은 무시', () => {
  const got = detectCommunities(['A', 'B'], [{ a: 'A', b: 'Z', w: 1 }, { a: 'A', b: 'A', w: 1 }, { a: 'A', b: 'B', w: 0 }, { a: 'A', b: 'B', w: Number.NaN }]);
  assert.deepEqual(got, []);
});

test('모든 메모는 많아야 한 묶음에만 들어간다(규모 300개)', () => {
  const ids = Array.from({ length: 300 }, (_, i) => `n${String(i).padStart(3, '0')}`);
  const edges: WeightedEdge[] = [];
  ids.forEach((a, i) => { for (const d of [1, 2, 7]) edges.push({ a, b: ids[(i + d) % 300], w: 0.4 + ((i * d) % 5) / 10 }); });
  const t0 = performance.now();
  const got = detectCommunities(ids, edges);
  assert.ok(performance.now() - t0 < 1000);
  const all = got.flat();
  assert.equal(new Set(all).size, all.length);
  assert.ok(got.length > 1, '긴 고리 하나가 한 묶음으로 뭉치지 않는다');
});
