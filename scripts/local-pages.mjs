// Mini "Cloudflare Pages" para la compu: corre el middleware y los endpoints de
// /functions igual que en Cloudflare, y sirve /public. Lo usan server.js y las pruebas.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const FUNCTIONS_DIR = path.join(ROOT, 'functions');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const API_ROUTES = ['data', 'qrs', 'hits', 'settings', 'users', 'me', 'sync', 'reviews'];
const moduleCache = new Map();

async function loadModule(file) {
  if (!moduleCache.has(file)) moduleCache.set(file, await import(file));
  return moduleCache.get(file);
}

async function serveStatic(pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return new Response('Forbidden', { status: 403 });
  try {
    const body = await readFile(file);
    return new Response(body, { status: 200, headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' } });
  } catch {
    if (!path.extname(rel)) {
      return Response.redirect(new URL(pathname + '/', 'http://local').toString().replace('http://local', ''), 308);
    }
    return new Response('Not found', { status: 404 });
  }
}

export async function handle(request, env) {
  const middleware = await loadModule(path.join(FUNCTIONS_DIR, '_middleware.js'));
  const pending = [];
  const context = {
    request,
    env,
    data: {},
    params: {},
    waitUntil: p => pending.push(Promise.resolve(p).catch(() => {})),
    next: async () => {
      const { pathname } = new URL(request.url);
      const match = /^\/api\/([a-z]+)$/.exec(pathname);
      if (match && API_ROUTES.includes(match[1])) {
        const mod = await loadModule(path.join(FUNCTIONS_DIR, 'api', match[1] + '.js'));
        const method = request.method.charAt(0) + request.method.slice(1).toLowerCase();
        const fn = mod['onRequest' + method] || mod.onRequest;
        if (!fn) return new Response('Method Not Allowed', { status: 405 });
        return fn(context);
      }
      return serveStatic(pathname);
    }
  };
  const response = await middleware.onRequest(context);
  await Promise.all(pending);
  return response;
}
