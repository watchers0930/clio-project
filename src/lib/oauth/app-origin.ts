const DEFAULT_ORIGIN = 'https://clioai.vercel.app';
export function canonicalAppOrigin(): string {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_URL ?? '');
    return url.protocol === 'https:' ? url.origin : DEFAULT_ORIGIN;
  } catch { return DEFAULT_ORIGIN; }
}
export function supabaseIssuer(): string | null {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) return null;
    return url.origin + '/auth/v1';
  } catch { return null; }
}
