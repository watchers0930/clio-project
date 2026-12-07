import { z } from 'zod';
import { ApiError } from '@/lib/http/api-error';
import { addDays, todayKst, weekStart } from './week';
export const normalizeKey = (s: string) => s.normalize('NFC').toLowerCase().trim().replace(/[\s_]+/g, '-').replace(/[^a-z0-9가-힣-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
export const oneLine = (s: string) => s.normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => Number.isFinite(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, '올바른 날짜가 필요합니다.');
export const keySchema = z.string().max(200).transform(normalizeKey).pipe(z.string().regex(/^[a-z0-9가-힣][a-z0-9가-힣-]{0,39}$/));
const line = (max: number, min = 0) => z.string().max(max * 4).transform(oneLine).pipe(z.string().min(min).max(max));
export const itemSchema = z.object({ date: dateSchema.optional(), task_key: keySchema.optional(), title: line(60, 1), content: line(300).default(''), progress: line(20).default(''), project: line(40).default('') }).strict();
export const identitySchema = z.object({ date: dateSchema, task_key: keySchema }).strict();
export const deleteSchema = identitySchema.extend({ id: z.uuid().optional() });
export const restoreSchema = z.union([identitySchema, z.object({ id: z.uuid() }).strict()]);
function aliases(raw: unknown, mapping: Record<string, string>) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const body = { ...raw } as Record<string, unknown>;
  for (const [from, to] of Object.entries(mapping)) {
    if (from in body && !(to in body)) { body[to] = body[from]; delete body[from]; }
  }
  return body;
}
export const weekSchema = z.preprocess(b => aliases(b, { weekStart: 'week_start' }), z.object({ week_start: dateSchema }).strict().refine(b => weekStart(b.week_start) === b.week_start, '주 시작일은 월요일이어야 합니다.'));
export const targetSchema = z.preprocess(b => aliases(b, { weekStart: 'week_start', documentId: 'document_id' }), z.object({ week_start: dateSchema, document_id: z.uuid().nullable() }).strict().refine(b => weekStart(b.week_start) === b.week_start));
export const settingsSchema = z.object({ enabled: z.boolean().optional(), reminder: z.boolean().optional() }).strict().refine(b => Object.keys(b).length > 0);
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError('입력값을 확인해 주세요.');
  return result.data;
}
export function checkWriteDate(date: string, today = todayKst()) {
  if (date < addDays(today, -13) || date > today) throw new ApiError('오늘부터 지난 13일 이내의 날짜만 올릴 수 있습니다.');
}
export function listRange(input: { from?: string; to?: string }) {
  const to = parse(dateSchema, input.to ?? todayKst());
  const from = parse(dateSchema, input.from ?? weekStart(to));
  if (from > to || addDays(from, 30) < to) throw new ApiError('조회 기간은 최대 31일입니다.');
  return { from, to };
}
