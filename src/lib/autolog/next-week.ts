import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { autologAdmin, dbCheck } from './db';
import { checkWriteDate, dateSchema, parse } from './item-request';
import { autologBudget } from './items-service';
import { documentCreatedAt, todayKst, weekPeriod, weekStart } from './week';
import { userProfile } from './user-profile';

/**
 * 클리오 커넥터 — 이번 주 주간업무의 '차주 할 일'(next_week_plan) 읽기·쓰기(12-07 기능 피드백 2).
 * 쓰기는 DB 함수 autolog_set_next_week_plan(085)이 잠금·결재 상태·새 버전·'읽을 때 본 값'을 확인하고 이 키만 바꾼다.
 * 문서 확보는 금주 업무 반영(syncWeek)과 같은 autolog_ensure_week_document.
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
  const week = await admin.from('autolog_weeks').select('document_id').eq('user_id', userId).eq('week_start', start).maybeSingle();
  dbCheck(week.error);
  const documentId = (week.data?.document_id as string | null | undefined) ?? null;
  return { week_start: start, document_id: documentId, plan: documentId ? await readPlan(admin, userId, documentId) : '' };
}

/** 차주 할 일을 이 내용으로 바꾼다(덮어쓰기) — 앞 내용을 살리려면 get 으로 읽어 합친 전체를 보낸다 */
export async function setNextWeekPlan(userId: string, raw: unknown): Promise<NextWeekResult> {
  const body = parse(nextWeekSetSchema, raw);
  const date = body.date ?? todayKst(); checkWriteDate(date);
  const start = weekStart(date);
  const admin = autologAdmin(); await autologBudget(userId, admin);
  const profile = await userProfile(admin, userId);
  const created = documentCreatedAt(date);
  // 금주 업무 반영(syncWeek)과 같은 문서 확보 — report_title 은 필수 입력값(R16)
  const inputs = { ...profile, __template_name: '주간업무', report_title: '주간업무', work_rows: '[]', report_period: weekPeriod(start, [date]), report_date: date };
  const ensured = await admin.rpc('autolog_ensure_week_document', { p_user: userId, p_week_start: start,
    p_title: `주간업무 (${todayKst(new Date(created))})`, p_content: '', p_input_values: inputs, p_created_at: created });
  dbCheck(ensured.error);
  const ensure = ensured.data?.[0] as { document_id: string | null; state: string } | undefined;
  if (!ensure) throw new Error('autolog ensure returned no state');
  if (!ensure.document_id) return { state: ensure.state, document_id: null, previous: '', message: STATE_MESSAGES[ensure.state] ?? '주간업무를 준비하지 못했습니다.' };

  for (let attempt = 0; attempt < 3; attempt++) {
    const previous = await readPlan(admin, userId, ensure.document_id);
    const { data, error } = await admin.rpc('autolog_set_next_week_plan', {
      p_document: ensure.document_id, p_user: userId, p_week_start: start, p_expected: previous, p_plan: body.plan,
    });
    rpcCheck(error);
    const state = data as string;
    if (state === 'conflict' && attempt < 2) continue;
    return { state, document_id: ensure.document_id, previous, message: STATE_MESSAGES[state] ?? '차주 할 일을 반영하지 못했습니다.' };
  }
  return { state: 'conflict', document_id: ensure.document_id, previous: '', message: STATE_MESSAGES.conflict };
}
