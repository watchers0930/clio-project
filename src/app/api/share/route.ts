import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { recordAuditEvent } from '@/lib/audit';
import { getExternalShareRight } from '@/lib/share/share-rights';
import { isShareResourceId, isShareResourceType, parseShareCreate } from '@/lib/share/share-request';
import { createHash, randomBytes } from 'crypto';

function hashPassword(password: string): string {
  return createHash('sha256').update(password + 'clio-salt').digest('hex');
}

function generateToken(): string {
  return randomBytes(16).toString('hex');
}

const LIST_LIMIT = 200;

/**
 * GET /api/share — 내 공유 링크 목록
 * query: resourceType·resourceId(둘 다 주면 그 대상 링크만) — 공유 창이 전체를 받아 거르지 않게 서버에서 거른다.
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ error: 'DB 미설정' }, { status: 503 });
    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const resourceType = searchParams.get('resourceType');
    const resourceId = searchParams.get('resourceId');
    const filtered = resourceType !== null || resourceId !== null;
    if (filtered && (!isShareResourceType(resourceType) || !isShareResourceId(resourceId))) {
      return NextResponse.json({ error: '리소스 정보가 올바르지 않습니다.' }, { status: 400 });
    }

    const admin = createAdminSupabaseClient();
    let query = admin
      .from('shared_links')
      .select('id, token, resource_type, resource_id, title, expires_at, view_count, created_at, password_hash')
      .eq('created_by', authUserId);
    if (filtered) query = query.eq('resource_type', resourceType!).eq('resource_id', resourceId!);
    const { data: links, error } = await query.order('created_at', { ascending: false }).limit(LIST_LIMIT);
    // 조회 실패를 빈 목록으로 보이면 유출 링크를 끊으러 온 사람이 '링크 없음'으로 오해한다
    if (error) {
      console.error('[share/GET]', error.message);
      return NextResponse.json({ error: '목록 조회 중 오류가 발생했습니다.' }, { status: 500 });
    }

    const result = (links ?? []).map((l) => ({
      id: l.id,
      token: l.token,
      resourceType: l.resource_type,
      resourceId: l.resource_id,
      title: l.title,
      expiresAt: l.expires_at,
      viewCount: l.view_count,
      createdAt: l.created_at,
      hasPassword: !!l.password_hash,
      url: `/share/${l.token}`,
    }));

    // 대상을 지정하면 새 링크를 만들 수 있는지도 알려 준다(공유 창이 만들기 대신 안내를 보이게)
    // 판정 실패가 목록(유출 링크 해제용)까지 막지 않게 — 실패면 null(화면은 만들기만 보류)
    const canCreate = filtered
      ? await getExternalShareRight(resourceType as 'document' | 'file', resourceId!, authUserId)
        .then((right) => right === 'ok')
        .catch((err) => { console.error('[share/GET] canCreate', err); return null; })
      : undefined;
    return NextResponse.json({ links: result, canCreate });
  } catch (err) {
    console.error('[share/GET]', err);
    return NextResponse.json({ error: '목록 조회 중 오류가 발생했습니다.' }, { status: 500 });
  }
}

/**
 * POST /api/share — 공유 링크 생성
 * body: { resourceType, resourceId, title, expiresInDays?, password? }
 */
export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ error: 'DB 미설정' }, { status: 503 });
    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 });

    const parsed = parseShareCreate(await request.json().catch(() => null));
    if (typeof parsed === 'string') return NextResponse.json({ error: parsed }, { status: 400 });
    const { resourceType, resourceId, title, expiresInDays, password } = parsed;

    const admin = createAdminSupabaseClient();
    // 외부 공개는 작성자·업로더·관리자만 — 링크 조회는 서버 권한으로 본문·다운로드 URL 을 내주므로
    // 여기서 막지 않으면 남의 문서·파일 id 만으로 내용을 꺼낼 수 있다. (DB 쓰기는 078 로 서버 전용)
    const right = await getExternalShareRight(resourceType, resourceId, authUserId);
    if (right === 'missing') return NextResponse.json({ error: '공유할 대상을 찾을 수 없습니다.' }, { status: 404 });
    if (right !== 'ok') {
      return NextResponse.json({ error: '외부 링크는 작성자(업로더)나 관리자만 만들 수 있습니다.' }, { status: 403 });
    }

    const token = generateToken();
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;
    const passwordHash = password ? hashPassword(password) : null;

    const { data: link, error } = await admin.from('shared_links').insert({
      token,
      resource_type: resourceType,
      resource_id: resourceId,
      title: title ?? '공유 링크',
      expires_at: expiresAt,
      password_hash: passwordHash,
      created_by: authUserId,
    }).select().single();

    if (error) {
      console.error('[share/POST]', error.message);
      return NextResponse.json({ error: '링크 생성에 실패했습니다.' }, { status: 500 });
    }

    await recordAuditEvent(admin, {
      userId: authUserId,
      action: 'share.link.create',
      targetType: resourceType,
      targetId: resourceId,
      details: {
        title: title ?? '공유 링크',
        expires_in_days: expiresInDays ?? null,
        has_password: !!password,
      },
    });

    return NextResponse.json({
      success: true,
      token: link.token,
      url: `/share/${link.token}`,
    });
  } catch (err) {
    console.error('[share/POST]', err);
    return NextResponse.json({ error: '링크 생성 중 오류가 발생했습니다.' }, { status: 500 });
  }
}
