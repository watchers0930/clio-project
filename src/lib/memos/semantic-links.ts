/**
 * 메모 그래프 의미 연결 고르기 — 두 메모가 '서로' 상대를 가장 비슷한 상위 topK 개(minSim 이상) 안에 넣을 때만 연결한다.
 *
 * 왜 고정 기준(0.70)이 아닌가: 사용자마다 유사도 분포가 크게 다르다(12-18 운영 실측 — 관리자 메모 21개 중앙값 0.25 라
 * 0.70 으로는 의미 연결 0개, 대장 메모 22개는 중앙값 0.42).
 * 왜 '서로'인가: 한쪽만 골라도 연결하면 비슷한 메모가 많은 사용자는 허브로 선이 몰려 전부 한 덩어리가 된다
 * (대장 메모 22개: 한쪽 상위3 → 선 42·덩어리 1개(22개 전부) / 서로 상위3 → 선 22·덩어리 6·5·4·3·고립 4, 기존 0.70 → 선 16·고립 8).
 * 상대 기준이라 분포가 다른 사용자도 따로 조정하지 않고, 메모 하나의 연결은 topK 개를 넘지 않는다.
 */
export interface SimilarityPair {
  a: string;
  b: string;
  sim: number;
}

export function pickSemanticLinks(pairs: SimilarityPair[], minSim: number, topK: number): SimilarityPair[] {
  const byNode = new Map<string, SimilarityPair[]>();
  for (const p of pairs) {
    if (!(p.sim >= minSim)) continue;
    (byNode.get(p.a) ?? byNode.set(p.a, []).get(p.a)!).push(p);
    (byNode.get(p.b) ?? byNode.set(p.b, []).get(p.b)!).push(p);
  }
  // 각 메모가 고른 상위 topK — 같은 쌍을 양쪽이 모두 고르면(2번) 연결
  const votes = new Map<SimilarityPair, number>();
  byNode.forEach((list) => {
    [...list].sort((x, y) => y.sim - x.sim).slice(0, topK).forEach((p) => votes.set(p, (votes.get(p) ?? 0) + 1));
  });
  return [...votes].filter(([, n]) => n >= 2).map(([p]) => p).sort((x, y) => y.sim - x.sim);
}
