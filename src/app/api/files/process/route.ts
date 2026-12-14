import { assertAiBudgetAvailable, runAiBudget } from '@/lib/http/ai-budget-context';
import { withMutationOrInternal } from '@/lib/http/mutation-guard';
import { uuid } from '@/lib/attendance/date';
import { ApiError, errorResponse } from '@/lib/http/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { isAllowedStoragePath } from '@/lib/storage/files-bucket';
import { extractText, isAudioFile } from '@/lib/ai/extract-text';
import { chunkText } from '@/lib/ai/chunk-text';
import { generateAndStoreChunks } from '@/lib/ai/embeddings';

// Vercel Hobby Plan 최대 허용 시간 (기본 10초 → 60초로 확장)
export const maxDuration = 300; // 추론 모델 호출(src/lib/ai/models.ts) — 12-14 모델 교체

const AUTO_EXPIRY_EXTRACTION_ENABLED = process.env.ENABLE_AUTO_EXPIRY_EXTRACTION === 'true';

/**
 * POST /api/files/process
 * 업로드된 파일의 텍스트 추출 → 청킹 → 임베딩 → file_chunks 저장
 * Service Role Key 사용 (RLS bypass)
 */
export async function POST(request: NextRequest) {
  try {
    const access = await withMutationOrInternal(request);
    if (access.error) return access.error;
    const { fileId } = await request.json();

    if (typeof fileId !== 'string' || !uuid(fileId)) {
      return NextResponse.json({ success: false, error: 'fileId가 필요합니다.' }, { status: 400 });
    }

    const supabase = createAdminSupabaseClient();

    // 1. 파일 메타데이터 조회
    const { data: file, error: fileErr } = await supabase
      .from('files')
      .select('id, name, type, storage_path, status, uploaded_by')
      .eq('id', fileId)
      .single();

    if (fileErr || !file) {
      console.error('[process] file not found:', fileId);
      return NextResponse.json({ success: false, error: '파일을 찾을 수 없습니다.' }, { status: 404 });
    }

    if (!access.internal && file.uploaded_by !== access.userId)
      return NextResponse.json({ success: false, error: '접근 권한이 없습니다.' }, { status: 403 });
    // 오디오 파일은 STT 처리가 필요하므로 여기서는 스킵
    if (isAudioFile(file.type ?? '', file.name)) {
      await supabase.from('files').update({ status: 'indexed' }).eq('id', fileId);
      return NextResponse.json({ success: true, message: '오디오 파일은 STT 별도 처리 필요' });
    }

    const reprocess = access.internal && request.headers.get('x-ai-reprocess') === '1';

    // 이미 indexed 상태면 스킵 (멱등성)
    if (file.status === 'indexed' && !reprocess) {
      // 하지만 file_chunks가 없으면 재처리
      const { count } = await supabase
        .from('file_chunks')
        .select('id', { count: 'exact', head: true })
        .eq('file_id', fileId);
      if ((count ?? 0) > 0) {
        return NextResponse.json({ success: true, message: '이미 처리됨' });
      }
    }

    // 2. Storage에서 파일 다운로드
    if (!file.storage_path) {
      // storage_path 없는 파일 (메타데이터만 등록된 경우) → indexed로 표시
      await supabase.from('files').update({ status: 'indexed' }).eq('id', fileId);
      return NextResponse.json({ success: true, message: 'storage_path 없음, 건너뜀' });
    }

    // 위조된 storage_path 차단 — 남의 파일 내용이 이 행의 검색 청크로 색인되지 않게 다운로드 실패로 처리
    if (!isAllowedStoragePath(file.storage_path, 'file')) {
      console.warn('[process] 허용되지 않은 저장 경로 — 파일 id:', fileId);
      await supabase.from('files').update({ status: 'error' }).eq('id', fileId);
      return NextResponse.json({ success: false, error: '파일 다운로드 실패' }, { status: 500 });
    }

    const actorId = reprocess ? request.headers.get('x-ai-actor') : file.uploaded_by;
    if (!actorId || !uuid(actorId)) throw new ApiError('활성 사용자만 요청할 수 있습니다.', 403);
    const actor = await supabase.from('users').select('is_active').eq('id', actorId).maybeSingle();
    if (actor.error || !actor.data?.is_active) {
      await supabase.from('files').update({ status: 'error' }).eq('id', fileId);
      return errorResponse(new ApiError('활성 사용자만 요청할 수 있습니다.', actor.error ? 503 : 403));
    }
    const response = await runAiBudget({ admin: supabase, actorId, bucket: 'ai:ingest', internal: access.internal, providerOnly: reprocess }, async () => {
    const storagePath = file.storage_path;
    const { data: fileData, error: dlErr } = await supabase.storage
      .from('files')
      .download(storagePath!);

    if (dlErr || !fileData) {
      console.error('[process] download error:', dlErr?.message);
      await supabase.from('files').update({ status: 'error' }).eq('id', fileId);
      return NextResponse.json({ success: false, error: '파일 다운로드 실패' }, { status: 500 });
    }

    // 3. 텍스트 추출
    let text: string;
    try {
      const buffer = await fileData.arrayBuffer();
      text = await extractText(buffer, file.type ?? '', file.name);
    } catch (err) {
      assertAiBudgetAvailable(err);
      console.error('[process] extract error:', err);
      await supabase.from('files').update({ status: 'error' }).eq('id', fileId);
      return NextResponse.json({ success: false, error: '텍스트 추출 실패' }, { status: 500 });
    }

    if (!text.trim()) {
      await supabase.from('files').update({ status: 'indexed' }).eq('id', fileId);
      return NextResponse.json({ success: true, message: '추출된 텍스트 없음' });
    }

    // 4. 청킹
    const chunks = chunkText(text);
    console.log(`[process] ${file.name}: ${text.length}자 → ${chunks.length}개 청크`);

    // 5. 임베딩 생성 + 저장
    const { stored, errors } = await generateAndStoreChunks(supabase, fileId, chunks);
    console.log(`[process] ${file.name}: ${stored}개 저장, ${errors}개 실패`);

    // 6. 상태 업데이트
    const newStatus = errors === 0 ? 'indexed' : (stored > 0 ? 'indexed' : 'error');
    await supabase.from('files').update({ status: newStatus }).eq('id', fileId);

    // 7. [만료일 추출 후처리] 비용이 큰 GPT 호출이므로 명시적으로 켠 환경에서만 자동 실행
    if (AUTO_EXPIRY_EXTRACTION_ENABLED) {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
        const secret = process.env.INTERNAL_API_SECRET;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (secret) headers['X-Internal-Secret'] = secret;
        // fire-and-forget: await 없이 호출 (응답 대기 안 함)
        fetch(`${baseUrl}/api/files/${fileId}/extract-expiry`, {
          method: 'POST',
          headers,
        }).catch((e) => console.warn('[process] expiry extract fire-and-forget failed:', e));
      } catch (e) {
        assertAiBudgetAvailable(e);
        console.warn('[process] expiry extract setup failed:', e);
      }
    } else {
      console.log('[process] auto expiry extraction skipped (ENABLE_AUTO_EXPIRY_EXTRACTION != true)');
    }

    return NextResponse.json({
      success: true,
      data: { fileId, chunks: stored, errors, textLength: text.length },
    });
    });
    if (response.status >= 400) {
      const { count } = await supabase.from('file_chunks').select('id', { count: 'exact', head: true }).eq('file_id', fileId);
      await supabase.from('files').update({ status: (count ?? 0) > 0 ? 'indexed' : 'error' }).eq('id', fileId);
      console.warn('[process] failed or budget denied:', fileId, response.status);
    }
    return response;
  } catch (err) {
    console.error('[process] unexpected error:', err);
    return errorResponse(err);
  }
}
