import { NextRequest, NextResponse } from 'next/server';
import type { ApiResponse, LoginResponse } from '@/lib/supabase/types';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { SESSION_USER_COLUMNS, toSessionUser } from '@/lib/users/user-columns';

const INACTIVE_ACCOUNT_MESSAGE = '비활성화된 계정입니다. 관리자에게 문의해주세요.';
const UNREGISTERED_ACCOUNT_MESSAGE = '등록되지 않은 계정입니다. 관리자에게 문의해주세요.';

export async function POST(request: NextRequest) {
  try {
    const { email, password } = await request.json();

    if (!email || !password) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: '이메일과 비밀번호를 입력해주세요.' },
        { status: 400 },
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: '데이터베이스가 설정되지 않았습니다.' },
        { status: 503 },
      );
    }

    const cookieStore = await cookies();

    // 쿠키 설정을 추적하여 응답에 포함
    const cookiesToSet: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];

    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookies) {
          cookies.forEach(({ name, value, options }) => {
            cookiesToSet.push({ name, value, options: options as Record<string, unknown> });
            try { cookieStore.set(name, value, options); } catch (e) { console.warn('[cleanup]', e); }
          });
        },
      },
    });

    const { data: authData, error: authError } =
      await supabase.auth.signInWithPassword({ email, password });

    if (authError?.code === 'user_banned') {
      return NextResponse.json<ApiResponse>({ success: false, error: INACTIVE_ACCOUNT_MESSAGE }, { status: 403 });
    }

    if (authError || !authData.user) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: authError?.message ?? '로그인에 실패했습니다.' },
        { status: 401 },
      );
    }

    // users 테이블에서 프로필 조회
    const { data: profile } = await supabase
      .from('users')
      .select(SESSION_USER_COLUMNS)
      .eq('id', authData.user.id)
      .single();

    // 직원 명부(users)에 없는 계정(관리자가 만들지 않은 계정)과 비활성 계정은 방금 만든 세션을 지우고 거부.
    // user_metadata 는 본인이 바꿀 수 있는 값이라 역할·부서의 근거로 쓰지 않는다.
    if (!profile || profile.is_active === false) {
      await supabase.auth.signOut();
      const denied = NextResponse.json<ApiResponse>(
        { success: false, error: profile ? INACTIVE_ACCOUNT_MESSAGE : UNREGISTERED_ACCOUNT_MESSAGE },
        { status: 403 },
      );
      for (const cookie of cookiesToSet) denied.cookies.set(cookie.name, cookie.value, cookie.options);
      return denied;
    }

    // 로그인 응답도 내 정보(/api/auth/me)와 같은 필드만 — 예전엔 users 행 전체(잠금 해시·주민번호 포함)를 그대로 보냈다
    const user = toSessionUser(profile);

    // 응답 생성 후 쿠키 설정
    const response = NextResponse.json<ApiResponse<LoginResponse>>({
      success: true,
      data: {
        token: authData.session?.access_token ?? '',
        user,
      },
    });

    // Supabase가 설정하려는 쿠키를 응답에 명시적으로 포함
    for (const cookie of cookiesToSet) {
      response.cookies.set(cookie.name, cookie.value, cookie.options);
    }

    return response;
  } catch {
    return NextResponse.json<ApiResponse>(
      { success: false, error: '로그인 처리 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
