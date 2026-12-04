import { createServer } from 'node:http';
import { existsSync, mkdirSync, createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { callback, identify, openOrders, readConfig, shopStatus } from './payments.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const root = existsSync(path.join(projectRoot, 'index.html')) ? projectRoot : path.join(projectRoot, 'dist');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8'
};
const publicFiles = new Set(['index.html', 'engine.js', 'game.js', 'vk-ads.js', 'shop.js', 'styles.css']);
function json(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(JSON.stringify(body));
}
async function bodyParams(req) {
  if (
    (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !==
    'application/x-www-form-urlencoded'
  ) {
    throw Object.assign(new Error('Expected form data'), { status: 415 });
  }
  const parts = [];
  let length = 0;
  for await (const part of req) {
    length += part.length;
    if (length > 32_768) throw Object.assign(new Error('Form too large'), { status: 413 });
    parts.push(part);
  }
  return new URLSearchParams(Buffer.concat(parts).toString('utf8'));
}
async function serveFile(req, res, pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!(
    publicFiles.has(name) ||
    /^assets\/[a-z0-9-]+\.(?:webp|jpg|woff|txt)$/.test(name) ||
    /^vendor\/vk-bridge-3\.0\.2\/(?:browser\.min\.js(?:\.map)?|LICENSE)$/.test(name)
  )) {
    return json(res, 404, { error: 'Not found' });
  }
  const file = path.join(root, name);
  let info;
  try {
    info = await stat(file);
  } catch {
    return json(res, 404, { error: 'Not found' });
  }
  const longLived = name.startsWith('assets/') || name.startsWith('vendor/');
  res.writeHead(200, {
    'Content-Type': types[path.extname(file)] || 'text/plain',
    'Cache-Control': longLived ? 'public, max-age=86400' : 'no-cache',
    'Content-Length': info.size
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

export function makeServer(config, store) {
  return createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') return json(res, 200, { ok: true });
      if (url.pathname === '/api/shop/state') {
        if (req.method !== 'POST') return json(res, 405, { error: 'Use POST' }, { Allow: 'POST' });
        const p = await bodyParams(req);
        let user;
        try {
          user = identify(p, config);
        } catch {
          /* Malformed or duplicate identification fields. */
        }
        if (!user) return json(res, 401, { error: 'Open the game again from your platform' });
        return json(res, 200, shopStatus(user, config, store));
      }
      if (url.pathname === '/api/payments/vk' || url.pathname === '/api/payments/ok') {
        const vk = url.pathname.endsWith('/vk'),
          method = vk ? 'POST' : 'GET';
        if (req.method !== method)
          return json(res, 405, { error: 'Unsupported callback method' }, { Allow: method });
        const result = callback(
          vk ? 'vk' : 'ok',
          vk ? await bodyParams(req) : url.searchParams,
          config,
          store
        );
        return json(res, 200, result.body, result.headers);
      }
      if (!['GET', 'HEAD'].includes(req.method))
        return json(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
      return await serveFile(req, res, url.pathname);
    } catch (error) {
      const status = error.status || 503;
      if (status === 503) console.error('Request could not be completed:', error.code || error.name);
      if (!res.headersSent)
        json(res, status, { error: status === 503 ? 'Temporarily unavailable' : 'Invalid request' });
      else res.destroy();
    }
  });
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const file = path.resolve(process.env.PAYMENTS_DB || path.join(projectRoot, 'data', 'orders.sqlite'));
  mkdirSync(path.dirname(file), { recursive: true });
  const config = readConfig(process.env),
    store = openOrders(file);
  const server = makeServer(config, store);
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
    console.log('Tipsy Turtles listening on port', server.address().port)
  );
  const shutdown = () =>
    server.close(() => {
      store.close();
      process.exit(0);
    });
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
