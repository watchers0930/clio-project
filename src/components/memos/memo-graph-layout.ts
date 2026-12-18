import type { ClusterInfo, ForceGraphNode } from '@/types/memo-graph';

export interface ClusterLabelPosition {
  key: string;
  name: string;
  x: number;
  y: number;
  ids: string[];
}

/** 클러스터 중심(그래프 좌표)을 화면 좌표로 변환한 라벨 위치 목록 */
export function computeClusterLabelPositions(
  clusters: ClusterInfo[],
  nodes: ForceGraphNode[],
  toScreen: (x: number, y: number) => { x: number; y: number } | undefined,
): ClusterLabelPosition[] {
  return clusters
    .map((cluster) => {
      const pts = cluster.clusterIds
        .map((id) => nodes.find((node) => node.id === id) as ForceGraphNode | undefined)
        .filter((node): node is ForceGraphNode => !!node && node.x != null && node.y != null);

      if (pts.length < 2) return null;

      const cx = pts.reduce((sum, node) => sum + (node.x ?? 0), 0) / pts.length;
      const cy = pts.reduce((sum, node) => sum + (node.y ?? 0), 0) / pts.length;
      const screen = toScreen(cx, cy);

      if (!screen) return null;

      return {
        key: [...cluster.clusterIds].sort().join(','),
        name: cluster.name ?? `클러스터 ${cluster.clusterIds.length}`,
        x: screen.x,
        y: screen.y,
        ids: cluster.clusterIds,
      } satisfies ClusterLabelPosition;
    })
    .filter((item): item is ClusterLabelPosition => item !== null);
}
