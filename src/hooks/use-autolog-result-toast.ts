'use client';

import { useCallback } from 'react';
import { useToast } from '@/components/ui/toast';
import type { AutologActionResult } from '@/types/autolog';

// 자동기록 작업 결과 안내 — 실패=오류, 반영됨·변화 없음=성공, 대기·마감 등=정보(파랑) (설계 §21.1 R22)
// 설정 목록과 대시보드 위젯이 같은 규칙을 쓴다. 성공했는데 서버 문구가 없으면 fallback.
export function useAutologResultToast() {
  const toast = useToast();
  return useCallback((result: AutologActionResult, fallback?: string) => {
    if (result.error) { toast.error(result.error); return; }
    const message = result.message ?? fallback;
    if (!message) return;
    if (result.tone === 'info') toast.info(message); else toast.success(message);
  }, [toast]);
}
