import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { requireAdminOrCeo } from '@/lib/http/admin-guard';
import { setUnlockCookie } from '@/lib/http/account-unlock';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyLockPassword } from '@/lib/http/lock-secret';

// POST — 계정관리 진입 비밀번호 검증
export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: '서버 오류' }, { status: 500 });

  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  const guard = await requireAdminOrCeo(supabase, userId);
  if (guard) return guard;

  const { password } = await request.json().catch(() => ({})) as { password?: unknown };
  if (!password) return NextResponse.json({ valid: false }, { status: 400 });

  try {
    const { valid, notSet } = await verifyLockPassword(createAdminSupabaseClient() as unknown as SupabaseClient, userId, 'account_lock_hash', password);
    if (notSet) return NextResponse.json({ valid: false, notSet: true });
    const res = NextResponse.json({ valid });
    if (valid) setUnlockCookie(res, userId, Date.now());
    return res;
  } catch {
    // 조회 실패를 '미설정'으로 보지 않는다(화면이 새 비밀번호 설정을 띄워 기존 잠금을 덮어쓸 수 있었다)
    return NextResponse.json({ error: '잠금 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}
