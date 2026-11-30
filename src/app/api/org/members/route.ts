import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getAuthUserId } from '@/lib/auth-helper';

/**
 * 부서·직원 목록 조회 (휴가원 등 연동 폼용)
 * GET /api/org/members
 * 반환: { departments: [{id,name}], members: [{id,name,department_id,hire_date,phone}] } — 활성 직원만, hire_date·phone 은 관리자에게만(그 외 null)
 */
export async function GET() {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: 'DB 미설정' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    const admin = createAdminSupabaseClient();
    // 다른 직원의 전화·입사일은 관리자(휴가원 대리 작성)에게만. 일반 직원은 이름·부서만 받는다(휴가원은 본인 정보가 자동 입력됨).
    const { data: actor, error: actorError } = await supabase.from('users').select('role, is_active').eq('id', authUserId).maybeSingle();
    if (actorError) return NextResponse.json({ success: false, error: '직원 목록 조회 실패' }, { status: 503 });
    const isActiveAdmin = !!actor?.is_active && actor.role === 'admin';

    const { data: departments, error: deptError } = await admin
      .from('departments')
      .select('id, name')
      .order('name', { ascending: true });
    if (deptError) return NextResponse.json({ success: false, error: '직원 목록 조회 실패' }, { status: 503 });

    const { data: rows, error: membersError } = await admin
      .from('users')
      .select(isActiveAdmin ? 'id, name, department_id, hire_date, phone' : 'id, name, department_id')
      .eq('is_active', true)
      .order('name', { ascending: true });
    if (membersError) return NextResponse.json({ success: false, error: '직원 목록 조회 실패' }, { status: 503 });
    const members = ((rows ?? []) as unknown as Array<Record<string, unknown>>).map((m) => ({
      id: m.id, name: m.name, department_id: m.department_id,
      hire_date: isActiveAdmin ? (m.hire_date ?? null) : null,
      phone: isActiveAdmin ? (m.phone ?? null) : null,
    }));

    return NextResponse.json(
      { success: true, departments: departments ?? [], members },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch (err) {
    console.error('[org/members/GET]', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ success: false, error: '직원 목록 조회 실패' }, { status: 500 });
  }
}
