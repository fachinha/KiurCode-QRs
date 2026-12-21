// Worker programado: cada 15 minutos lee el Google Sheet de los QR viejos y
// suma a la base D1 los escaneos que falten. No toca el Sheet.
import { syncFromSheet } from '../functions/_shared/sheet-sync.js';

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(syncFromSheet(env).then(r => console.log('sync', JSON.stringify(r))));
  },
  async fetch() {
    return new Response('kiurcode-qrs-sync: sin página. Corre solo cada 15 minutos.', { status: 404 });
  }
};
