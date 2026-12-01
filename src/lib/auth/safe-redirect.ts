const FALLBACK = '/dashboard';

export function buildLoginUrl(base: URL, pathname: string, search: string): URL {
  const url = new URL('/login', base);
  url.searchParams.set('redirect', pathname + search);
  return url;
}

export function resolvePostLoginPath(raw: string | null, legacyRest?: URLSearchParams): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return FALLBACK;
  try {
    const url = new URL(raw, 'https://internal.invalid');
    if (url.origin !== 'https://internal.invalid') return FALLBACK;
    const decoded = decodeURIComponent(url.pathname);
    // 정규화 결과가 '//'(·'/\\')로 시작하면 브라우저가 외부 호스트로 해석한다 — /x/..//evil.test 오픈 리다이렉트 차단(codex MED)
    if (url.pathname.startsWith('//') || decoded.startsWith('//') || /^\/[\\/]/.test(decoded)) return FALLBACK;
    if (/^\/(account-credentials|memos)(\/|$)/.test(decoded) || decoded.includes('\\') || /[\u0000-\u001f\u007f]/.test(decoded)) return FALLBACK;
    if (!raw.includes('?') && legacyRest?.size) {
      const rest = new URLSearchParams(legacyRest);
      rest.delete('redirect');
      url.search = rest.toString();
    }
    return url.pathname + url.search + url.hash;
  } catch { return FALLBACK; }
}
