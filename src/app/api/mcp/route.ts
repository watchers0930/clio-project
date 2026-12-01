import { withMcpAuth } from '@/lib/http/mcp-auth-guard';
import { boundedText } from '@/lib/http/bounded-body';
import { errorResponse } from '@/lib/http/api-error';
import { clientFromUserAgent, personalMcpHandler } from '@/lib/mcp/server';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  const auth = await withMcpAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await boundedText(request);
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    return await personalMcpHandler(auth.userId, clientFromUserAgent(request.headers.get('user-agent')))(new Request(request.url, { method: 'POST', headers, body, signal: request.signal }));
  } catch (error) { return errorResponse(error); }
}
