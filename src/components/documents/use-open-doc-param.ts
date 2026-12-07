'use client';

import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { DocumentItem as Document } from '@/components/documents/page-types';

interface UseOpenDocParamParams {
  docs: Document[];
  loading: boolean;
  loadDocs: () => Promise<Document[] | null>;
  openDocModal: (doc: Document) => void;
}

/**
 * 주소의 ?openDoc=<id> 로 문서 창을 연다 — 값이 바뀔 때마다(같은 화면 안 이동 포함).
 * 예전엔 첫 진입 때 한 번만 봐서, 문서 화면 안 음성 회의록이 같은 화면 주소로 보내면 열리지 않았고,
 * 목록에 없는 문서(권한 밖·버전 묶음의 최신 아님)는 아무 안내 없이 무시됐다(12-07 재현).
 * 목록 → 다시 불러온 목록(방금 만든 문서) 순으로 찾고, 그래도 없으면 상세 화면으로 보내 서버 권한 검사·안내에 맡긴다.
 * useSearchParams 는 Suspense 경계 안에서 — OpenDocParam 을 <Suspense> 로 감싸 쓴다.
 */
export function useOpenDocParam({ docs, loading, loadDocs, openDocModal }: UseOpenDocParamParams) {
  const router = useRouter();
  const openDocId = useSearchParams().get('openDoc');
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!openDocId) {
      handledRef.current = null;
      return;
    }
    if (loading || handledRef.current === openDocId) return;
    handledRef.current = openDocId;

    const clearParam = () => {
      const params = new URLSearchParams(window.location.search);
      params.delete('openDoc');
      const query = params.toString();
      router.replace(query ? `/documents?${query}` : '/documents');
    };
    const listed = docs.find((doc) => doc.id === openDocId);
    if (listed) {
      openDocModal(listed);
      clearParam();
      return;
    }
    void loadDocs().then((list) => {
      const fresh = list?.find((doc) => doc.id === openDocId);
      if (fresh) {
        openDocModal(fresh);
        clearParam();
      } else {
        router.replace(`/documents/${encodeURIComponent(openDocId)}`);
      }
    });
  }, [openDocId, loading, docs, loadDocs, openDocModal, router]);
}

/** useOpenDocParam 을 Suspense 안에서 쓰기 위한 빈 컴포넌트 */
export function OpenDocParam(props: UseOpenDocParamParams) {
  useOpenDocParam(props);
  return null;
}
