import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { requireAdminOrCeo } from '@/lib/http/admin-guard';
import { setUnlockCookie } from '@/lib/http/account-unlock';
import { changeLock, readLockHash } from '@/lib/http/lock-secret';

// 잠금 규칙(조회 오류 fail-closed·기존 잠금 변경 시 현재 비밀번호 확인)은 lib/http/lock-secret 한 곳에 있다.

// GET — 비밀번호 설정 여부 조회(조회 실패는 503 — '미설정'으로 보면 화면이 새 비밀번호 설정을 띄운다)
export async function GET() {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: '서버 오류' }, { status: 500 });

  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  const guard = await requireAdminOrCeo(supabase, userId);
  if (guard) return guard;

  try {
    const hash = await readLockHash(createAdminSupabaseClient() as unknown as SupabaseClient, userId, 'account_lock_hash');
    return NextResponse.json({ enabled: !!hash });
  } catch {
    return NextResponse.json({ error: '잠금 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
}

// POST — 비밀번호 설정·변경 { password, currentPassword? } — 이미 설정돼 있으면 현재 비밀번호가 맞아야 한다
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

  const body = await request.json().catch(() => ({})) as { password?: unknown; currentPassword?: unknown };
  // 계정관리 잠금은 해제(null) 경로가 없다 — 설정·변경만
  if (body.password === null || body.password === undefined) {
    return NextResponse.json({ error: '비밀번호는 4자 이상이어야 합니다.' }, { status: 400 });
  }
  const result = await changeLock(createAdminSupabaseClient() as unknown as SupabaseClient, {
    userId, column: 'account_lock_hash', currentPassword: body.currentPassword, nextPassword: body.password,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  // 방금 비밀번호를 정한(또는 현재 비밀번호를 증명한) 사용자 — 바로 들어갈 수 있게 해제 쿠키
  const res = NextResponse.json({ success: true });
  setUnlockCookie(res, userId, Date.now());
  return res;
}
