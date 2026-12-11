'use client';

import type { Dispatch, SetStateAction } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import type { DocumentItem as Document } from '@/components/documents/page-types';
import type { useToast } from '@/components/ui/toast';
import { readDeleteError, summarizeDeleteFailures } from '@/lib/documents/delete-error-message';

interface UseDocumentDeletionParams {
  docs: Document[];
  setDocs: Dispatch<SetStateAction<Document[]>>;
  selectedDocIds: Set<string>;
  setSelectedDocIds: Dispatch<SetStateAction<Set<string>>>;
  openConfirm: (title: string, description: string | undefined, onConfirm: () => void) => void;
  closeConfirm: () => void;
  toast: ReturnType<typeof useToast>;
}

export function useDocumentDeletion({
  docs,
  setDocs,
  selectedDocIds,
  setSelectedDocIds,
  openConfirm,
  closeConfirm,
  toast,
}: UseDocumentDeletionParams) {
  const handleDelete = (id: string) => openConfirm('이 문서를 삭제하시겠습니까?', '이 작업은 되돌릴 수 없습니다.', async () => {
    closeConfirm();
    try {
      const res = await csrfFetch(`/api/documents?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        setDocs((prev) => prev.filter((doc) => doc.id !== id));
        setSelectedDocIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
      } else {
        toast.error(await readDeleteError(res, '문서를 삭제하지 못했습니다.'));
      }
    } catch {
      toast.error('네트워크 오류로 문서를 삭제하지 못했습니다.');
    }
  });

  // 여러 건 삭제: 성공한 문서만 목록에서 빼고, 거부된 문서(결재중·승인 등)는 남겨 사유를 알린다
  const deleteMany = async (ids: string[]) => {
    const results = await Promise.all(ids.map(async (id) => {
      try {
        const res = await csrfFetch(`/api/documents?id=${id}`, { method: 'DELETE' });
        if (res.ok) return { id, error: null };
        return { id, error: await readDeleteError(res, '문서를 삭제하지 못했습니다.') };
      } catch {
        return { id, error: '네트워크 오류로 문서를 삭제하지 못했습니다.' };
      }
    }));
    const deleted = new Set(results.filter((r) => !r.error).map((r) => r.id));
    setDocs((prev) => prev.filter((doc) => !deleted.has(doc.id)));
    const failed = results.filter((r): r is { id: string; error: string } => r.error !== null);
    setSelectedDocIds(new Set(failed.map((r) => r.id)));
    if (failed.length > 0) toast.error(summarizeDeleteFailures(failed.map((r) => r.error), '문서를'));
  };

  // 선택·삭제는 '지금 보이는 문서(종류·작성자 탭)'만 대상 — 탭으로 거른 뒤 전체 삭제가 숨은 다른 사람 문서까지 지우지 않게.
  // visibleIds 를 안 주면 목록 전체
  const visibleSelection = (visibleIds?: string[]) => {
    const visible = new Set(visibleIds ?? docs.map((doc) => doc.id));
    return Array.from(selectedDocIds).filter((id) => visible.has(id));
  };

  const handleBulkDelete = (visibleIds?: string[]) => {
    const ids = visibleSelection(visibleIds);
    if (ids.length === 0) return;
    openConfirm(`${ids.length}개 문서 삭제`, '선택된 문서를 모두 삭제합니다. 이 작업은 되돌릴 수 없습니다.', async () => {
      closeConfirm();
      await deleteMany(ids);
    });
  };

  const handleDeleteAll = (visibleIds?: string[], scopeLabel?: string) => {
    const ids = visibleIds ?? docs.map((doc) => doc.id);
    if (ids.length === 0) return;
    const title = scopeLabel ? `${scopeLabel} ${ids.length}개 문서 삭제` : `전체 ${ids.length}개 문서 삭제`;
    const description = scopeLabel
      ? `지금 보이는 '${scopeLabel}' 문서만 삭제합니다. 이 작업은 되돌릴 수 없습니다.`
      : '모든 문서를 삭제합니다. 이 작업은 되돌릴 수 없습니다.';
    openConfirm(title, description, async () => {
      closeConfirm();
      await deleteMany(ids);
    });
  };

  const toggleDocSelect = (id: string) => setSelectedDocIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  // 보이는 문서가 다 선택돼 있으면 해제, 아니면 보이는 문서만 선택(다른 탭에서 고른 것은 풀린다)
  const toggleSelectAll = (visibleIds?: string[]) => {
    const ids = visibleIds ?? docs.map((doc) => doc.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedDocIds.has(id));
    setSelectedDocIds(allSelected ? new Set() : new Set(ids));
  };

  return {
    handleDelete,
    handleBulkDelete,
    handleDeleteAll,
    toggleDocSelect,
    toggleSelectAll,
  };
}
