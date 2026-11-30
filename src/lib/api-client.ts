import type { ApiResponse, User, LoginResponse } from './supabase/types';
import { csrfFetch } from '@/hooks/csrf-client';
import csrfExemptRoutes from '@/lib/http/csrf-exempt-routes.json';

const SESSIONLESS_PATHS = new Set(csrfExemptRoutes.filter((r) => 'sessionless' in r && r.sessionless).map((r) => r.route));

// =============================================================================
// CLIO API Client
// =============================================================================

class ApiClient {
  private baseUrl: string;
  private token: string | null = null;

  constructor(baseUrl = '') {
    this.baseUrl = baseUrl;
  }

  setToken(token: string | null) {
    this.token = token;
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    try {
      // 변이 요청은 CSRF 토큰을 붙이는 csrfFetch 로 보낸다. 로그인·가입처럼 세션이 없는 경로는 토큰을 받을 수 없어 제외
      // (예외 목록은 서버 게이트와 같은 src/lib/http/csrf-exempt-routes.json). csrfFetch 는 403 에 1회 재시도하므로
      // 비활성 계정 로그인(403)이 두 번 시도되지 않게 하는 이유도 있다.
      const send = SESSIONLESS_PATHS.has(path.split('?')[0]) ? fetch : csrfFetch;
      const res = await send(`${this.baseUrl}${path}`, {
        ...options,
        headers,
      });

      const data = await res.json();
      return {
        ...(data as ApiResponse<T>),
        status: res.status,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'API 요청 중 오류가 발생했습니다.',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  async login(email: string, password: string) {
    return this.request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }

  async getMe() {
    return this.request<User>('/api/auth/me');
  }

}

export const apiClient = new ApiClient();
export default ApiClient;
