import type { NextRequest } from 'next/server';
import { ok } from '@/lib/api-helper';
import { ApiError, errorResponse } from '@/lib/http/api-error';
import { boundedText } from '@/lib/http/bounded-body';
import { feeMutationGate } from '@/lib/maintenance-fees/route-guard';
import { commitImport } from '@/lib/maintenance-fees/bill-import-service';

export async function POST(request: NextRequest) {
  const gate = await feeMutationGate(request);
  if (gate.error) return gate.error;
  try {
    const text = await boundedText(request, 210 * 1024);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new ApiError('올바른 JSON이 필요합니다.'); }
    return ok(await commitImport(gate.db, gate.userId, body));
  } catch (error) { return errorResponse(error); }
}
