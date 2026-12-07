import { randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { isQuoteTemplateName } from '@/lib/templates/quote';

// 견적번호 자동 부여 — 견적서 '견적번호' 칸이 비었을 때만 서버가 붙인다.
// 형식: 숫자 8자리-3자리-3자리 무작위(12-07 대장 지시, 이전 081 연도별 순번 Q-연도-NNN 대체 — 081 함수·테이블은 DB에 남아 있으나 쓰지 않음)

const SEGMENTS = [8, 3, 3] as const;
const MAX_TRIES = 5;

const digits = (n: number, pick: (max: number) => number) => Array.from({ length: n }, () => String(pick(10))).join('');

/** 12345678-123-123 — pick 은 0 이상 max 미만 정수(기본 crypto.randomInt) */
export function randomQuoteNumber(pick: (max: number) => number = randomInt): string {
  return SEGMENTS.map((n) => digits(n, pick)).join('-');
}

/** 같은 견적번호의 문서가 이미 있는지 — 조회 실패는 null(판단 불가) */
async function quoteNumberTaken(admin: SupabaseClient, quoteNo: string): Promise<boolean | null> {
  const { data, error } = await admin.from('documents').select('id').eq('input_values->>quote_no', quoteNo).limit(1);
  if (error) {
    console.error('[quote-number]', error.code ?? error.message);
    return null;
  }
  return (data?.length ?? 0) > 0;
}

/**
 * 견적서 생성 때 서버가 덮어쓸 입력값 — 견적번호가 비었으면 { quote_no }, 아니면 {}.
 * 직접 적은 번호는 그대로 둔다. 경우의 수가 10^14 라 겹칠 일은 사실상 없지만, 같은 번호가 있으면 다시 뽑는다(최대 5회).
 * 중복 조회가 실패하면 뽑은 번호를 그대로 쓴다(생성 자체는 막지 않음).
 */
export async function serverQuoteInputs(
  templateName: string,
  raw: unknown,
  loadAdmin = (): SupabaseClient => createAdminSupabaseClient(),
  pick: (max: number) => number = randomInt,
): Promise<Record<string, string>> {
  if (!isQuoteTemplateName(templateName)) return {};
  const current = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).quote_no : undefined;
  if (typeof current === 'string' && current.trim()) return {};
  const admin = loadAdmin();
  let candidate = randomQuoteNumber(pick);
  for (let i = 1; i < MAX_TRIES; i++) {
    if ((await quoteNumberTaken(admin, candidate)) !== true) break;
    candidate = randomQuoteNumber(pick);
  }
  return { quote_no: candidate };
}
