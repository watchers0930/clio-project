'use client';

import { useCallback, useEffect, useState } from 'react';
import { csrfFetch } from '@/hooks/csrf-client';
import type { InternalShareItem, ShareDepartment, ShareUser } from '@/components/documents/share-link-modal-sections';

/**
 * 공유 창 '사용자/부서' 탭 — 내부 공유 대상 목록·현황 조회와 추가·해제.
 * 볼 수는 있어도 공유 관리 권한이 없으면(GET 의 canManage=false, 볼 수도 없으면 403) denied 로 알린다.
 * 채널(검토 요청)은 창이 따로 불러온다 — 여기 실패가 검토 요청 탭을 비우지 않게.
 */
export function useInternalShare(resourceType: 'document' | 'file', resourceId: string) {
  const shareUrl = resourceType === 'file' ? `/api/files/${resourceId}/share` : `/api/documents/${resourceId}/share`;
  const [targetType, setTargetType] = useState<'user' | 'department'>('user');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [users, setUsers] = useState<ShareUser[]>([]);
  const [departments, setDepartments] = useState<ShareDepartment[]>([]);
  const [internalShares, setInternalShares] = useState<InternalShareItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [removingShareId, setRemovingShareId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTargetType('user');
    setSelectedUserId('');
    setSelectedDepartmentId('');
    setDenied(false);
    setLoading(true);

    void (async () => {
      try {
        const [usersRes, departmentsRes, sharesRes] = await Promise.all([fetch('/api/users'), fetch('/api/departments'), fetch(shareUrl)]);
        const [usersData, departmentsData, sharesData] = await Promise.all([usersRes.json(), departmentsRes.json(), sharesRes.json()]);
        if (cancelled) return;
        setDenied(sharesRes.status === 403 || sharesData?.canManage === false);
        setUsers(usersData.success ? usersData.data ?? [] : []);
        setDepartments(departmentsData.success ? departmentsData.data ?? [] : []);
        setInternalShares(sharesData.success ? sharesData.data ?? [] : []);
      } catch {
        if (!cancelled) { setUsers([]); setDepartments([]); setInternalShares([]); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [shareUrl]);

  const grant = useCallback(async () => {
    if (submitting) return;
    const payload = targetType === 'user' ? { userId: selectedUserId } : { departmentId: selectedDepartmentId };
    if (!payload.userId && !payload.departmentId) {
      alert(targetType === 'user' ? '공유할 사용자를 선택하세요.' : '공유할 부서를 선택하세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await csrfFetch(shareUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, permission: 'read' }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.error ?? '내부 공유 실패');
        return;
      }
      const refreshData = await (await fetch(shareUrl)).json();
      if (refreshData.success) setInternalShares(refreshData.data ?? []);
      setSelectedUserId('');
      setSelectedDepartmentId('');
    } catch {
      alert('내부 공유 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  }, [submitting, targetType, selectedUserId, selectedDepartmentId, shareUrl]);

  const remove = useCallback(async (permissionId: string) => {
    if (removingShareId) return;
    setRemovingShareId(permissionId);
    try {
      const res = await csrfFetch(`${shareUrl}?permissionId=${permissionId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) {
        alert(data.error ?? '공유 해제 실패');
        return;
      }
      setInternalShares((prev) => prev.filter((item) => item.id !== permissionId));
    } catch {
      alert('공유 해제 중 오류가 발생했습니다.');
    } finally {
      setRemovingShareId(null);
    }
  }, [removingShareId, shareUrl]);

  return {
    targetType, setTargetType, selectedUserId, setSelectedUserId, selectedDepartmentId, setSelectedDepartmentId,
    users, departments, internalShares, loading, denied, submitting, removingShareId, grant, remove,
  };
}
