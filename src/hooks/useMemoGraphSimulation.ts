'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { ForceGraphMethods } from 'react-force-graph-2d';
import type { ForceGraphNode, GraphLink } from '@/types/memo-graph';

type FgRef = MutableRefObject<ForceGraphMethods<Record<string, unknown>, Record<string, unknown>> | undefined>;
type SimNode = { x?: number; y?: number; vx?: number; vy?: number };

// 옵시디언 그래프처럼 — 노드끼리 밀어내고(반발), 연결은 당기고, 약한 중심 힘이 연결 없는 메모를 바깥 고리로 모은다.
// 힘을 끄거나 위치를 고정하지 않는다(끌면 이웃이 따라 출렁이고, 라이브러리가 15초 뒤 스스로 멈춤 — force-graph cooldownTime 기본).
const CHARGE = -90;
const CHARGE_MAX_DISTANCE = 300;
const LINK_DISTANCE = 50;
const GRAVITY = 0.06;
// 이만큼 움직인 뒤 한 번 화면에 맞춘다(그 전에 사용자가 확대·이동했으면 건너뜀)
const FIT_AFTER_TICKS = 40;

const endId = (e: unknown) => (typeof e === 'string' ? e : (e as { id: string }).id);

/** 중심(0,0)으로 약하게 끌어당기는 힘 — 연결 없는 메모가 화면 밖으로 흩어지지 않고 바깥 고리에 머문다 */
function gravityForce(strength: number) {
  let nodes: SimNode[] = [];
  const force = (alpha: number) => {
    for (const n of nodes) {
      n.vx = (n.vx ?? 0) - (n.x ?? 0) * strength * alpha;
      n.vy = (n.vy ?? 0) - (n.y ?? 0) * strength * alpha;
    }
  };
  force.initialize = (ns: SimNode[]) => { nodes = ns; };
  return force;
}

/**
 * 메모 그래프 물리·상호작용 — 힘 설정, 노드별 연결 수(크기), 마우스를 올린 메모와 이웃 강조, 첫 화면 맞춤.
 * links 는 화면에 보이는 연결(슬라이더로 거른 것)을 받는다 — 크기·강조가 보이는 선과 어긋나지 않게.
 * 그리기는 useMemoGraphPainter, 화면 구성은 MemoGraphView.
 */
export function useMemoGraphSimulation({ fgRef, nodes, links, onTick }: {
  fgRef: FgRef;
  nodes: ForceGraphNode[];
  links: GraphLink[];
  /** 엔진이 움직일 때마다(클러스터 이름 위치 갱신 등) */
  onTick?: () => void;
}) {
  const neighbors = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const l of links) {
      const s = endId(l.source), t = endId(l.target);
      (map.get(s) ?? map.set(s, new Set()).get(s)!).add(t);
      (map.get(t) ?? map.set(t, new Set()).get(t)!).add(s);
    }
    return map;
  }, [links]);

  const degree = useMemo(() => {
    const map = new Map<string, number>();
    neighbors.forEach((set, id) => map.set(id, set.size));
    return map;
  }, [neighbors]);

  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);
  const onNodeHover = useCallback((node: object | null) => {
    setHoverNodeId(node ? (node as ForceGraphNode).id : null);
  }, []);

  /** 마우스를 올린 메모 + 이웃(그 밖은 흐리게) — 올린 메모가 없으면 null */
  const hoverHighlightIds = useMemo(() => {
    if (!hoverNodeId) return null;
    return new Set<string>([hoverNodeId, ...(neighbors.get(hoverNodeId) ?? [])]);
  }, [hoverNodeId, neighbors]);

  // 힘 설정은 엔진이 실제로 돌기 시작한 순간에 — 그래프가 늦게 떠도 빠지지 않게(타이머로 하면 ref 가 비어 있을 수 있음)
  const configuredRef = useRef(false);
  useEffect(() => { configuredRef.current = false; }, [nodes, links]);
  // 화면 맞춤은 메모 목록이 바뀔 때만 다시(슬라이더로 선만 바뀌면 사용자가 보던 화면 유지)
  const fitDoneRef = useRef(false);
  const ticksRef = useRef(0);
  const userMovedRef = useRef(false);
  useEffect(() => { fitDoneRef.current = false; ticksRef.current = 0; userMovedRef.current = false; }, [nodes]);

  const onEngineTick = useCallback(() => {
    const fg = fgRef.current;
    if (!fg) return;
    if (!configuredRef.current) {
      configuredRef.current = true;
      const charge = fg.d3Force('charge') as { strength?: (v: number) => { distanceMax?: (v: number) => void } } | undefined;
      charge?.strength?.(CHARGE)?.distanceMax?.(CHARGE_MAX_DISTANCE);
      const link = fg.d3Force('link') as { distance?: (v: number) => void } | undefined;
      link?.distance?.(LINK_DISTANCE);
      fg.d3Force('gravity', gravityForce(GRAVITY) as unknown as Parameters<typeof fg.d3Force>[1]);
      fg.d3ReheatSimulation();
    }
    ticksRef.current += 1;
    if (!fitDoneRef.current && ticksRef.current >= FIT_AFTER_TICKS) {
      fitDoneRef.current = true;
      if (!userMovedRef.current) fg.zoomToFit(400, 60);
    }
    onTick?.();
  }, [fgRef, onTick]);

  /** 사용자가 직접 확대·이동하면 자동 맞춤을 하지 않는다 */
  const markUserInteracted = useCallback(() => { userMovedRef.current = true; }, []);

  return { degree, hoverNodeId, hoverHighlightIds, onNodeHover, onEngineTick, markUserInteracted };
}
