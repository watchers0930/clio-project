import { UUID_RE } from '@/lib/documents/document-links';

/** 외부 공유 링크를 만들 수 있는 대상 — 공개 조회(GET /api/share/[token])가 처리하는 종류와 같다. */
export type ShareResourceType = 'document' | 'file';

export interface ShareCreateInput {
  resourceType: ShareResourceType;
  resourceId: string;
  title: string | null;
  expiresInDays: number | null;
  password: string | null;
}

const MAX_EXPIRES_DAYS = 365;
const MAX_TITLE = 200;
const MAX_PASSWORD = 100;

export function isShareResourceType(v: unknown): v is ShareResourceType {
  return v === 'document' || v === 'file';
}

export function isShareResourceId(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** POST /api/share 본문 검증 — 실패하면 화면에 보일 사유 문자열. 권한 확인은 라우트가 한다. */
export function parseShareCreate(body: unknown): ShareCreateInput | string {
  if (!body || typeof body !== 'object') return '요청 형식이 올바르지 않습니다.';
  const { resourceType, resourceId, title, expiresInDays, password } = body as Record<string, unknown>;

  if (!isShareResourceType(resourceType)) return '공유할 수 없는 대상입니다.';
  if (!isShareResourceId(resourceId)) return '리소스 정보가 올바르지 않습니다.';

  // 제목은 화면이 파일명·메일 제목을 그대로 보낸다 — 길면 거부하지 않고 자른다
  if (title != null && typeof title !== 'string') return '제목이 올바르지 않습니다.';

  let days: number | null = null;
  if (expiresInDays != null && expiresInDays !== 0) {
    if (typeof expiresInDays !== 'number' || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > MAX_EXPIRES_DAYS) {
      return `만료 기간은 1~${MAX_EXPIRES_DAYS}일 사이여야 합니다.`;
    }
    days = expiresInDays;
  }

  if (password != null && password !== '' && (typeof password !== 'string' || password.length > MAX_PASSWORD)) {
    return '비밀번호가 올바르지 않습니다.';
  }

  return {
    resourceType,
    resourceId,
    title: typeof title === 'string' && title.trim() ? title.slice(0, MAX_TITLE) : null,
    expiresInDays: days,
    password: typeof password === 'string' && password ? password : null,
  };
}
