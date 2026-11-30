import bcrypt from 'bcryptjs';
import { createHash, timingSafeEqual } from 'crypto';

/**
 * 외부 공유 링크 비밀번호 — 새로 만드는 링크는 bcrypt(앱 잠금 비밀번호 lock-secret 과 같은 표준, cost 10).
 * 2026-11-30 이전 링크는 sha256(password + 고정 salt) 였으므로 검증만 계속 지원한다(재해시하지 않음 — 링크는 만료되면 끝).
 * 무차별 대입은 공개 조회 라우트가 링크별 요청 한도로 막는다.
 */
const LEGACY_SALT = 'clio-salt';
const BCRYPT_COST = 10;

export function hashLinkPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

function isBcryptHash(stored: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(stored);
}

export async function verifyLinkPassword(password: string, stored: string): Promise<boolean> {
  if (isBcryptHash(stored)) return bcrypt.compare(password, stored);
  const legacy = createHash('sha256').update(password + LEGACY_SALT).digest();
  const expected = Buffer.from(stored, 'hex');
  return expected.length === legacy.length && timingSafeEqual(expected, legacy);
}
