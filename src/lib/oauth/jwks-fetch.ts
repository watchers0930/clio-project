/** Bound unknown-kid refreshes across all tokens, including concurrent requests.
 * Cache the key set rather than attacker-controlled kids to keep memory bounded.
 * Rotation is visible within 60 seconds; outages are retried after 5 seconds.
 */
export function createJwksFetch(issuer: string, network: typeof fetch = fetch, now = Date.now): typeof fetch {
  let cached: { response: Response; until: number } | undefined;
  let pending: Promise<Response> | undefined;
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Never allow the SDK's getUser fallback to forward an unverified JWT.
    if (url !== issuer + '/.well-known/jwks.json') return Response.json({ message: 'Invalid JWT', code: 'invalid_jwt' }, { status: 401 });
    if (cached && now() < cached.until) return cached.response.clone();
    pending ??= (async () => {
      let response: Response;
      try {
        const upstream = await network(input, init);
        const body: unknown = upstream.ok ? await upstream.json() : null;
        if (!body || typeof body !== 'object' || !('keys' in body) || !Array.isArray(body.keys)) throw new Error();
        response = Response.json({ keys: body.keys });
      } catch {
        response = Response.json({ message: 'JWKS unavailable' }, { status: 503 });
      }
      cached = { response, until: now() + (response.ok ? 60_000 : 5_000) };
      return response;
    })();
    try { return (await pending).clone(); }
    finally { pending = undefined; }
  };
}
