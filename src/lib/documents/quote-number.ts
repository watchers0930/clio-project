import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { isQuoteTemplateName } from '@/lib/templates/quote';

// 견적번호 자동채번(081 next_quote_number) — 견적서 '견적번호' 칸이 비었을 때만 서버가 붙인다.

/** Q-연도-순번(3자리, 1000부터는 그대로) */
export function formatQuoteNumber(year: number, seq: number): string {
  return `Q-${year}-${String(seq).padStart(3, '0')}`;
}

/**
 * 견적서 생성 때 서버가 덮어쓸 입력값 — 견적번호가 비었으면 { quote_no }, 아니면 {}.
 * 직접 적은 번호는 그대로 둔다. 채번 실패(함수 없음·DB 오류)는 로그만 남기고 빈칸으로 생성한다(생성 자체는 막지 않음).
 */
export async function serverQuoteInputs(
  templateName: string,
  raw: unknown,
  year: number,
  loadAdmin = (): SupabaseClient => createAdminSupabaseClient(),
): Promise<Record<string, string>> {
  if (!isQuoteTemplateName(templateName)) return {};
  const current = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).quote_no : undefined;
  if (typeof current === 'string' && current.trim()) return {};
  const { data, error } = await loadAdmin().rpc('next_quote_number', { p_year: year });
  if (error || typeof data !== 'number' || data < 1) {
    console.error('[quote-number]', error?.code ?? error?.message ?? 'invalid result');
    return {};
  }
  return { quote_no: formatQuoteNumber(year, data) };
}
