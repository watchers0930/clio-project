'use client';

import { useState } from 'react';
import type { VersionItem } from '@/components/documents/page-types';

interface UseVersionPanelParams {
  openCreateModal: () => void;
}

export function useVersionPanel({ openCreateModal }: UseVersionPanelParams) {
  const [versionPanelDocId, setVersionPanelDocId] = useState<string | null>(null);
  const [versionItems, setVersionItems] = useState<VersionItem[]>([]);
  const [versionLoading, setVersionLoading] = useState(false);
  const [newVersionDocId, setNewVersionDocId] = useState<string | null>(null);

  const openVersionPanel = async (docId: string) => {
    setVersionPanelDocId(docId);
    setVersionLoading(true);
    setVersionItems([]);
    try {
      const res = await fetch(`/api/documents/${docId}/versions`);
      const data = await res.json();
      setVersionItems(data.versions ?? []);
    } catch {
    }
    setVersionLoading(false);
  };

  // 창 초기화(resetModal 이 새 버전 부모를 null 로) 뒤에 부모를 넣는다 — 같은 이벤트의 상태 변경은 마지막 값만 남아,
  // 예전 순서(부모 → 초기화)로는 부모가 늘 null 이 돼 '새 버전'이 묶음 없는 새 문서로 만들어졌다(12-07 리뷰)
  const handleVersionNew = (docId: string) => { openCreateModal(); setNewVersionDocId(docId); setVersionPanelDocId(null); };

  return {
    versionPanelDocId,
    versionItems,
    versionLoading,
    newVersionDocId,
    setVersionPanelDocId,
    setVersionItems,
    setVersionLoading,
    setNewVersionDocId,
    openVersionPanel,
    handleVersionNew,
  };
}
