import { assertAiBudgetAvailable, runAiBudget } from '@/lib/http/ai-budget-context';
/**
 * POST /api/memos/[id]/embed
 * 메모 임베딩 생성·갱신 (fire-and-forget 용도)
 * - 인증 확인 + 메모 소유권 확인
 * - title + "\n" + content 임베딩 생성 후 memo_embeddings UPSERT
 * - 해당 user_id의 memo_groups 캐시 즉시 삭제 (무효화)
 */

import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getAuthUserId } from '@/lib/auth-helper';
import { embedMemo } from '@/lib/memos/memo-embedding';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(_request);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:embedding', internal: false }, async () => {
  try {
    const { id } = await params;

    // 인증 확인
    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });
    }
    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) {
      return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });
    }

    // 소유권 확인·임베딩·캐시 정리는 공용 함수(AI 저장 memo_create 와 같은 경로)
    const result = await embedMemo(createAdminSupabaseClient(), authUserId, id);
    if (result === 'not_found') return NextResponse.json({ success: false, error: '메모 없음' }, { status: 404 });
    if (result === 'forbidden') return NextResponse.json({ success: false, error: '권한 없음' }, { status: 403 });
    if (result === 'failed') return NextResponse.json({ success: false, error: '임베딩 저장 실패' }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (err) {
    assertAiBudgetAvailable(err);
    console.error('[embed/POST] error:', err);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
  });
}
