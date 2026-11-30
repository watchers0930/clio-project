import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import type { SupabaseClient } from '@supabase/supabase-js';
import { changeLock, readLockHash } from '@/lib/http/lock-secret';

// 잠금 규칙(조회 오류 fail-closed·기존 잠금 변경·해제 시 현재 비밀번호 확인)은 lib/http/lock-secret 한 곳에 있다.

// GET — 잠금 설정 여부 조회(조회 실패는 503)
export async function GET() {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: '서버 오류' }, { status: 500 });

  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  try {
    const hash = await readLockHash(createAdminSupabaseClient() as unknown as SupabaseClient, userId, 'memo_lock_hash');
    return NextResponse.json({ enabled: !!hash });
  } catch {
    return NextResponse.json({ error: '잠금 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}

// POST — 설정·변경 { password, currentPassword? } / 해제 { password: null, currentPassword } — 설정돼 있으면 현재 비밀번호 필수
export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: '서버 오류' }, { status: 500 });

  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  const body = await request.json().catch(() => ({})) as { password?: unknown; currentPassword?: unknown };
  const result = await changeLock(createAdminSupabaseClient() as unknown as SupabaseClient, {
    userId, column: 'memo_lock_hash', currentPassword: body.currentPassword, nextPassword: body.password ?? null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true, enabled: result.enabled });
}
