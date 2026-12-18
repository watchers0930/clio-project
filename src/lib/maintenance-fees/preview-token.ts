import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from '@/lib/http/api-error';
import type { BillRow, BillTotals } from './bill-import-types';
import type { TaxType } from './types';

export interface PreviewTokenPayload {
  v: 1; uid: string; iat: number; exp: number; month: string; rows: BillRow[]; totals: BillTotals;
  items: { id: string; name: string; tax_type: TaxType; is_active: boolean; updated_at: string }[];
  entries: { item_id: string; updated_at: string }[];
}
function key(): Buffer {
  const secret = process.env.CSRF_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new ApiError('보안 설정이 필요합니다.', 503);
  return createHmac('sha256', secret).update('clio:fee-bill-import:v1').digest();
}
export function signPreviewToken(payload: PreviewTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return encoded + '.' + createHmac('sha256', key()).update(encoded).digest('base64url');
}
export function verifyPreviewToken(token: string, userId: string, now = Math.floor(Date.now() / 1000)):
  { ok: true; payload: PreviewTokenPayload } | { ok: false; reason: 'invalid' | 'expired' } {
  const signingKey = key();
  if (token.length > 200000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return { ok: false, reason: 'invalid' };
  const [encoded, signature] = token.split('.');
  const expected = createHmac('sha256', signingKey).update(encoded).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return { ok: false, reason: 'invalid' };
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PreviewTokenPayload;
    if (!payload || payload.v !== 1 || payload.uid !== userId || !Number.isFinite(payload.exp) || !Number.isFinite(payload.iat)) return { ok: false, reason: 'invalid' };
    if (payload.exp <= now) return { ok: false, reason: 'expired' };
    return { ok: true, payload };
  } catch { return { ok: false, reason: 'invalid' }; }
}

