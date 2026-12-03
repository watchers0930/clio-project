'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import type { ShareResourceType } from '@/lib/share/share-request';

export interface ShareLinkItem {
  token: string;
  resourceType: string;
  resourceId: string;
  /** 링크를 만들 때 붙인 제목(대상 문서·파일 이름) */
  title: string | null;
  expiresAt: string | null;
  viewCount: number;
  createdAt: string;
  hasPassword: boolean;
  /** 불러온 시점 기준 만료 여부(렌더 중 현재 시각을 읽지 않도록 여기서 계산) */
  expired: boolean;
}

/** 'all' = 내 링크 전체(설정 '공유 링크' 탭). 대상을 줄 때 빈 id 가 전체 목록으로 새지 않게 전체는 명시해야 한다 */
export type ShareLinksScope = 'all' | { resourceType: ShareResourceType; resourceId: string };

/**
 * 내가 만든 외부 공유 링크 목록과 해제.
 * 대상을 주면 그 문서(또는 파일)의 링크만(공유 창), 'all' 이면 내 링크 전체.
 * 목록은 GET /api/share(서버가 본인 링크만), 해제는 DELETE /api/share/[token](본인 링크만).
 */
export function useShareLinks(scope: ShareLinksScope) {
  const resourceType = scope === 'all' ? null : scope.resourceType;
  const resourceId = scope === 'all' ? null : scope.resourceId;
  const [links, setLinks] = useState<ShareLinkItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // 새 외부 링크를 만들 수 있는가(작성자·업로더·관리자) — 서버 판정, 불러오기 전엔 null
  const [canCreate, setCanCreate] = useState<boolean | null>(null);
  const [revokingTokens, setRevokingTokens] = useState<ReadonlySet<string>>(new Set());
  // 늦게 도착한 옛 응답이 새 목록(방금 만든 링크 포함)을 덮지 않게 마지막 요청만 반영
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      const qs = resourceType === null || resourceId === null ? '' : `?${new URLSearchParams({ resourceType, resourceId })}`;
      const res = await fetch(`/api/share${qs}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null) as { links?: ShareLinkItem[]; canCreate?: boolean } | null;
      if (seq !== requestSeq.current) return;
      if (!res.ok || !json?.links) { setStatus('error'); return; }
      setCanCreate(json.canCreate ?? null);
      const now = Date.now();
      setLinks(json.links.map((l) => ({ ...l, expired: !!l.expiresAt && new Date(l.expiresAt).getTime() < now })));
      setStatus('ready');
    } catch {
      if (seq === requestSeq.current) setStatus('error');
    }
  }, [resourceType, resourceId]);

  useEffect(() => { void load(); }, [load]);

  /** 해제 — 성공하면 null, 실패하면 화면에 보일 사유 */
  const revoke = useCallback(async (token: string): Promise<string | null> => {
    setRevokingTokens((prev) => new Set(prev).add(token));
    // 진행 중인 옛 목록 응답이 해제한 링크를 되살리지 않게 순번을 올린다
    const drop = () => { requestSeq.current++; setLinks((prev) => prev.filter((l) => l.token !== token)); };
    try {
      const res = await csrfFetch(`/api/share/${encodeURIComponent(token)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null) as { error?: string } | null;
      // 404 = 이미 해제됨(다른 탭 등) — 목록에 남겨 두면 끊기지 않은 것처럼 보이므로 빼고 다시 불러온다
      if (res.status === 404) { drop(); void load(); return null; }
      if (!res.ok) return json?.error ?? '공유 링크를 해제하지 못했습니다.';
      drop();
      return null;
    } catch {
      return '공유 링크를 해제하지 못했습니다.';
    } finally {
      setRevokingTokens((prev) => { const next = new Set(prev); next.delete(token); return next; });
    }
  }, [load]);

  return { links, status, canCreate, revokingTokens, reload: load, revoke };
}
