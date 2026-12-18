'use client';

import { useCallback } from 'react';
import type { MutableRefObject } from 'react';
import type { ForceGraphNode, ForceGraphLink, ClusterInfo } from '@/types/memo-graph';
import { NODE_COLOR, LINK_TITLE, LINK_DASHED, LINK_SEMANTIC, convexHull, hullColor } from '@/lib/utils/graph-hull';

interface PainterOptions {
  nodes: ForceGraphNode[];
  clusters: ClusterInfo[];
  selectedIdsRef: MutableRefObject<Set<string>>;
  /** 메모별 연결 수 — 노드 크기(옵시디언처럼 연결이 많을수록 큼) */
  degree: Map<string, number>;
  /** 마우스를 올린 메모 */
  hoverNodeId?: string | null;
  /** 마우스를 올린 메모 + 이웃 — 있으면 그 밖은 흐리게 */
  hoverHighlightIds?: Set<string> | null;
  visibleNodeIds?: Set<string> | null;
  relatedNodeIds?: Set<string> | null;
  showClusters?: boolean;
}

// 이름은 확대할수록 서서히 나타난다(옵시디언 text fade) — 이 배율부터 보이기 시작해 +0.8 에서 다 보임
const LABEL_FADE_FROM = 1.1;
const LABEL_MAX = 20;

/** 연결 수 → 반지름(그래프 좌표) */
export function nodeRadius(deg: number): number {
  return 2.6 + Math.min(Math.sqrt(deg) * 1.4, 5.4);
}

export function useMemoGraphPainter({
  nodes,
  clusters,
  selectedIdsRef,
  degree,
  hoverNodeId = null,
  hoverHighlightIds = null,
  visibleNodeIds = null,
  relatedNodeIds = null,
  showClusters = false,
}: PainterOptions) {
  const paintNode = useCallback((node: object, ctx: CanvasRenderingContext2D, globalScale: number) => {
    const n = node as ForceGraphNode & { x: number; y: number };
    const color = NODE_COLOR[n.color] ?? NODE_COLOR.default;
    const isMulti = selectedIdsRef.current.has(n.id);
    const isVisible = !visibleNodeIds || visibleNodeIds.has(n.id);
    const isRelated = !relatedNodeIds || relatedNodeIds.has(n.id);
    // 강조는 보이는 노드에만(로컬 범위 밖 노드를 밝히지 않음), 선택된 메모는 흐리게 하지 않음
    const isHovered = isVisible && !!hoverHighlightIds?.has(n.id);
    const dimmedByHover = !!hoverHighlightIds && !isHovered && !isMulti;
    const base = nodeRadius(degree.get(n.id) ?? 0);
    const r = isMulti ? base + 1.6 : base;
    const alpha = dimmedByHover ? '33' : isVisible ? (isRelated ? 'DD' : '66') : '24';

    if (isMulti || isHovered) { ctx.shadowColor = color; ctx.shadowBlur = isMulti ? 12 : 8; }
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = isMulti || (isHovered && hoverHighlightIds) ? color : color + alpha;
    ctx.fill();
    if (isMulti) {
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // 이름: 노드 아래. 확대할수록 나타나고, 선택·강조된 메모는 항상 보인다
    const fade = Math.max(0, Math.min(1, (globalScale - LABEL_FADE_FROM) / 0.8));
    const emphasized = isMulti || isHovered || (!!relatedNodeIds && relatedNodeIds.has(n.id));
    const labelAlpha = isMulti || isHovered ? 1 : dimmedByHover ? fade * 0.25 : emphasized ? 1 : fade;
    if (labelAlpha <= 0.02) return;
    const label = n.title.length > LABEL_MAX ? n.title.slice(0, LABEL_MAX) + '…' : n.title;
    const fontPx = Math.max(4.5, 11 / globalScale);
    ctx.font = `500 ${fontPx}px "Paperlogy", "Noto Sans KR", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.globalAlpha = labelAlpha;
    ctx.fillStyle = isMulti ? '#0F172A' : isVisible ? '#334155' : 'rgba(148, 163, 184, 0.6)';
    ctx.fillText(label, n.x, n.y + r + 2);
    ctx.globalAlpha = 1;
  }, [degree, hoverHighlightIds, relatedNodeIds, selectedIdsRef, visibleNodeIds]);

  const paintLink = useCallback((link: object, ctx: CanvasRenderingContext2D) => {
    const l = link as ForceGraphLink & { source: ForceGraphNode; target: ForceGraphNode };
    const sx = l.source.x ?? 0, sy = l.source.y ?? 0;
    const tx = l.target.x ?? 0, ty = l.target.y ?? 0;
    const isTitle    = l.type === 'title';
    const isSemantic = l.type === 'semantic';
    const sourceId = l.source.id;
    const targetId = l.target.id;
    const isVisible = !visibleNodeIds ||
      (visibleNodeIds.has(sourceId) && visibleNodeIds.has(targetId));
    const isRelated = !relatedNodeIds ||
      (relatedNodeIds.has(sourceId) && relatedNodeIds.has(targetId));
    // 마우스를 올린 메모에 붙은 선만 밝게(옵시디언 강조)
    const hoverOn = !!hoverHighlightIds;
    // 마우스를 올린 메모에 직접 붙은 선만(이웃끼리의 선은 강조하지 않음)
    const touchesHover = hoverOn && (sourceId === hoverNodeId || targetId === hoverNodeId);

    ctx.setLineDash(isTitle ? [] : [3, 4]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(tx, ty);
    ctx.strokeStyle = isVisible
      ? (isTitle ? LINK_TITLE : isSemantic ? LINK_SEMANTIC : LINK_DASHED)
      : 'rgba(203, 213, 225, 0.25)';
    ctx.globalAlpha = hoverOn ? (touchesHover ? 1 : 0.12) : isVisible ? (isRelated ? 1 : 0.45) : 0.22;
    ctx.lineWidth = touchesHover ? 1.6 : isRelated ? 1.1 : 0.9;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  }, [hoverHighlightIds, hoverNodeId, relatedNodeIds, visibleNodeIds]);

  const paintHulls = useCallback((ctx: CanvasRenderingContext2D) => {
    if (!showClusters || clusters.length === 0) return;
    const nodeMap = new Map<string, ForceGraphNode>();
    nodes.forEach((n) => nodeMap.set(n.id, n));

    clusters.forEach((cluster) => {
      const pts = cluster.clusterIds
        .map((id) => nodeMap.get(id))
        .filter((n): n is ForceGraphNode => !!n && n.x != null && n.y != null)
        .map((n) => ({ x: n.x!, y: n.y! }));

      if (pts.length < 2) return;
      const hull = pts.length === 2 ? pts : convexHull(pts);
      if (hull.length < 2) return;

      const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
      const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
      const pad = 20;

      if (hull.length === 2) {
        // 두 메모 묶음·일직선 묶음은 면적 0이라 fill이 안 보인다 → 끝이 둥근 굵은 띠(폭 = 여백 2배)
        ctx.beginPath();
        ctx.moveTo(hull[0].x, hull[0].y);
        ctx.lineTo(hull[1].x, hull[1].y);
        ctx.strokeStyle = hullColor();
        ctx.lineWidth = pad * 2;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.lineCap = 'butt';
      } else {
        const expanded = hull.map((p) => {
          const dx = p.x - cx, dy = p.y - cy;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          return { x: p.x + (dx / len) * pad, y: p.y + (dy / len) * pad };
        });
        ctx.beginPath();
        ctx.moveTo(expanded[0].x, expanded[0].y);
        for (let i = 1; i < expanded.length; i++) ctx.lineTo(expanded[i].x, expanded[i].y);
        ctx.closePath();
        ctx.fillStyle = hullColor();
        ctx.fill();
      }

      if (cluster.name) {
        ctx.font = `500 4.5px "Paperlogy", "Noto Sans KR", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(100, 116, 139, 0.7)';
        ctx.fillText(cluster.name, cx, cy);
      }
    });
  }, [clusters, nodes, showClusters]);

  return { paintNode, paintLink, paintHulls };
}
