'use client';

import { useCallback, useEffect, useState } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';

export interface ShareLinkItem {
  token: string;
  resourceType: string;
  resourceId: string;
  expiresAt: string | null;
  viewCount: number;
  createdAt: string;
  hasPassword: boolean;
  /** 불러온 시점 기준 만료 여부(렌더 중 현재 시각을 읽지 않도록 여기서 계산) */
  expired: boolean;
}

/**
 * 이 문서(또는 파일)로 내가 만든 외부 공유 링크 목록과 해제.
 * 목록은 GET /api/share(내 링크 전체)에서 대상만 고르고, 해제는 DELETE /api/share/[token](본인 링크만).
 */
export function useShareLinks(resourceType: 'document' | 'file', resourceId: string) {
  const [links, setLinks] = useState<ShareLinkItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revokingToken, setRevokingToken] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/share', { cache: 'no-store' });
      const json = await res.json().catch(() => null) as { links?: ShareLinkItem[] } | null;
      if (!res.ok || !json?.links) { setStatus('error'); return; }
      const now = Date.now();
      setLinks(json.links
        .filter((l) => l.resourceType === resourceType && l.resourceId === resourceId)
        .map((l) => ({ ...l, expired: !!l.expiresAt && new Date(l.expiresAt).getTime() < now })));
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, [resourceType, resourceId]);

  useEffect(() => { void load(); }, [load]);

  /** 해제 — 성공하면 null, 실패하면 화면에 보일 사유 */
  const revoke = useCallback(async (token: string): Promise<string | null> => {
    setRevokingToken(token);
    try {
      const res = await csrfFetch(`/api/share/${encodeURIComponent(token)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null) as { error?: string } | null;
      if (!res.ok) return json?.error ?? '공유 링크를 해제하지 못했습니다.';
      setLinks((prev) => prev.filter((l) => l.token !== token));
      return null;
    } catch {
      return '공유 링크를 해제하지 못했습니다.';
    } finally {
      setRevokingToken(null);
    }
  }, []);

  return { links, status, revokingToken, reload: load, revoke };
}
