import { createMcpHandler } from 'mcp-handler';
import { registerAutologTools, registerMemoTools, serverInstructions } from './tools';
// A new server per request binds identity in a closure; no mutable shared user context.
/** 어떤 AI 도구에서 올렸는지 — User-Agent 첫 제품 토큰(설계 §21 R7). 허용 문자만, 40자 */
export function clientFromUserAgent(ua: string | null) {
  const first = (ua ?? '').trim().split(/[\s/;(]/)[0]?.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  return first || 'mcp';
}
export function personalMcpHandler(userId: string, client = 'mcp') {
  return createMcpHandler(server => { registerAutologTools(server, userId, client); registerMemoTools(server, userId); }, {
    serverInfo: { name: 'clio-autolog', version: '1.0.0' }, instructions: serverInstructions,
  });
}
