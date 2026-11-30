import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyLockPassword } from '@/lib/http/lock-secret';

// POST — 비밀번호 검증
export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: '서버 오류' }, { status: 500 });

  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  const body = await request.json();
  const { password } = body as { password: string };

  if (!password) return NextResponse.json({ valid: false }, { status: 400 });

  try {
    const { valid, notSet } = await verifyLockPassword(createAdminSupabaseClient() as unknown as SupabaseClient, userId, 'memo_lock_hash', password);
    // 잠금 미설정이면 통과(메모 잠금 화면을 띄울 이유가 없음). 조회 실패는 통과시키지 않는다
    return NextResponse.json({ valid: notSet || valid });
  } catch {
    return NextResponse.json({ valid: false, error: '잠금 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}
