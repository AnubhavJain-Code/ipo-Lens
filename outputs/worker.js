const CACHE_TTL_SECONDS = 6 * 60 * 60;
const GMP_HISTORY_CACHE_SECONDS = 60 * 60;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/gmp-history/')) {
      const identifier = decodeURIComponent(url.pathname.slice('/api/gmp-history/'.length));
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(identifier)) return json({ error: 'Invalid IPO identifier.' }, 400);
      if (!env.IPO_ALERTS_API_KEY) return json({ error: 'GMP history is not configured yet.' }, 503);
      const cache = caches.default;
      const cacheKey = new Request(new URL(`/__ipo_lens_api_cache/gmp/${encodeURIComponent(identifier)}`, url.origin));
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      try {
        const startDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const upstream = await fetch(`https://api.ipoalerts.in/ipos/${encodeURIComponent(identifier)}/gmp?interval=daily&field=mean&from=${startDate}`, {
          headers: { 'x-api-key': env.IPO_ALERTS_API_KEY, 'Accept': 'application/json' },
          signal: AbortSignal.timeout(12000)
        });
        const payload = await upstream.json();
        if (!upstream.ok || !Array.isArray(payload.series)) {
          return json({ error: payload.detail || payload.message || `GMP history provider returned HTTP ${upstream.status}.` }, upstream.status === 404 ? 404 : 502);
        }
        const data = {
          success: true,
          count: payload.series.length,
          data: payload.series.filter(point => point && point.timestamp && point.price != null)
            .map(point => ({ timestamp: point.timestamp, price: Number(point.price) }))
            .filter(point => Number.isFinite(Date.parse(point.timestamp)) && Number.isFinite(point.price)),
          source: 'IPOAlerts',
          interval: payload.interval || 'daily'
        };
        const response = new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${GMP_HISTORY_CACHE_SECONDS}` }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (error) {
        return json({ error: 'Could not retrieve GMP history.', detail: error.message }, 502);
      }
    }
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
