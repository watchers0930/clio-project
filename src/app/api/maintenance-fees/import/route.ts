import type { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api-helper';
import { errorResponse } from '@/lib/http/api-error';
import { runAiBudget } from '@/lib/http/ai-budget-context';
import { extractText } from '@/lib/ai/extract-text';
import { feeMutationGate } from '@/lib/maintenance-fees/route-guard';
import { readBillUpload } from '@/lib/maintenance-fees/bill-upload';
import { buildPreview } from '@/lib/maintenance-fees/bill-import-service';

export const maxDuration = 300;
export async function POST(request: NextRequest) {
  const gate = await feeMutationGate(request);
  if (gate.error) return gate.error;
  const upload = await readBillUpload(request);
  if (!upload.ok) return fail(upload.error, upload.status);
  const extraction = await runAiBudget({ admin: gate.db, actorId: gate.userId, bucket: 'ai:ocr', internal: false }, async () =>
    new Response(await extractText(upload.buffer, 'application/pdf', 'bill.pdf')),
  );
  if (!extraction.ok) return extraction;
  try { return ok(await buildPreview(gate.db, await extraction.text(), gate.userId)); }
  catch (error) { return errorResponse(error); }
}
