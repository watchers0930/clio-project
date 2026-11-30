import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { checkRowStoragePath } from '@/lib/storage/files-bucket';
import { getAuthUserId } from '@/lib/auth-helper';
import { stripEmbeddedInputs } from '@/lib/documents/embedded-inputs';
import { recordAuditEvent } from '@/lib/audit';
import { consumeBudget } from '@/lib/http/rate-limit';
import { ApiError } from '@/lib/http/api-error';
import { verifyLinkPassword } from '@/lib/share/link-password';
import { getExternalShareRight } from '@/lib/share/share-rights';
import { isShareResourceId, isShareResourceType } from '@/lib/share/share-request';

// 비밀번호 '틀린' 시도 한도 — 링크별(키=링크 id, 072 consume_rate_limit 재사용). 정답은 세지 않는다(여러 수신자가 정상 열람해도 안 잠기게).
// 검증 전에 초과 여부를 읽고(초과면 비교 자체를 안 함), 틀렸을 때만 차감한다.
const PASSWORD_ATTEMPTS = { limit: 10, windowSeconds: 900 };
const PASSWORD_BUCKET = 'share:password';

function tooManyAttempts(resetAt: string) {
  const seconds = Math.max(1, Math.ceil((Date.parse(resetAt) - Date.now()) / 1000));
  return NextResponse.json(
    { error: '비밀번호 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
    { status: 429, headers: { 'Retry-After': String(seconds) } },
  );
}

/** 비밀번호는 URL 이 아니라 헤더로(접근 로그·브라우저 기록에 남지 않게). 한글은 encodeURIComponent 로 온다 */
function readPassword(request: NextRequest): string | null {
  const raw = request.headers.get('x-share-password');
  if (!raw) return null;
  try { return decodeURIComponent(raw); } catch { return null; }
}

/**
 * GET /api/share/[token] — 공유 링크 내용 조회 (공개)
 * header: X-Share-Password? (비밀번호 보호 링크, encodeURIComponent)
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  // 헤더(비밀번호)에 따라 응답이 달라지는 공개 응답 — 어떤 중간 캐시에도 남기지 않는다
  const res = await getShared(request, context);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

async function getShared(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  try {
    const { token } = await params;
    const password = readPassword(request);

    const admin = createAdminSupabaseClient();

    // 토큰으로 링크 조회
    const { data: link } = await admin
      .from('shared_links')
      .select('*')
      .eq('token', token)
      .single();

    if (!link) {
      return NextResponse.json({ error: '존재하지 않는 링크입니다.' }, { status: 404 });
    }

    // 만료 확인
    if (link.expires_at && new Date(link.expires_at) < new Date()) {
      return NextResponse.json({ error: '만료된 링크입니다.', expired: true }, { status: 410 });
    }

    // 만든 사람이 지금도 외부 공개 권한이 있는가 — 퇴사·비활성·관리자 해제·대상 삭제면 링크를 지운다.
    // 일시 중지로 두면 권한이 돌아올 때 되살아나고, 그동안 소유자·관리자 목록에도 안 보여 끊을 수 없다.
    // 조회 오류는 throw(500) — 확정 판정일 때만 지운다. 없는 링크와 구분하지 않는다(404).
    const right = link.created_by && isShareResourceType(link.resource_type) && isShareResourceId(link.resource_id)
      ? await getExternalShareRight(link.resource_type, link.resource_id, link.created_by)
      : 'missing';
    if (right !== 'ok') {
      const { data: removed, error: removeError } = await admin.from('shared_links').delete().eq('id', link.id).select('id');
      // 지우지 못해도 404 는 그대로(다음 조회 때 다시 시도) — 원인 추적용 로그만
      if (removeError) console.error('[share/token/GET] auto-revoke delete', removeError.message);
      if (removed?.length) {
        await recordAuditEvent(admin, {
          userId: null,
          action: 'share.link.auto_revoke',
          targetType: link.resource_type,
          targetId: link.resource_id,
          // 복구·추적용(토큰은 비밀이라 남기지 않는다)
          details: {
            link_id: link.id, created_by: link.created_by, reason: right,
            title: link.title, expires_at: link.expires_at, has_password: !!link.password_hash,
          },
        });
      }
      return NextResponse.json({ error: '존재하지 않는 링크입니다.' }, { status: 404 });
    }

    // 비밀번호 확인
    if (link.password_hash) {
      if (!password) {
        return NextResponse.json({ error: '비밀번호가 필요합니다.', needPassword: true }, { status: 401 });
      }
      // api_rate_limits 는 생성 타입에 없는 서버 전용 테이블(072) — 읽는 칼럼만 명시
      const { data: attemptsRow, error: attemptsError } = await admin
        .from('api_rate_limits')
        .select('used, reset_at')
        .eq('user_id', link.id)
        .eq('bucket', PASSWORD_BUCKET)
        .maybeSingle();
      const attempts = attemptsRow as { used: number; reset_at: string } | null;
      if (attemptsError) return NextResponse.json({ error: '잠시 후 다시 시도해 주세요.' }, { status: 503 });
      if (attempts && attempts.used >= PASSWORD_ATTEMPTS.limit && Date.parse(attempts.reset_at) > Date.now()) {
        return tooManyAttempts(attempts.reset_at);
      }
      if (!(await verifyLinkPassword(password, link.password_hash))) {
        try {
          await consumeBudget(admin, link.id, PASSWORD_BUCKET, PASSWORD_ATTEMPTS);
        } catch (err) {
          if (err instanceof ApiError && err.status === 429) {
            return NextResponse.json(
              { error: '비밀번호 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
              { status: 429, headers: err.extra.headers },
            );
          }
          return NextResponse.json({ error: '잠시 후 다시 시도해 주세요.' }, { status: 503 });
        }
        return NextResponse.json({ error: '비밀번호가 올바르지 않습니다.', needPassword: true }, { status: 401 });
      }
    }

    // 조회수 증가
    await admin.from('shared_links').update({ view_count: (link.view_count ?? 0) + 1 }).eq('id', link.id);

    // 리소스 내용 조회
    if (link.resource_type === 'document') {
      const { data: doc } = await admin
        .from('documents')
        .select('id, title, content, created_at, status')
        .eq('id', link.resource_id)
        .single();

      if (!doc) return NextResponse.json({ error: '문서를 찾을 수 없습니다.' }, { status: 404 });

      return NextResponse.json({
        type: 'document',
        title: link.title ?? doc.title,
        content: doc.content == null ? null : stripEmbeddedInputs(doc.content), // 외부 공개 화면 — 내부 입력값 주석 제외
        createdAt: doc.created_at,
        expiresAt: link.expires_at,
      });
    }

    if (link.resource_type === 'file') {
      const { data: file } = await admin
        .from('files')
        .select('id, name, type, size, storage_path, created_at')
        .eq('id', link.resource_id)
        .single();

      if (!file) return NextResponse.json({ error: '파일을 찾을 수 없습니다.' }, { status: 404 });
      if (!checkRowStoragePath(file.storage_path, 'file', 'share', file.id)) {
        return NextResponse.json({ error: '파일 경로 정보가 없습니다.' }, { status: 404 });
      }

      // 다운로드 URL 생성 (1시간 유효)
      const { data: urlData } = await admin.storage
        .from('files')
        .createSignedUrl(file.storage_path, 3600);

      return NextResponse.json({
        type: 'file',
        title: link.title ?? file.name,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        downloadUrl: urlData?.signedUrl ?? null,
        createdAt: file.created_at,
        expiresAt: link.expires_at,
      });
    }

    return NextResponse.json({ error: '알 수 없는 리소스 유형입니다.' }, { status: 400 });
  } catch (err) {
    console.error('[share/token/GET]', err);
    return NextResponse.json({ error: '조회 중 오류가 발생했습니다.' }, { status: 500 });
  }
}

/**
 * DELETE /api/share/[token] — 공유 링크 삭제 (인증 필요)
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(_request);
  if (mutation.error) return mutation.error;
  try {
    const { token } = await params;

    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ error: 'DB 미설정' }, { status: 503 });
    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 });

    const admin = createAdminSupabaseClient();
    if (!/^[0-9a-f]{32}$/.test(token)) return NextResponse.json({ error: '공유 링크를 찾을 수 없습니다.' }, { status: 404 });
    const { data: deleted, error } = await admin
      .from('shared_links')
      .delete()
      .eq('token', token)
      .eq('created_by', authUserId)
      .select('id, resource_type, resource_id');

    if (error) return NextResponse.json({ error: '삭제에 실패했습니다.' }, { status: 500 });
    // 지운 행이 없으면(남의 링크·이미 해제됨) 성공으로 보이지 않게 404
    if (!deleted?.length) return NextResponse.json({ error: '공유 링크를 찾을 수 없습니다.' }, { status: 404 });

    // 생성(share.link.create)과 짝 — 외부 공개 이력의 끝을 남긴다
    await recordAuditEvent(admin, {
      userId: authUserId,
      action: 'share.link.revoke',
      targetType: deleted[0].resource_type,
      targetId: deleted[0].resource_id,
      details: { link_id: deleted[0].id },
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[share/token/DELETE]', err);
    return NextResponse.json({ error: '삭제 중 오류가 발생했습니다.' }, { status: 500 });
  }
}
