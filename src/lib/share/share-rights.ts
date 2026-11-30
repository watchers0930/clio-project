import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { isAdmin } from '@/lib/permissions';
import type { ShareResourceType } from './share-request';

export type ExternalShareRight = 'ok' | 'denied' | 'missing';

interface ShareSubject {
  user: { role: string; is_active: boolean | null } | null;
  owner: { ownerId: string | null; gmail: boolean } | null;
}

/** 판정 규칙(순수) — 테스트 대상. */
export function decideExternalShareRight(userId: string, { user, owner }: ShareSubject): ExternalShareRight {
  if (!user || user.is_active !== true) return 'denied';
  if (!owner) return 'missing';
  if (owner.ownerId === userId) return 'ok';
  if (owner.gmail) return 'denied';
  return isAdmin(user.role) ? 'ok' : 'denied';
}

/**
 * 외부 공개 링크를 만들(또는 유지할) 수 있는가 — 작성자(문서)·업로더(파일)·관리자만, 활성 계정만.
 * 같은 부서 직원·공유받은 사람은 볼 수 있어도 외부 공개는 못 한다(대장 결정 2026-11-30).
 * Gmail 메일은 관리자라도 받은 본인만(058 열람 규칙과 같음).
 * 생성(POST /api/share)과 공개 조회(GET /api/share/[token]) 재확인이 같은 함수를 쓴다 —
 * 링크를 만든 뒤 퇴사·관리자 해제가 되면 기존 링크도 더 열리지 않는다.
 * 조회 오류는 던진다(대상 없음·권한 없음으로 오판하지 않게).
 */
export async function getExternalShareRight(
  resourceType: ShareResourceType,
  resourceId: string,
  userId: string,
): Promise<ExternalShareRight> {
  const admin = createAdminSupabaseClient();
  const userQuery = admin.from('users').select('role, is_active').eq('id', userId).maybeSingle();
  const ownerQuery = resourceType === 'document'
    ? admin.from('documents').select('created_by').eq('id', resourceId).maybeSingle()
      .then(({ data, error }) => ({ error, owner: data ? { ownerId: data.created_by as string | null, gmail: false } : null }))
    : admin.from('files').select('uploaded_by, source').eq('id', resourceId).maybeSingle()
      .then(({ data, error }) => ({ error, owner: data ? { ownerId: data.uploaded_by as string | null, gmail: data.source === 'gmail' } : null }));

  const [{ data: user, error: userError }, { owner, error: ownerError }] = await Promise.all([userQuery, ownerQuery]);
  if (userError || ownerError) throw new Error(`외부 공유 권한 조회 실패: ${(userError ?? ownerError)?.message}`);
  return decideExternalShareRight(userId, { user, owner });
}
