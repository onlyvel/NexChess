#!/usr/bin/env node
/**
 * Serves the web app locally with the MIME type the engine needs.
 *
 *   node serve.mjs [--port 8080] [--dir dist]
 *
 * A WebAssembly streaming instantiation needs `application/wasm`, which `python3 -m
 * http.server` does not send; the engine falls back to a slower path without it. This
 * server also sends the service worker header, so the offline cache can be tested here
 * exactly as it behaves on a static host.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};

const PORT = Number(arg('--port', process.env.PORT ?? 8080));
const ROOT = resolve(WEB, arg('--dir', '.'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  let path = normalize(decodeURIComponent(url.pathname));
  if (path.endsWith('/')) path += 'index.html';
  const file = join(ROOT, path);
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) {
    response.writeHead(404, { 'Content-Type': 'text/plain' }).end('404');
    return;
  }
  response.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'Service-Worker-Allowed': '/',
  });
  response.end(readFileSync(file));
}).listen(PORT, () => {
  console.log(`NexChess web on http://localhost:${PORT}/  (serving ${ROOT})`);
  console.log('Open it in Chrome on Android to install it from the browser menu.');
});
