import type { SupabaseClient } from '@supabase/supabase-js';
import type { DbUser } from '@/lib/supabase/types';
import { ApiError } from '@/lib/http/api-error';
import { uuid } from '@/lib/attendance/date';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { ADMIN_USER_COLUMNS, USER_DIRECTORY_COLUMNS } from '@/lib/users/user-columns';

export type ListUsersQuery = { departmentId?: string; role?: string; includeInactive: boolean };
export function parseListUsersQuery(sp: URLSearchParams): ListUsersQuery {
  const flags = sp.getAll('includeInactive');
  if (flags.length > 1 || (flags.length === 1 && flags[0] !== '1'))
    throw new ApiError('includeInactive는 1만 허용됩니다.', 400);
  const departmentId = sp.get('department_id') || undefined;
  const role = sp.get('role') || undefined;
  if (departmentId && !uuid(departmentId)) throw new ApiError('부서 ID가 올바르지 않습니다.', 400);
  if (role && !['admin', 'manager', 'user'].includes(role)) throw new ApiError('역할이 올바르지 않습니다.', 400);
  return { departmentId, role, includeInactive: flags.length === 1 };
}
// 다른 사람의 개인정보(전화·주소·주민번호·입사일)는 관리자에게만 — 사용자 관리 화면 외 소비처(메시지·공유·근태·작업내역)는 이름·부서만 쓴다.
// 074 가 사용자 세션의 개인정보 칼럼 조회를 막으므로, 관리자 확인 뒤 개인정보 목록은 서버 권한(service role)으로 읽는다.
const DEPARTMENT_JOIN = 'departments:department_id(id, name)';

export async function listUsers(
  supabase: SupabaseClient, actorId: string, params: ListUsersQuery,
  serviceClient: () => SupabaseClient = createAdminSupabaseClient as unknown as () => SupabaseClient,
) {
  const { data: actor, error: actorError } = await supabase.from('users').select('role, is_active').eq('id', actorId).maybeSingle();
  if (actorError) throw new ApiError('사용자 목록 조회 실패', 503);
  const isActiveAdmin = !!actor?.is_active && actor.role === 'admin';
  if (params.includeInactive && !isActiveAdmin) throw new ApiError('관리자 권한이 필요합니다.', 403);
  const reader = isActiveAdmin ? serviceClient() : supabase;
  let query = reader.from('users')
    .select(isActiveAdmin ? `${ADMIN_USER_COLUMNS}, ${DEPARTMENT_JOIN}` : `${USER_DIRECTORY_COLUMNS}, ${DEPARTMENT_JOIN}`)
    .order('name');
  if (!params.includeInactive) query = query.eq('is_active', true);
  if (params.departmentId) query = query.eq('department_id', params.departmentId);
  if (params.role) query = query.eq('role', params.role);
  const { data, error } = await query;
  if (error) throw new ApiError('사용자 목록 조회 실패', 503);
  const userRows = ((data ?? []) as unknown as Array<DbUser & { departments?: { id: string; name: string } | null }>);
  const users = userRows.map((u) => {
    const deptJoin = u.departments ?? null;
    return {
    id: u.id,
    email: u.email,
    name: u.name,
    department_id: u.department_id,
    departmentName: deptJoin?.name ?? '미배정',
    role: u.role,
    avatar_url: u.avatar_url,
    hire_date: (u as { hire_date?: string | null }).hire_date ?? null,
    phone: (u as { phone?: string | null }).phone ?? null,
    resident_no: (u as { resident_no?: string | null }).resident_no ?? null,
    address: (u as { address?: string | null }).address ?? null,
    position: (u as { position?: string | null }).position ?? null,
    is_active: u.is_active ?? true,
    created_at: u.created_at,
    };
  });

  return users;
}
