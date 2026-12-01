// =============================================================================
// CLIO - Next.js 미들웨어
// Supabase Auth 세션 갱신 + 미인증 사용자 /login 리다이렉트
// =============================================================================

import { type NextRequest, NextResponse } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { buildLoginUrl } from '@/lib/auth/safe-redirect';

// 인증 없이 접근 가능한 경로
const PUBLIC_PATHS = ['/login', '/auth/callback', '/share', '/meet'];

async function handleProxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 정적 파일, API 라우트, 공개 경로는 건너뛰기
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.includes('.') ||
    PUBLIC_PATHS.some((p) => pathname.startsWith(p))
  ) {
    return NextResponse.next();
  }

  // Supabase 세션 갱신 시도
  const result = await updateSession(request);

  // Supabase 미설정 시 로그인 페이지로 리다이렉트
  if (!result) {
    return NextResponse.redirect(buildLoginUrl(request.nextUrl, pathname, request.nextUrl.search));
  }

  const { user, response } = result;

  // 미인증 사용자 → /login 리다이렉트
  if (!user) {
    const redirect = NextResponse.redirect(buildLoginUrl(request.nextUrl, pathname, request.nextUrl.search));
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie));
    return redirect;
  }

  return response;
}

export async function proxy(request: NextRequest) {
  return handleProxy(request);
}

export const config = {
  matcher: [
    // _next/static, _next/image, favicon 등 제외
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
