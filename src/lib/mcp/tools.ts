import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { deleteItem, listItems, upsertItem } from '@/lib/autolog/items-service';
import { getNextWeekPlan, NEXT_WEEK_LIMIT, setNextWeekPlan, type NextWeekResult } from '@/lib/autolog/next-week';
import type { AutologItem, ItemResult } from '@/types/autolog';
import { summarizeItemResult, summarizeList } from '@/lib/autolog/result-text';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createMemo, MEMO_LIMITS, memoInputSchema, parseMemoInput } from '@/lib/memos/memo-service';
import { embedMemo } from '@/lib/memos/memo-embedding';
import { runAiTask } from '@/lib/http/ai-budget-context';
import { consumeBudget } from '@/lib/http/rate-limit';
const instructions = '먼저 autolog_list로 이번 주 항목을 보고 같은 작업의 task_key를 재사용하세요. project에는 작업한 프로젝트명(예: 베스트라·MINTEQ·클리오, 40자 이내)을 넣고 주간업무는 프로젝트별로 묶이니 같은 프로젝트는 늘 같은 이름으로 쓰세요. 제목에는 프로젝트명과 "운영 반영·배포·적용 완료" 같은 진행 상태 꼬리말을 넣지 말고 한 일 중심으로 2줄(60자) 이내로 요약하고 부가 설명(content)은 넣지 마세요(문서에 쓰이지 않음), 진행률은 쓰지 않으니 넣지 마세요. 커밋 접두어·파일 경로·비밀값·사람 이름은 넣지 마세요.';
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
    inputSchema: z.object({ date: z.string().optional(), task_key: z.string().min(1).max(200), title: z.string().min(1).max(60), content: z.string().max(300).optional(), progress: z.string().max(20).optional(), project: z.string().max(40).optional() }).strict() },
  args => result(() => upsertItem(userId, args, 'mcp', client), (r: ItemResult) => summarizeItemResult(r)));
  // 차주 할 일(12-07 기능 피드백 2) — 덮어쓰기라 앞 내용을 살리려면 먼저 읽어 합친 전체를 보낸다
  server.registerTool('autolog_next_week_get', { title: '주간업무 차주 할 일 읽기', description: '이번 주(또는 date 가 속한 주) 주간업무의 차주 할 일을 읽습니다.',
    inputSchema: z.object({ date: z.string().optional() }).strict() },
  args => result(() => getNextWeekPlan(userId, args), (r: { plan: string; week_start: string }) => r.plan ? `차주 할 일(${r.week_start} 주):\n${r.plan}` : `차주 할 일이 비어 있습니다(${r.week_start} 주).`));
  server.registerTool('autolog_next_week_set', { title: '주간업무 차주 할 일 쓰기',
    description: `이번 주(또는 date 가 속한 주) 주간업무의 차주 할 일을 plan 내용으로 바꿉니다(덮어쓰기). 기존 내용을 살리려면 먼저 autolog_next_week_get 으로 읽어 합친 전체를 보내세요. 줄마다 할 일 하나, ${NEXT_WEEK_LIMIT}자 이내, 마크다운 기호·비밀값·사람 이름은 넣지 마세요. 결재 중·승인된 문서는 바꾸지 않습니다.`,
    inputSchema: z.object({ date: z.string().optional(), plan: z.string().max(NEXT_WEEK_LIMIT * 2) }).strict() },
  args => result(() => setNextWeekPlan(userId, args), (r: NextWeekResult) => r.message));
  server.registerTool('autolog_delete', { title: '주간업무 작업 삭제', description: '날짜와 목록의 task_key로 작업을 삭제합니다. 잠긴 문서에서는 삭제를 기다립니다.',
    inputSchema: z.object({ date: z.string(), task_key: z.string().min(1).max(200) }).strict() },
  args => result(() => deleteItem(userId, args), (r: ItemResult) => summarizeItemResult(r)));
}
// 메모 — 아이디어·정리 내용을 클리오 메모에 저장(12-01 대장). 메모 화면은 일반 글(줄바꿈 유지)이라 마크다운 기호를 쓰지 않게 안내
const memoInstructions = `대화에서 정리한 아이디어·내용을 클리오 메모로 저장합니다. 제목은 핵심 한 줄(${MEMO_LIMITS.title}자 이내), 내용은 줄바꿈으로 구분한 일반 글로 쓰고 #·*·표 같은 마크다운 기호는 쓰지 마세요(메모 화면에 기호가 그대로 보임). 비밀값·개인 연락처는 넣지 마세요.`;
export function registerMemoTools(server: McpServer, userId: string) {
  server.registerTool('memo_create', { title: '클리오 메모 저장', description: memoInstructions,
    inputSchema: z.object({ title: z.string().min(1).max(MEMO_LIMITS.title), content: z.string().max(MEMO_LIMITS.content).optional() }).strict() },
  args => result(async () => {
    const admin = createAdminSupabaseClient();
    parseMemoInput(memoInputSchema, args); // 잘못된 요청이 한도를 깎지 않게 검증 먼저
    // AI 가 반복 저장하지 못하게 사람당 시간당 60건(자동기록 쓰기 120/시간과 같은 방식)
    try { await consumeBudget(admin, userId, 'memo:mcp', { limit: 60, windowSeconds: 3600 }); }
    catch (e) { if (e instanceof ApiError && e.status === 429) throw new ApiError('메모 저장 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.', 429); throw new ApiError('메모 저장을 일시적으로 사용할 수 없습니다.', 503); }
    const memo = await createMemo(admin, userId, args);
    // 화면 저장처럼 임베딩까지 — 실패해도 메모 저장은 성공으로 둔다(AI 사용량 한도 안에서)
    await runAiTask({ admin, actorId: userId, bucket: 'ai:embedding', internal: false }, () => embedMemo(admin, userId, memo.id))
      .catch((e) => console.error('[memo_create] embed', e instanceof Error ? e.message.slice(0, 200) : 'unknown'));
    return memo;
  }, (m) => `메모를 저장했습니다: ${m.title}`));
}
export const serverInstructions = `${instructions} 차주 할 일은 autolog_next_week_get 으로 읽고 autolog_next_week_set 으로 씁니다. 메모 저장 요청에는 memo_create 를 쓰세요.`;
