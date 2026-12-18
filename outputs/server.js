const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.env.PORT || 3000);
const apiKey = process.env.IPO_GURU_API_KEY;
const indexPath = path.join(__dirname, 'public', 'index.html');
let cache = { at: 0, data: null };
const CACHE_MS = 6 * 60 * 60 * 1000;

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
