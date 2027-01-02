// Tiny local server: serves public/ and runs the API against an in-memory store.
// Usage: ADMIN_CODE=secret node test/dev-server.mjs   (default port 8888)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handle } from '../netlify/functions/lib/game.mjs';
import { memoryStore } from './memory-store.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const store = memoryStore();
const port = Number(process.env.PORT || 8888);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    // Like api.mjs: a POST without a JSON body is refused.
    if (req.method === 'POST' && !raw) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'בקשה לא תקינה.' }));
    }
    const { status, data, pdf } = await handle({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: raw ? JSON.parse(raw) : null,
      adminCode: req.headers['x-admin-code'],
      adminSecret: process.env.ADMIN_CODE || 'test',
    }, store);
    if (pdf) {
      res.writeHead(status, { 'content-type': 'application/pdf', 'cache-control': 'no-store' });
      return res.end(pdf);
    }
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(data));
  }
  try {
    // URL has already resolved any "..", so this can't leave public/
    const file = url.pathname === '/' || url.pathname.startsWith('/g/') ? '/index.html' : url.pathname;
    const content = await readFile(path.join(root, file));
    res.writeHead(200, { 'content-type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
    res.end(content);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
