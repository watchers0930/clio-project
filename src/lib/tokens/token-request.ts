import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { PASSWORD_MAX } from '@/lib/auth/password-change-rules';

// 개인 접근 토큰 발급 요청 검증 — 토큰 모듈 전용(기능 모듈 lib/autolog 에 의존하지 않음, 설계 §21 R9)
const oneLine = (s: string) => s.normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();

const issueSchema = z.object({
  name: z.string().max(200).transform(oneLine).pipe(z.string().min(1).max(50)),
  expires_in_days: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90),
  // 로그인 비밀번호 재확인(설계 D8) — 저장·로그 금지, 검증에만 쓴다
  password: z.string().min(1).max(PASSWORD_MAX * 4).refine((p) => new TextEncoder().encode(p).length <= PASSWORD_MAX),
}).strict();

export type TokenIssueInput = z.infer<typeof issueSchema>;

export function parseTokenIssue(raw: unknown): TokenIssueInput {
  // 화면이 camelCase 로 보내도 받는다(expiresInDays)
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : raw;
  if (body && typeof body === 'object' && 'expiresInDays' in body && !('expires_in_days' in body)) {
    const b = body as Record<string, unknown>;
    b.expires_in_days = b.expiresInDays;
    delete b.expiresInDays;
  }
  const result = issueSchema.safeParse(body);
  if (!result.success) throw new ApiError('입력값을 확인해 주세요.');
  return result.data;
}

/** 토큰 id(경로 값) 검증 */
export function parseTokenId(raw: unknown): string {
  const result = z.uuid().safeParse(raw);
  if (!result.success) throw new ApiError('입력값을 확인해 주세요.');
  return result.data;
}
