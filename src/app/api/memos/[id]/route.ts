import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getAuthUserId } from '@/lib/auth-helper';
import { ApiError } from '@/lib/http/api-error';
import { memoUpdateSchema, parseMemoInput } from '@/lib/memos/memo-service';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    // 만들기와 같은 검증(제목·내용 길이·색상·제어 문자) — 수정으로 우회되지 않게
    let updates: Record<string, unknown>;
    try { updates = parseMemoInput(memoUpdateSchema, await request.json().catch(() => null)); }
    catch (e) { if (e instanceof ApiError) return NextResponse.json({ success: false, error: e.message }, { status: e.status }); throw e; }
    if ('content' in updates && typeof updates.content === 'string' && !updates.content.trim()) updates.content = null;
    if (Object.keys(updates).length === 0) return NextResponse.json({ success: false, error: '수정할 내용이 없습니다.' }, { status: 400 });
    const admin = createAdminSupabaseClient();

    // 본인 확인
    const { data: existing } = await admin.from('memos').select('created_by').eq('id', id).single();
    if (!existing || existing.created_by !== authUserId) {
      return NextResponse.json({ success: false, error: '권한 없음' }, { status: 403 });
    }

    const { data, error } = await admin
      .from('memos')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('[memos/PATCH]', error.message);
      return NextResponse.json({ success: false, error: '수정 실패' }, { status: 500 });
    }

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[memos/PATCH] error:', err);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(_request);
  if (mutation.error) return mutation.error;
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    const admin = createAdminSupabaseClient();

    const { data: existing } = await admin.from('memos').select('created_by').eq('id', id).single();
    if (!existing || existing.created_by !== authUserId) {
      return NextResponse.json({ success: false, error: '권한 없음' }, { status: 403 });
    }

    const { error } = await admin.from('memos').delete().eq('id', id);
    if (error) {
      console.error('[memos/DELETE]', error.message);
      return NextResponse.json({ success: false, error: '삭제 실패' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[memos/DELETE] error:', err);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
}
