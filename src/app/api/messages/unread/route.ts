import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';

/**
 * GET /api/messages/unread — 채널별 안 읽은 메시지 수 + 가장 최근 안 읽은 채널
 */
export async function GET() {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, total: 0, channels: {} });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, total: 0, channels: {} });

    const admin = createAdminSupabaseClient();

    // 내가 속한 채널 + last_read_at
    const { data: memberships, error: membershipError } = await admin
      .from('channel_members')
      .select('channel_id, last_read_at')
      .eq('user_id', authUserId);

    // DB 오류를 '안 읽은 것 없음'으로 돌려주면 화면이 0으로 믿고 넘어간다 → 실패로 알린다
    if (membershipError) return NextResponse.json({ success: false, total: 0, channels: {} });
    if (!memberships || memberships.length === 0) {
      return NextResponse.json({ success: true, total: 0, channels: {} });
    }

    const membershipMap = new Map(
      memberships.map((membership) => [
        membership.channel_id,
        membership.last_read_at ?? '1970-01-01T00:00:00Z',
      ]),
    );
    const channelIds = memberships.map((membership) => membership.channel_id);
    // 가장 이른 읽음 시각부터 가져온다(초기값을 1970 으로 두면 늘 1970 이 돼 이미 읽은 메시지로 상한이 채워짐)
    const oldestLastReadAt = [...membershipMap.values()].reduce((minValue, value) => (value < minValue ? value : minValue));

    const { data: messages, error: messagesError } = await admin
      .from('messages')
      .select('channel_id, created_at, sender_id')
      .in('channel_id', channelIds)
      .gt('created_at', oldestLastReadAt)
      .neq('sender_id', authUserId)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (messagesError) return NextResponse.json({ success: false, total: 0, channels: {} });

    const channelUnread: Record<string, number> = {};
    // 최신순 조회라 처음 세는 메시지의 채널이 가장 최근에 안 읽은 메시지가 온 채널
    let latestChannelId: string | null = null;
    for (const message of (messages ?? []) as Array<{ channel_id: string | null; created_at: string; sender_id: string | null }>) {
      if (!message.channel_id) continue;
      const lastRead = membershipMap.get(message.channel_id);
      if (!lastRead || message.created_at <= lastRead) continue;
      latestChannelId ??= message.channel_id;
      channelUnread[message.channel_id] = (channelUnread[message.channel_id] ?? 0) + 1;
    }

    let total = 0;
    for (const unread of Object.values(channelUnread)) {
      total += unread;
    }

    if ((messages ?? []).length === 1000) {
      for (const channelId of channelIds) {
        if (!channelUnread[channelId]) {
          channelUnread[channelId] = 0;
        }
      }
    }

    return NextResponse.json({ success: true, total, channels: channelUnread, latestChannelId });
  } catch {
    return NextResponse.json({ success: false, total: 0, channels: {} });
  }
}
