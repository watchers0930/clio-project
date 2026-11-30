import { createHash, timingSafeEqual } from 'node:crypto';
import { fail } from '@/lib/api-helper';
export function cronDenied(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail('Unauthorized', 401);
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`)) ? null : fail('Unauthorized', 401);
}
