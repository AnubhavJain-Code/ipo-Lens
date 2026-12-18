const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.env.PORT || 3000);
const apiKey = process.env.IPO_GURU_API_KEY;
const historyApiKey = process.env.IPO_ALERTS_API_KEY;
const indexPath = path.join(__dirname, 'public', 'index.html');
let cache = { at: 0, data: null };
const historyCache = new Map();
const ipoAlertsListCache = new Map();
const CACHE_MS = 6 * 60 * 60 * 1000;
const HISTORY_CACHE_MS = 60 * 60 * 1000;

function normalizeIpoName(value) {
  return String(value || '').toLowerCase()
    .replace(/\b(private|limited|ltd|pvt|ipo|company|co)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

function send(res, status, body, contentType = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/') {
    try {
      send(res, 200, fs.readFileSync(indexPath), 'text/html; charset=utf-8');
    } catch {
      send(res, 500, 'Unable to load the website.', 'text/plain; charset=utf-8');
    }
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/gmp-history/')) {
    const identifier = decodeURIComponent(url.pathname.slice('/api/gmp-history/'.length));
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(identifier)) {
      send(res, 400, JSON.stringify({ error: 'Invalid IPO identifier.' }));
      return;
    }
    if (!historyApiKey) {
      send(res, 503, JSON.stringify({ error: 'GMP history is not configured. Add IPO_ALERTS_API_KEY on the server.' }));
      return;
    }
    const cached = historyCache.get(identifier);
    if (cached && Date.now() - cached.at < HISTORY_CACHE_MS) {
      send(res, 200, JSON.stringify(cached.data));
      return;
    }
    try {
      const requestedName = url.searchParams.get('name') || '';
      const requestedStatus = ['open', 'upcoming'].includes((url.searchParams.get('status') || '').toLowerCase())
        ? url.searchParams.get('status').toLowerCase() : 'upcoming';
      let resolvedIdentifier = identifier;
      if (requestedName) {
        let listed = ipoAlertsListCache.get(requestedStatus);
        if (!listed || Date.now() - listed.at >= CACHE_MS) {
          try {
            const listResponse = await fetch(`https://api.ipoalerts.in/ipos?status=${encodeURIComponent(requestedStatus)}&limit=100&page=1`, {
              headers: { 'x-api-key': historyApiKey, 'Accept': 'application/json' },
              signal: AbortSignal.timeout(12000)
            });
            const listPayload = await listResponse.json();
            listed = { at: Date.now(), data: listResponse.ok && Array.isArray(listPayload.ipos) ? listPayload.ipos : [] };
            if (listResponse.ok) ipoAlertsListCache.set(requestedStatus, listed);
          } catch {
            listed = { at: Date.now(), data: [] };
          }
        }
        const targetName = normalizeIpoName(requestedName);
        let matched = listed.data.find(ipo => normalizeIpoName(ipo.name) === targetName);
        if (!matched) {
          const alternateStatus = requestedStatus === 'open' ? 'upcoming' : 'open';
          let alternate = ipoAlertsListCache.get(alternateStatus);
          if (!alternate || Date.now() - alternate.at >= CACHE_MS) {
            try {
              const listResponse = await fetch(`https://api.ipoalerts.in/ipos?status=${encodeURIComponent(alternateStatus)}&limit=100&page=1`, {
                headers: { 'x-api-key': historyApiKey, 'Accept': 'application/json' },
                signal: AbortSignal.timeout(12000)
              });
              const listPayload = await listResponse.json();
              alternate = { at: Date.now(), data: listResponse.ok && Array.isArray(listPayload.ipos) ? listPayload.ipos : [] };
              if (listResponse.ok) ipoAlertsListCache.set(alternateStatus, alternate);
            } catch {
              alternate = { at: Date.now(), data: [] };
            }
          }
          matched = alternate.data.find(ipo => normalizeIpoName(ipo.name) === targetName);
        }
        if (matched) resolvedIdentifier = matched.id || matched.symbol || matched.slug || identifier;
      }
      const startDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const response = await fetch(`https://api.ipoalerts.in/ipos/${encodeURIComponent(resolvedIdentifier)}/gmp?interval=daily&field=mean&from=${startDate}`, {
        headers: { 'x-api-key': historyApiKey, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.series)) {
        send(res, response.status === 404 ? 404 : 502, JSON.stringify({ error: payload.detail || payload.message || `GMP history provider returned HTTP ${response.status}.` }));
        return;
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
      historyCache.set(identifier, { at: Date.now(), data });
      send(res, 200, JSON.stringify(data));
    } catch (error) {
      send(res, 502, JSON.stringify({ error: 'Could not retrieve GMP history.', detail: error.message }));
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/ipos') {
    if (!apiKey) {
      send(res, 503, JSON.stringify({ error: 'API key is not configured. Add IPO_GURU_API_KEY on the server.' }));
      return;
    }
    if (cache.data && Date.now() - cache.at < CACHE_MS) {
      send(res, 200, JSON.stringify({ ...cache.data, cached: true, cached_at: new Date(cache.at).toISOString() }));
      return;
    }
    try {
      const response = await fetch('https://www.ipoguru.in/api/v2/ipos', {
        headers: { 'X-API-KEY': apiKey, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
      const raw = await response.text();
      if (!response.ok) {
        send(res, response.status, JSON.stringify({ error: `IPO data provider returned HTTP ${response.status}.`, detail: raw.slice(0, 300) }));
        return;
      }
      const payload = JSON.parse(raw);
      if (payload.success === false) {
        send(res, 502, JSON.stringify({ error: payload.message || 'IPO data provider rejected the request.' }));
        return;
      }
      const items = Array.isArray(payload.data) ? payload.data : [];
      cache = { at: Date.now(), data: { success: true, count: items.length, data: items } };
      send(res, 200, JSON.stringify({ ...cache.data, cached: false, cached_at: new Date(cache.at).toISOString() }));
    } catch (error) {
      send(res, 502, JSON.stringify({ error: 'Could not retrieve IPO data.', detail: error.message }));
    }
    return;
  }

  send(res, 404, JSON.stringify({ error: 'Not found' }));
});

server.listen(port, '0.0.0.0', () => {
  console.log(`IPO Lens is running on http://localhost:${port}`);
  if (!apiKey) console.log('Set IPO_GURU_API_KEY to enable live IPO data.');
});
