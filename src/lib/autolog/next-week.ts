import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { autologAdmin, dbCheck } from './db';
import { checkWriteDate, dateSchema, parse } from './item-request';
import { autologBudget } from './items-service';
import { todayKst, weekStart } from './week';

/**
 * 클리오 커넥터 — 이번 주 주간업무의 '차주 할 일'(next_week_plan) 읽기·쓰기(12-07 기능 피드백 2).
 * 쓰기는 DB 함수 autolog_set_next_week_plan(085)이 잠금·결재 상태·새 버전·'읽을 때 본 값'을 확인하고 이 키만 바꾼다.
 * 이 주의 반영 대상 문서(autolog_weeks.document_id)가 있을 때만 쓴다 — 새로 만들지 않는다.
 */
export const NEXT_WEEK_LIMIT = 5000;

/** 줄바꿈은 살리고 제어 문자만 뺀다 — 화면 '차주 할 일' 칸(textarea)과 같은 글 */
const planText = z.string().max(NEXT_WEEK_LIMIT * 2)
  .transform((s) => s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').trim())
  .pipe(z.string().max(NEXT_WEEK_LIMIT, `차주 할 일은 ${NEXT_WEEK_LIMIT}자 이하로 써 주세요.`));
export const nextWeekSetSchema = z.object({ date: dateSchema.optional(), plan: planText }).strict();
export const nextWeekGetSchema = z.object({ date: dateSchema.optional() }).strict();

const STATE_MESSAGES: Record<string, string> = {
  applied: '차주 할 일을 주간업무에 반영했습니다.',
  unchanged: '차주 할 일이 이미 같은 내용입니다.',
  locked: '결재 중인 주간업무라 차주 할 일을 바꿀 수 없습니다.',
  approved: '승인된 주간업무라 차주 할 일을 바꿀 수 없습니다.',
  new_version: '주간업무 새 버전이 있습니다 — 설정에서 반영 대상을 선택해 주세요.',
  manual_report: '이번 주 직접 쓴 주간업무가 있습니다 — 설정에서 반영 대상을 선택해 주세요.',
  dismissed: '삭제한 주간업무는 자동으로 다시 만들지 않습니다.',
  forbidden: '차주 할 일을 쓸 권한이 없습니다.',
  missing: '이번 주 주간업무를 찾지 못했습니다.',
  no_document: '이번 주 주간업무가 아직 없습니다. 먼저 금주 업무를 올리거나 주간업무를 만들어 주세요.',
  too_long: `차주 할 일은 ${NEXT_WEEK_LIMIT}자 이하로 써 주세요.`,
  conflict: '다른 곳에서 동시에 고치고 있습니다. 잠시 후 다시 시도해 주세요.',
};

export interface NextWeekResult { state: string; document_id: string | null; previous: string; message: string }

/** 085 가 아직 운영에 없으면(함수 없음) 생성은 막지 않고 안내만 */
function rpcCheck(error: { code?: string; message?: string } | null) {
  if (error?.code === 'PGRST202' || error?.message?.includes('autolog_set_next_week_plan')) {
    throw new ApiError('차주 할 일 쓰기를 아직 사용할 수 없습니다. 관리자에게 문의해 주세요.', 503);
  }
  dbCheck(error);
}

async function readPlan(admin: ReturnType<typeof autologAdmin>, userId: string, documentId: string) {
  const { data, error } = await admin.from('documents').select('input_values').eq('id', documentId).eq('created_by', userId).maybeSingle();
  dbCheck(error);
  const values = (data?.input_values ?? {}) as Record<string, unknown>;
  return typeof values.next_week_plan === 'string' ? values.next_week_plan : '';
}

/** 이번 주(또는 date 가 속한 주) 반영 대상 문서의 차주 할 일 — 문서를 새로 만들지 않는다 */
export async function getNextWeekPlan(userId: string, raw: unknown): Promise<{ week_start: string; document_id: string | null; plan: string }> {
  const body = parse(nextWeekGetSchema, raw);
  const start = weekStart(body.date ?? todayKst());
  const admin = autologAdmin(); await autologBudget(userId, admin, 'read');
  const documentId = await weekDocument(admin, userId, start);
  return { week_start: start, document_id: documentId, plan: documentId ? await readPlan(admin, userId, documentId) : '' };
}

/** 이 주의 반영 대상 문서 id — 없으면 null(새로 만들지 않는다) */
async function weekDocument(admin: ReturnType<typeof autologAdmin>, userId: string, start: string) {
  const week = await admin.from('autolog_weeks').select('document_id').eq('user_id', userId).eq('week_start', start).maybeSingle();
  dbCheck(week.error);
  return (week.data?.document_id as string | null | undefined) ?? null;
}

/**
 * 차주 할 일을 이 내용으로 바꾼다(덮어쓰기) — 앞 내용을 살리려면 get 으로 읽어 합친 전체를 보낸다.
 * 이 주의 반영 대상 주간업무가 있을 때만 쓴다(문서를 새로 만들지 않음 — 항목 없는 주에 빈 주간업무가 생기지 않게, 12-07 리뷰).
 */
export async function setNextWeekPlan(userId: string, raw: unknown): Promise<NextWeekResult> {
  const plan = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).plan : undefined);
  if (typeof plan === 'string' && plan.trim().length > NEXT_WEEK_LIMIT) throw new ApiError(STATE_MESSAGES.too_long);
  const body = parse(nextWeekSetSchema, raw);
  const date = body.date ?? todayKst(); checkWriteDate(date);
  const start = weekStart(date);
  const admin = autologAdmin(); await autologBudget(userId, admin);
  for (let attempt = 0; attempt < 3; attempt++) {
    // 매 시도 다시 찾는다 — 반영 대상이 바뀌어 conflict 가 났으면 새 대상으로
    const documentId = await weekDocument(admin, userId, start);
    if (!documentId) return { state: 'no_document', document_id: null, previous: '', message: STATE_MESSAGES.no_document };
    const previous = await readPlan(admin, userId, documentId);
    const { data, error } = await admin.rpc('autolog_set_next_week_plan', {
      p_document: documentId, p_user: userId, p_week_start: start, p_expected: previous, p_plan: body.plan,
    });
    rpcCheck(error);
    const state = data as string;
    if (state === 'conflict' && attempt < 2) continue;
    return { state, document_id: documentId, previous, message: STATE_MESSAGES[state] ?? '차주 할 일을 반영하지 못했습니다.' };
  }
  return { state: 'conflict', document_id: null, previous: '', message: STATE_MESSAGES.conflict };
}
