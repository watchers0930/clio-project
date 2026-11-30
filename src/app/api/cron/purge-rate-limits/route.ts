import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

// 한 번에 최대 1000행 지우는 함수를 여러 번 부른다 — 하루 쌓이는 양은 작지만 밀려도 따라잡게 상한을 둔다
const MAX_ROUNDS = 20;

// GET /api/cron/purge-rate-limits — Vercel Cron 전용. 하루 1회.
// 요청 한도 기록(api_rate_limits: AI 버킷·공유 링크 비밀번호 시도)의 지난 창(재설정 7일 경과) 행을 지운다.
// 072 가 purge_rate_limits() 를 만들었지만 부르는 곳이 없어 행이 계속 쌓였다.
// Vercel Cron은 CRON_SECRET env가 있으면 Authorization: Bearer <CRON_SECRET>를 자동 첨부한다.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // purge_rate_limits(072)는 생성 타입에 없다 — consume_rate_limit 을 부르는 rate-limit.ts 와 같이 타입 없는 클라이언트로 호출
  const admin: SupabaseClient = createAdminSupabaseClient();
  let purged = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { data, error } = await admin.rpc('purge_rate_limits');
    if (error) {
      console.error('[cron/purge-rate-limits]', error.message);
      return NextResponse.json({ success: false, purged, error: '정리 실패' }, { status: 500 });
    }
    const affected = typeof data === 'number' ? data : 0;
    purged += affected;
    if (affected < 1000) break;
  }

  return NextResponse.json({ success: true, purged });
}
