import './env.js';
import http from 'node:http';
import { Readable } from 'node:stream';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './core.js';
import { createStore } from './storage/index.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

// Storage backend chosen by STORAGE=json|sqlite|d1 (see storage/). DATA_DIR is relative to the launch directory.
const store = await createStore(process.env, path.join(ROOT, 'data'));

const sendJson = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

// Node request -> Web Request -> core API -> Node response.
async function api(req, res, url) {
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(url, {
    method: req.method,
    headers: req.headers,
    body: hasBody ? Readable.toWeb(req) : undefined,
    duplex: 'half',
  });
  const response = await handleApi(request, store, process.env);
  res.writeHead(response.status, { 'content-type': response.headers.get('content-type') });
  res.end(Buffer.from(await response.arrayBuffer()));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const full = path.join(PUBLIC, rel);
      if (!full.startsWith(PUBLIC + path.sep)) return sendJson(res, 403, { error: 'forbidden' });
      const body = await fs.readFile(full);
      res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
      res.end(body);
    } catch (e) {
      if (e.code === 'ENOENT') return sendJson(res, 404, { error: 'not found' });
      console.error(e);
      sendJson(res, 500, { error: e.message });
    }
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Job tracker running at http://localhost:${PORT} (storage: ${store.name})`));
