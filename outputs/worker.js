const CACHE_TTL_SECONDS = 6 * 60 * 60;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/ipos') return env.ASSETS.fetch(request);
    if (!env.IPO_GURU_API_KEY) return json({ error: 'Live GMP API is not configured yet.' }, 503);

    const cache = caches.default;
    const cacheKey = new Request(new URL('/__ipo_lens_api_cache/ipos', url.origin));
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    try {
      const upstream = await fetch('https://www.ipoguru.in/api/v2/ipos', {
        headers: { 'X-API-KEY': env.IPO_GURU_API_KEY, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
      const payload = await upstream.json();
      if (!upstream.ok || payload.success === false) {
        return json({ error: payload.message || `IPO data provider returned HTTP ${upstream.status}.` }, 502);
      }
      const data = { success: true, count: Array.isArray(payload.data) ? payload.data.length : 0, data: Array.isArray(payload.data) ? payload.data : [] };
      const response = new Response(JSON.stringify(data), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}` }
      });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      return json({ error: 'Could not retrieve IPO data.', detail: error.message }, 502);
    }
  }
};
