import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { deleteItem, listItems, upsertItem } from '@/lib/autolog/items-service';
import type { AutologItem, ItemResult } from '@/types/autolog';
import { summarizeItemResult, summarizeList } from '@/lib/autolog/result-text';
const instructions = '먼저 autolog_list로 이번 주 항목을 보고 같은 작업의 task_key를 재사용하세요. 제목은 결과 중심 한 줄, 내용은 제목 정도 길이의 한 줄, 진행률은 사용자가 말한 경우에만 그대로(완료·진행 60% 형식) 넣고 말하지 않았으면 비우세요. 커밋 접두어·파일 경로·비밀값·사람 이름은 넣지 마세요.';
// 응답 = 항목별 한국어 요약 + 구조 데이터(설계 §21 R6)
async function result<T>(call: () => Promise<T>, summarize: (data: T) => string) {
  try {
    const data = await call();
    return { content: [{ type: 'text' as const, text: summarize(data) }], structuredContent: { data } };
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof ApiError ? error.message : '작업을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' }] };
  }
}
export function registerAutologTools(server: McpServer, userId: string, client = 'mcp') {
  server.registerTool('autolog_list', { title: '주간업무 작업 목록', description: instructions,
    inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }).strict() },
  args => result(() => listItems(userId, args), (items: AutologItem[]) => summarizeList(items)));
  server.registerTool('autolog_upsert', { title: '주간업무에 작업 올리기', description: instructions,
    inputSchema: z.object({ date: z.string().optional(), task_key: z.string().min(1).max(200), title: z.string().min(1).max(60), content: z.string().max(300).optional(), progress: z.string().max(20).optional() }).strict() },
  args => result(() => upsertItem(userId, args, 'mcp', client), (r: ItemResult) => summarizeItemResult(r)));
  server.registerTool('autolog_delete', { title: '주간업무 작업 삭제', description: '날짜와 목록의 task_key로 작업을 삭제합니다. 잠긴 문서에서는 삭제를 기다립니다.',
    inputSchema: z.object({ date: z.string(), task_key: z.string().min(1).max(200) }).strict() },
  args => result(() => deleteItem(userId, args), (r: ItemResult) => summarizeItemResult(r)));
}
export const serverInstructions = instructions;
