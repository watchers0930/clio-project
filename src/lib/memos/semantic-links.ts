/**
 * 메모 그래프 의미 연결 고르기 — 메모마다 가장 비슷한 상위 topK 개(minSim 이상)를 고르고,
 * 두 메모 중 한쪽이라도 상대를 고르면 연결한다.
 *
 * 왜 고정 기준(0.70)이 아닌가: text-embedding 유사도는 운영 메모 기준 중앙값 0.25, 내용상 관련 있는 쌍이 0.45~0.6대라
 * 0.70 으로는 의미 연결이 사실상 0개였다(12-18 운영 21개 메모 실측). 상위 k 방식은 메모가 늘어도
 * 메모 하나가 고르는 연결 수가 topK 로 묶여 선이 폭증하지 않는다(옵시디언처럼 성긴 그물).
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
  const chosen = new Set<SimilarityPair>();
  byNode.forEach((list) => {
    [...list].sort((x, y) => y.sim - x.sim).slice(0, topK).forEach((p) => chosen.add(p));
  });
  return [...chosen].sort((x, y) => y.sim - x.sim);
}
