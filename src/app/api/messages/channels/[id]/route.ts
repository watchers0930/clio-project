import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { isChannelMember, notChannelMember } from '@/lib/messages/channel-access';
import { beforeCursorFilter, parseBeforeCursor } from '@/lib/messages/message-cursor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: channelId } = await params;
    const { searchParams } = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') ?? 50)));
    const cursor = parseBeforeCursor(searchParams.get('before'), searchParams.get('beforeId'));
    if (cursor === 'invalid') return NextResponse.json({ success: false, error: '잘못된 조회 기준입니다.' }, { status: 400 });

    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    const admin = createAdminSupabaseClient();
    // 가입한 채널만 조회 — service role 조회라 RLS 가 막아주지 않는다
    if (!(await isChannelMember(admin, channelId, authUserId))) return notChannelMember();

    let query = admin
      .from('messages')
      .select('*, users:sender_id(name, avatar_url), documents:document_id(id, title, status), shared_file:shared_file_id(id, name, type, size)')
      .eq('channel_id', channelId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);

    // 이전 페이지: 같은 시각 메시지가 페이지 경계에 걸려도 빠지지 않게 (created_at, id) 로 자른다
    if (cursor?.id) query = query.or(beforeCursorFilter({ createdAt: cursor.createdAt, id: cursor.id }));
    else if (cursor) query = query.lt('created_at', cursor.createdAt);

    const { data, error } = await query;
    if (error) {
      console.error('[messages/channels/[id]/GET]', error.message);
      return NextResponse.json({ success: false, error: '메시지 조회 실패' }, { status: 500 });
    }

    interface MsgRow { id: string; channel_id: string; sender_id?: string | null; content: string; created_at: string; attachment_name?: string | null; attachment_size?: string | null; client_key?: string | null; users?: { name: string; avatar_url: string | null } | null; documents?: { id: string; title: string; status: string } | null; shared_file?: { id: string; name: string; type: string | null; size: number } | null }
    const rows = (data ?? []) as MsgRow[];
    const messages = rows.reverse().map((m) => ({
      id: m.id,
      channelId: m.channel_id,
      userId: m.sender_id ?? '',
      userName: m.users?.name ?? '알 수 없음',
      avatarUrl: m.users?.avatar_url ?? null,
      content: m.content,
      createdAt: m.created_at,
      document: m.documents ?? null,
      sharedFile: m.shared_file ?? null,
      attachmentName: m.attachment_name ?? null,
      attachmentSize: m.attachment_size ?? null,
      // 전송 키는 내 메시지만(화면이 임시 메시지와 짝짓는 용도 — 남의 키는 내려주지 않음)
      clientKey: m.sender_id === authUserId ? (m.client_key ?? null) : null,
    }));

    // last_read_at 갱신 — '지금'이 아니라 실제로 내려준 마지막 메시지 시각까지만 읽음으로 본다.
    // (조회 직후 도착한 메시지가 화면에 안 나온 채 읽음 처리되던 결함) 이전 페이지 조회로 뒤로 가지 않게 조건부 갱신.
    const newestShown = rows.length > 0 ? rows[rows.length - 1].created_at : null;
    if (newestShown) {
      const { error: readError } = await admin.from('channel_members')
        .update({ last_read_at: newestShown })
        .eq('channel_id', channelId)
        .eq('user_id', authUserId)
        .or(`last_read_at.is.null,last_read_at.lt."${newestShown}"`);
      if (readError) console.warn('[messages/channels/[id]/GET] last_read_at', readError.message);
    }

    return NextResponse.json({ success: true, data: messages });
  } catch {
    return NextResponse.json({ success: false, error: '메시지 조회 중 오류' }, { status: 500 });
  }
}
