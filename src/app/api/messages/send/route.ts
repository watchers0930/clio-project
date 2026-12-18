import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import type { DbMessage } from '@/lib/supabase/types';
import { isChannelMember, notChannelMember } from '@/lib/messages/channel-access';
import { canAccessDocument, getUserRoleInfo } from '@/lib/permissions';
import { uuid } from '@/lib/attendance/date';
import { validateMessageContent } from '@/lib/messages/message-cursor';

export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    const { clientKey, channelId, content, documentId } = await request.json();
    // 화면이 만든 전송 키(선택, 089) — 응답이 끊겨 다시 보내도 (보낸 사람, 키) 유일 제약이 두 번 저장을 막는다
    if (clientKey !== undefined && clientKey !== null && !uuid(clientKey)) {
      return NextResponse.json({ success: false, error: '잘못된 전송 키입니다.' }, { status: 400 });
    }

    if (!uuid(channelId)) return NextResponse.json({ success: false, error: '채널 ID가 필요합니다.' }, { status: 400 });
    const checked = validateMessageContent(content);
    if (!checked.ok) return NextResponse.json({ success: false, error: checked.error }, { status: 400 });

    // adminClient로 INSERT (RLS bypass — sender_id가 auth.uid()와 다를 수 있으므로)
    const admin = createAdminSupabaseClient();
    if (!(await isChannelMember(admin, channelId, authUserId))) return notChannelMember();

    // 문서 공유 메시지: 보낸 사람이 볼 수 있는 문서만 (수신자는 메시지의 문서 링크로 열람)
    if (documentId !== undefined && documentId !== null) {
      const roleInfo = uuid(documentId) ? await getUserRoleInfo(supabase, authUserId) : null;
      if (!roleInfo || !(await canAccessDocument(admin, authUserId, roleInfo.role, roleInfo.department_id, documentId))) {
        return NextResponse.json({ success: false, error: '공유할 수 없는 문서입니다.' }, { status: 403 });
      }
    }

    const insertData: Pick<DbMessage, 'channel_id' | 'sender_id' | 'content' | 'document_id' | 'client_key'> = {
      channel_id: channelId,
      sender_id: authUserId,
      content: checked.content,
      document_id: documentId ?? null,
      client_key: clientKey ?? null,
    };

    const { data, error } = await admin.from('messages').insert(insertData).select().single();

    if (error?.code === '23505' && clientKey) {
      // 내가 같은 키로 이미 보낸 메시지가 저장돼 있음(응답만 끊김) — 그 메시지를 돌려준다.
      // 키는 보낸 사람 범위라 다른 사람 메시지의 존재 여부는 알 수 없다
      const { data: existing } = await admin.from('messages').select('*')
        .eq('sender_id', authUserId).eq('client_key', clientKey).maybeSingle();
      // 같은 요청의 재전송일 때만(방·내용·문서가 모두 같음) — 키를 다른 요청에 재사용하면 거절
      if (existing && existing.channel_id === channelId && existing.content === insertData.content
        && (existing.document_id ?? null) === insertData.document_id && !existing.shared_file_id) {
        return NextResponse.json({ success: true, data: existing }, { status: 200 });
      }
      return NextResponse.json({ success: false, error: '메시지를 보내지 못했습니다.' }, { status: 409 });
    }

    if (error) {
      console.error('[messages/send]', error.message);
      return NextResponse.json({ success: false, error: '메시지 전송에 실패했습니다.' }, { status: 500 });
    }

    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: '메시지 전송 중 오류' }, { status: 500 });
  }
}
