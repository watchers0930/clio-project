import type { User } from '@/lib/supabase/types';

/**
 * users 칼럼 노출 규칙 — 단일 출처.
 * - 잠금 비밀번호 해시(account_lock_hash·memo_lock_hash)는 어떤 응답에도 싣지 않는다(서버 service role 검증 전용).
 * - 개인정보(전화·주소·주민번호·입사일)는 관리자 응답과 본인 프로필(/api/users/profile)에만.
 * - DB 도 같은 규칙: 074 마이그레이션이 일반 사용자 권한의 phone·address·resident_no·잠금 해시 조회를 막는다.
 *   그래서 사용자 세션으로 users 를 읽을 때는 select('*')·빈 select() 대신 아래 목록만 쓴다.
 */
export const SESSION_USER_COLUMNS =
  'id, email, name, position, department_id, role, avatar_url, signature_path, sidebar_menus, rank_level, rank_title, is_active, created_at';

/** 직원 목록용(이름·부서·직급) — 일반 사용자에게 보내도 되는 칼럼 */
export const USER_DIRECTORY_COLUMNS =
  'id, email, name, department_id, role, avatar_url, position, is_active, created_at';

/** 관리자에게만 보내는 개인정보 칼럼 */
export const USER_PII_COLUMNS = 'hire_date, phone, resident_no, address';

/** 관리자 사용자 관리 응답(생성·수정) — 개인정보 포함, 잠금 해시 제외 */
export const ADMIN_USER_COLUMNS = `${USER_DIRECTORY_COLUMNS}, ${USER_PII_COLUMNS}`;

type SessionUserRow = {
  id: string;
  email: string;
  name: string;
  position?: string | null;
  department_id: string | null;
  role: string;
  avatar_url: string | null;
  signature_path?: string | null;
  sidebar_menus?: unknown;
  rank_level?: number | null;
  rank_title?: string | null;
  created_at: string;
};

/** 로그인·내 정보 응답 — 두 경로가 같은 필드만 내보내게 한다 */
export function toSessionUser(profile: SessionUserRow): User {
  return {
    id: profile.id,
    email: profile.email,
    name: profile.name,
    position: profile.position ?? '',
    department_id: profile.department_id,
    role: profile.role as User['role'],
    avatar_url: profile.avatar_url,
    signature_path: profile.signature_path ?? null,
    sidebar_menus: (profile.sidebar_menus as string[] | null) ?? [],
    rank_level: profile.rank_level ?? null,
    rank_title: profile.rank_title ?? null,
    created_at: profile.created_at,
  };
}
