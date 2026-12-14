import { assertAiBudgetAvailable, runAiBudget } from '@/lib/http/ai-budget-context';
import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getAuthUserId } from '@/lib/auth-helper';
import { extractText } from '@/lib/ai/extract-text';
import { chunkText } from '@/lib/ai/chunk-text';
import { prepareChunkRows } from '@/lib/ai/embeddings';

export const maxDuration = 300; // 추론 모델 호출(src/lib/ai/models.ts) — 12-14 모델 교체

export async function POST(req: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(req);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:ingest', internal: false }, async () => {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return NextResponse.json({ error: 'DB 미설정' }, { status: 503 });
  const userId = await getAuthUserId(supabase);
  if (!userId) return NextResponse.json({ error: '인증 필요' }, { status: 401 });

  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  const filePath = formData.get('filePath') as string | null;
  const fileHash = formData.get('fileHash') as string | null;
  const lastModified = formData.get('lastModified') as string | null;

  if (!(file instanceof File) || typeof filePath !== 'string' || !filePath || typeof fileHash !== 'string' || !fileHash) {
    return NextResponse.json({ error: '필수 파라미터 누락' }, { status: 400 });
  }

  if (lastModified !== null && (typeof lastModified !== 'string' || !/^\d+$/.test(lastModified) || !Number.isSafeInteger(Number(lastModified))))
    return NextResponse.json({ error: '수정 시각이 올바르지 않습니다.' }, { status: 400 });
  const buffer = await file.arrayBuffer();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = file.type || `application/${ext}`;

  let text = '';
  try {
    text = await extractText(buffer, mimeType, file.name);
  } catch {
    assertAiBudgetAvailable();
    return NextResponse.json({ error: `텍스트 추출 실패: ${file.name}` }, { status: 422 });
  }

  if (!text.trim()) {
    return NextResponse.json({ error: '추출된 텍스트 없음' }, { status: 422 });
  }

  // 파일명을 텍스트 앞에 포함해 파일명 기반 벡터 검색도 가능하게
  const textWithMeta = `파일명: ${file.name}\n\n${text}`;
  const chunks = chunkText(textWithMeta);
  if (chunks.length === 0) {
    return NextResponse.json({ error: '청킹 결과 없음' }, { status: 422 });
  }

  // Generate first, then replace metadata and chunks in one transaction.
  const rows = await prepareChunkRows(chunks);
  const { data: indexId, error } = await supabase.rpc('replace_local_file_chunks', {
    p_metadata: {
      file_name: file.name, file_path: filePath, file_type: ext.toUpperCase(),
      file_hash: fileHash, file_size: file.size,
      last_modified: lastModified ? Number(lastModified) : null,
    },
    p_chunks: rows,
  });
  if (error) throw error;
  return NextResponse.json({ id: indexId, stored: rows.length, total: chunks.length });
  });
}
