const CACHE_TTL_SECONDS = 6 * 60 * 60;
const GMP_HISTORY_CACHE_SECONDS = 60 * 60;
const GMP_SOURCE_CACHE_SECONDS = 15 * 60;
const GMP_DETAIL_CACHE_SECONDS = 15 * 60;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

function normalizeIpoName(value) {
  return String(value || '').toLowerCase()
    .replace(/\b(private|limited|ltd|pvt|ipo|company|co)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

function htmlText(value) {
  return String(value || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseGmpTable(html) {
  const quotes = [];
  const rows = String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const rowMatch of rows) {
    const row = rowMatch[1];
    const detailMatch = row.match(/<a\b[^>]*href=["']\/ipo-details\/([a-z0-9_-]+)["']/i);
    const nameMatch = row.match(/<img\b[^>]*\balt=["']([^"']+)["']/i);
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    if (!detailMatch || !nameMatch || cells.length < 3) continue;
    const marketCell = cells[2][1];
    const marketText = htmlText(marketCell);
    const priceMatch = marketText.match(/₹\s*([−-]?\s*[\d,]+(?:\.\d+)?)/);
    if (!priceMatch) continue;
    const price = Number(priceMatch[1].replace(/[−,\s]/g, (part) => part === '−' ? '-' : ''));
    if (!Number.isFinite(price) || (price === 0 && /lucide-minus/i.test(marketCell))) continue;
    quotes.push({name: htmlText(nameMatch[1]), symbol: detailMatch[1], price});
  }
  return quotes;
}

async function getGmpPercentage(symbol, env, cache, origin, ctx) {
  const cacheKey = new Request(new URL(`/__ipo_lens_api_cache/greymarketipo-detail-v2/${encodeURIComponent(symbol)}`, origin));
  const cached = await cache.match(cacheKey);
  if (cached) {
    try { return (await cached.json()).percentage ?? null; } catch { /* refetch a corrupt cache entry */ }
  }
  try {
    const upstream = await fetch(`https://greymarketipo.com/ipo-details/${encodeURIComponent(symbol)}`, {
      headers: {'Accept': 'text/html'},
      signal: AbortSignal.timeout(10000)
    });
    if (!upstream.ok) return null;
    const html = await upstream.text();
    const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? htmlText(titleMatch[1]) : '';
    const descriptionTag = html.match(/<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/i);
    const descriptionMatch = descriptionTag ? descriptionTag[0].match(/\bcontent=["']([^"']*)["']/i) : null;
    const description = descriptionMatch ? htmlText(descriptionMatch[1]) : '';
    const detailText = `${title} ${description}`;
    const quoteMatch = detailText.match(/GMP\s*:?\s*₹\s*[-−]?\s*[\d,]+(?:\.\d+)?\s*\(\s*([-+]?\d+(?:\.\d+)?)\s*%\s*\)/i);
    const percentage = quoteMatch ? Number(quoteMatch[1]) : null;
    const result = {percentage: Number.isFinite(percentage) ? percentage : null};
    if (result.percentage == null) return null;
    const cachedResponse = new Response(JSON.stringify(result), {
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${GMP_DETAIL_CACHE_SECONDS}`}
    });
    ctx.waitUntil(cache.put(cacheKey, cachedResponse.clone()));
    return result.percentage;
  } catch {
    return null;
  }
}

async function getGreyMarketIpoQuotes(env, cache, origin, ctx) {
  const cacheKey = new Request(new URL('/__ipo_lens_api_cache/greymarketipo-quotes-v2', origin));
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try {
    // Fetch only the public tracker page; its robots.txt disallows the site's /api/ paths.
    const upstream = await fetch('https://greymarketipo.com/ipo-gmp-today', {
      headers: {'Accept': 'text/html'},
      signal: AbortSignal.timeout(12000)
    });
    if (!upstream.ok) return json({error: `GMP source returned HTTP ${upstream.status}.`}, 502);
    const html = await upstream.text();
    const rows = parseGmpTable(html);
    const percentages = await Promise.all(rows.map(row => getGmpPercentage(row.symbol, env, cache, origin, ctx)));
    const checkedAt = new Date().toISOString();
    const data = rows.map((row, index) => ({
      ...row,
      percentage: percentages[index],
      source: 'GreyMarketIPO',
      source_url: `https://greymarketipo.com/ipo-details/${encodeURIComponent(row.symbol)}`
    }));
    const payload = {success: true, count: data.length, checked_at: checkedAt, source: 'GreyMarketIPO', source_url: 'https://greymarketipo.com/ipo-gmp-today', data};
    const response = new Response(JSON.stringify(payload), {
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${GMP_SOURCE_CACHE_SECONDS}`}
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (error) {
    return json({error: 'Could not retrieve the GreyMarketIPO public tracker.', detail: error.message}, 502);
  }
}

async function getIpoAlertsList(status, env, cache, origin, ctx) {
  const cacheKey = new Request(new URL(`/__ipo_lens_api_cache/ipoalerts-list/${status}`, origin));
  const cached = await cache.match(cacheKey);
  if (cached) {
    try { return await cached.json(); } catch { return []; }
  }
  try {
    const upstream = await fetch(`https://api.ipoalerts.in/ipos?status=${encodeURIComponent(status)}&limit=100&page=1`, {
      headers: { 'x-api-key': env.IPO_ALERTS_API_KEY, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
    const payload = await upstream.json();
    if (!upstream.ok || !Array.isArray(payload.ipos)) return [];
    const items = payload.ipos.filter(ipo => ipo && typeof ipo === 'object');
    const response = new Response(JSON.stringify(items), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}` }
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return items;
  } catch {
    return [];
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/gmp-quotes') {
      return getGreyMarketIpoQuotes(env, caches.default, url.origin, ctx);
    }
    if (url.pathname.startsWith('/api/gmp-history/')) {
      const identifier = decodeURIComponent(url.pathname.slice('/api/gmp-history/'.length));
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(identifier)) return json({ error: 'Invalid IPO identifier.' }, 400);
      if (!env.IPO_ALERTS_API_KEY) return json({ error: 'GMP history is not configured yet.' }, 503);
      const cache = caches.default;
      const cacheKey = new Request(new URL(`/__ipo_lens_api_cache/gmp/${encodeURIComponent(identifier)}`, url.origin));
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      try {
        const requestedName = url.searchParams.get('name') || '';
        const requestedStatus = ['open', 'upcoming'].includes((url.searchParams.get('status') || '').toLowerCase())
          ? url.searchParams.get('status').toLowerCase() : 'upcoming';
        let resolvedIdentifier = identifier;
        if (requestedName) {
          const targetName = normalizeIpoName(requestedName);
          let listed = await getIpoAlertsList(requestedStatus, env, cache, url.origin, ctx);
          let matched = listed.find(ipo => normalizeIpoName(ipo.name) === targetName);
          if (!matched) {
            const alternateStatus = requestedStatus === 'open' ? 'upcoming' : 'open';
            listed = await getIpoAlertsList(alternateStatus, env, cache, url.origin, ctx);
            matched = listed.find(ipo => normalizeIpoName(ipo.name) === targetName);
          }
          if (matched) resolvedIdentifier = matched.id || matched.symbol || matched.slug || identifier;
        }
        const startDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const upstream = await fetch(`https://api.ipoalerts.in/ipos/${encodeURIComponent(resolvedIdentifier)}/gmp?interval=daily&field=mean&from=${startDate}`, {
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
      const data = { success: true, count: Array.isArray(payload.data) ? payload.data.length : 0, checked_at: new Date().toISOString(), data: Array.isArray(payload.data) ? payload.data : [] };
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
