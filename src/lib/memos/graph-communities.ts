/**
 * 메모 그래프 클러스터 — 선으로 이어진 무리 전부(연결 요소)가 아니라 '서로 촘촘하게 엮인 무리'로 나눈다(Louvain, 모듈성 최대화).
 *
 * 왜 연결 요소가 아닌가: 제목 연결과 의미 연결이 섞이면 무리 사이에 선 하나만 있어도 묶음이 합쳐진다
 * (12-18 운영 실측 — 관리자 메모 연결된 16개가 전부 한 묶음, 클러스터 보기·AI 묶음 이름이 무의미).
 * 결정적: 메모 id 순서로 처리하고 동점이면 지금 묶음을 유지 — 같은 그래프는 늘 같은 묶음(묶음 이름 캐시가 유지된다).
 * 가중치 = 연결 similarity. 홀로 남은 메모(묶음 크기 1)는 돌려주지 않는다.
 */
export interface WeightedEdge {
  a: string;
  b: string;
  w: number;
}

const MAX_PASSES = 50;
const EPS = 1e-12;

/** 한 단계: 각 노드를 이웃 묶음 중 모듈성 이득이 가장 큰 곳으로 옮긴다. comm[i] = 노드 i의 묶음 번호 */
function moveNodes(adj: Map<number, number>[], k: number[], m2: number): { comm: number[]; moved: boolean } {
  const n = adj.length;
  const comm = Array.from({ length: n }, (_, i) => i);
  const tot = [...k];
  let moved = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      const cur = comm[i];
      const toComm = new Map<number, number>();
      adj[i].forEach((w, j) => {
        if (j !== i) toComm.set(comm[j], (toComm.get(comm[j]) ?? 0) + w);
      });
      tot[cur] -= k[i];
      const gain = (c: number) => (toComm.get(c) ?? 0) - (tot[c] * k[i]) / m2;
      let best = cur;
      let bestGain = gain(cur);
      [...toComm.keys()].sort((x, y) => x - y).forEach((c) => {
        const g = gain(c);
        if (g > bestGain + EPS) { best = c; bestGain = g; }
      });
      tot[best] += k[i];
      if (best !== cur) { comm[i] = best; changed = true; moved = true; }
    }
    if (!changed) break;
  }
  return { comm, moved };
}

export function detectCommunities(ids: string[], edges: WeightedEdge[]): string[][] {
  const nodeIds = [...new Set(ids)].sort();
  const index = new Map(nodeIds.map((id, i) => [id, i] as const));
  // 0단계 그래프: 같은 쌍의 선은 합치고 자기 자신·모르는 메모·가중치 0 이하는 버린다
  let adj: Map<number, number>[] = nodeIds.map(() => new Map());
  // 양 끝을 정렬한 (작은 id, 큰 id, 가중치) 순서로 더한다 — 입력 방향·순서가 달라도 부동소수 합이 같다
  edges
    .filter(({ w }) => w > 0)
    .map(({ a, b, w }) => (a <= b ? { a, b, w } : { a: b, b: a, w }))
    .sort((x, y) => (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : x.b > y.b ? 1 : x.w - y.w))
    .forEach(({ a, b, w }) => {
      const i = index.get(a), j = index.get(b);
      if (i === undefined || j === undefined || i === j || !(w > 0)) return;
      adj[i].set(j, (adj[i].get(j) ?? 0) + w);
      adj[j].set(i, (adj[j].get(i) ?? 0) + w);
    });
  // self[i]: 묶음 안쪽 가중치(합친 뒤 단계에서 생김). 차수 k = 2·self + 이웃 가중치 합
  let self: number[] = nodeIds.map(() => 0);
  let members: number[][] = nodeIds.map((_, i) => [i]);

  for (;;) {
    const k = adj.map((m, i) => 2 * self[i] + [...m.values()].reduce((s, w) => s + w, 0));
    const m2 = k.reduce((s, x) => s + x, 0);
    if (m2 === 0) break;
    const { comm, moved } = moveNodes(adj, k, m2);
    if (!moved) break;
    // 묶음을 한 노드로 합친다
    const renum = new Map<number, number>();
    comm.forEach((c) => { if (!renum.has(c)) renum.set(c, renum.size); });
    const size = renum.size;
    const nextAdj: Map<number, number>[] = Array.from({ length: size }, () => new Map());
    const nextSelf = new Array<number>(size).fill(0);
    const nextMembers: number[][] = Array.from({ length: size }, () => []);
    adj.forEach((m, i) => {
      const ci = renum.get(comm[i])!;
      nextSelf[ci] += self[i];
      nextMembers[ci].push(...members[i]);
      m.forEach((w, j) => {
        const cj = renum.get(comm[j])!;
        if (ci === cj) { if (i < j) nextSelf[ci] += w; }
        else nextAdj[ci].set(cj, (nextAdj[ci].get(cj) ?? 0) + w);
      });
    });
    adj = nextAdj;
    self = nextSelf;
    members = nextMembers;
  }

  return members
    .filter((m) => m.length >= 2)
    .map((m) => m.map((i) => nodeIds[i]).sort());
}
