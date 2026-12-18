// Servidor local para probar en la compu, sin instalar nada (Node 22.5 o más nuevo).
// Corre las mismas Pages Functions que Cloudflare, con una base SQLite en
// data/local.sqlite (no se sube a GitHub).
//
//   node server.js                              -> entrás como admin (admin@local)
//   DEV_AUTH_EMAIL=sofi@gmail.com node server.js -> entrás como ese revendedor
//                                                  (primero agregalo desde el admin)
//
// En Cloudflare el login lo hace Cloudflare Access; DEV_AUTH_EMAIL no se usa allá.
const http = require('http');
const path = require('path');

const PORT = process.env.PORT || 8788;
const DB_FILE = process.env.LOCAL_DB || path.join(__dirname, 'data', 'local.sqlite');

async function main() {
  const { LocalD1 } = await import('./scripts/local-d1.mjs');
  const { handle } = await import('./scripts/local-pages.mjs');

  const env = {
    DB: new LocalD1(DB_FILE),
    ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'admin@local',
    DEV_AUTH_EMAIL: process.env.DEV_AUTH_EMAIL || 'admin@local'
  };

  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
      const request = new Request(`http://localhost:${PORT}${req.url}`, {
        method: req.method,
        headers: req.headers,
        body,
        redirect: 'manual'
      });
      const response = await handle(request, env);
      const headers = {};
      response.headers.forEach((v, k) => { headers[k] = v; });
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      console.error(err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Error: ' + err.message);
    }
  });

  server.listen(PORT, () => {
    console.log(`KiurCode QRs corriendo en http://localhost:${PORT}/panel/ como ${env.DEV_AUTH_EMAIL}`);
  });
}

main();
