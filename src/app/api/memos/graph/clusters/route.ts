import { assertAiBudgetAvailable, budgetedFetch, runAiBudget } from '@/lib/http/ai-budget-context';
import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getAuthUserId } from '@/lib/auth-helper';
import OpenAI from 'openai';
import { chatParams } from '@/lib/ai/models';

interface ClusterInput {
  memoIds: string[];
}

interface MemoRow {
  id: string;
  title: string;
  created_by: string;
}

function normalizeMemoIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))];
}

function sanitizeClusterName(name: string | null): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return trimmed.length > 18 ? `${trimmed.slice(0, 18)}…` : trimmed;
}

function getOpenAI(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return new OpenAI({ maxRetries: 0, fetch: budgetedFetch, apiKey });
}

async function nameCluster(openai: OpenAI, titles: string[]): Promise<string | null> {
  try {
    const resp = await openai.chat.completions.create({
      ...chatParams('mechanical', { maxOutput: 30, temperature: 0.3 }),
      messages: [
        {
          role: 'system',
          content: '메모 제목들을 보고 공통 주제를 10자 이내 한국어 명사구로 답하세요. 오직 명사구만 출력, 설명 금지.',
        },
        { role: 'user', content: titles.join(', ') },
      ],
    });
    return resp.choices[0]?.message?.content?.trim() ?? null;
  } catch {
    assertAiBudgetAvailable();
    return null;
  }
}

export async function POST(request: NextRequest) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:memos', internal: false }, async () => {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });
    }
    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) {
      return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });
    }

    const body = await request.json() as { clusters?: ClusterInput[] };
    const clusters = body.clusters;

    if (!Array.isArray(clusters) || clusters.length === 0) {
      return NextResponse.json({ success: false, error: '클러스터 배열 필요' }, { status: 400 });
    }
    if (clusters.length > 20) {
      return NextResponse.json({ success: false, error: '클러스터 수 초과 (최대 20개)' }, { status: 400 });
    }

    const normalizedClusters = clusters.map((cluster) => ({
      memoIds: normalizeMemoIds(cluster.memoIds),
    }));

    if (normalizedClusters.some((cluster) => cluster.memoIds.length < 2)) {
      return NextResponse.json({ success: false, error: '각 클러스터는 최소 2개의 메모가 필요합니다' }, { status: 400 });
    }

    const allIds = normalizedClusters.flatMap((c) => c.memoIds);
    const admin = createAdminSupabaseClient();
    const { data: memosRaw, error } = await admin
      .from('memos')
      .select('id, title, created_by')
      .in('id', allIds);

    if (error || !memosRaw) {
      return NextResponse.json({ success: false, error: '메모 조회 실패' }, { status: 500 });
    }

    const memoMap = new Map<string, MemoRow>();
    for (const m of memosRaw as unknown as MemoRow[]) {
      if (m.created_by === authUserId) memoMap.set(m.id, m);
    }

    const openai = getOpenAI();
    const results = await Promise.all(
      normalizedClusters.map(async (cluster, index) => {
        const ownedIds = cluster.memoIds.filter((id) => memoMap.has(id));
        if (ownedIds.length < 2) return { index, name: null, memoIds: cluster.memoIds };
        const titles = ownedIds.map((id) => memoMap.get(id)!.title);
        const name = openai ? sanitizeClusterName(await nameCluster(openai, titles)) : null;
        return { index, name, memoIds: cluster.memoIds };
      }),
    );

    return NextResponse.json({ success: true, data: results });
  } catch (err) {
    assertAiBudgetAvailable(err);
    console.error('[memos/graph/clusters/POST]', err);
    return NextResponse.json({ success: false, error: '서버 오류' }, { status: 500 });
  }
  });
}
