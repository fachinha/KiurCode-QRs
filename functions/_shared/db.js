import { INITIAL_DATA } from './seed-data.js';
import { isLegacyKey, buildCardKey, ADMIN_VENDOR_CODE, MAX_CARD_NUMBER } from './legacy.js';
import { COMBO_PRICES, comboPrice } from './prices.js';

// Fallback state when running in Cloudflare without D1 bound yet
let memoryState = null;

function getMemoryState() {
  if (!memoryState) {
    memoryState = JSON.parse(JSON.stringify(INITIAL_DATA));
  }
  return memoryState;
}

export function sanitizeUrl(rawUrl) {
  if (!rawUrl) return '';
  // Remove invisible unicode characters (like \u2060 word joiner, zero-width spaces) and newlines
  return String(rawUrl)
    .replace(/[\u200B-\u200D\uFEFF\u2060\r\n]+/g, '')
    .trim();
}

export function sanitizeText(rawText) {
  if (!rawText) return '';
  return String(rawText)
    .replace(/[\u200B-\u200D\uFEFF\u2060\r\n]+/g, ' ')
    .trim();
}

export function getArgentinaTimeParts(nowMs = Date.now()) {
  // Format in America/Argentina/Buenos_Aires (UTC-3)
  const arOffsetMs = -3 * 60 * 60 * 1000;
  const arDate = new Date(nowMs + arOffsetMs);
  const yyyy = arDate.getUTCFullYear();
  const mm = String(arDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(arDate.getUTCDate()).padStart(2, '0');
  const HH = String(arDate.getUTCHours()).padStart(2, '0');
  const MM = String(arDate.getUTCMinutes()).padStart(2, '0');
  const SS = String(arDate.getUTCSeconds()).padStart(2, '0');

  return {
    timestamp: nowMs,
    date: `${yyyy}-${mm}-${dd}`,
    dateTime: `${dd}/${mm}/${yyyy} ${HH}:${MM}`,
    rawDate: `${yyyy}-${mm}-${dd} ${HH}:${MM}:${SS}`
  };
}

let d1Initialized = false;

// Columnas nuevas de qrs para el sistema de revendedores. Se agregan solas si
// faltan (no se borra ni se cambia nada de lo que ya existe).
const QR_EXTRA_COLUMNS = [
  ['reseller_email', "TEXT DEFAULT ''"],
  ['sold_at', "TEXT DEFAULT ''"],
  ['client_contact', "TEXT DEFAULT ''"],
  ['payment_method', "TEXT DEFAULT ''"],
  ['commission_paid_at', "TEXT DEFAULT ''"],
  ['legacy', 'INTEGER DEFAULT 0'],
  ['printed_at', "TEXT DEFAULT ''"],
  // Cómo se vendió: tarjetas del combo (1 = sola) y precio del combo entero en ese momento.
  ['combo_size', 'INTEGER DEFAULT 1'],
  ['combo_price', 'INTEGER DEFAULT 0']
];

export async function ensureD1Initialized(db) {
  if (!db || d1Initialized) return;

  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS qrs (key TEXT PRIMARY KEY, url TEXT DEFAULT '', place TEXT DEFAULT '', active INTEGER DEFAULT 1, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS hits (id INTEGER PRIMARY KEY AUTOINCREMENT, qr_key TEXT NOT NULL, url TEXT DEFAULT '', timestamp INTEGER NOT NULL, date TEXT NOT NULL, date_time TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT DEFAULT '', active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_hits_qr_key ON hits(qr_key)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_hits_timestamp ON hits(timestamp)`)
  ]);

  const colsRes = await db.prepare(`PRAGMA table_info(qrs)`).all();
  const existingCols = new Set((colsRes.results || []).map(c => c.name));
  for (const [name, def] of QR_EXTRA_COLUMNS) {
    if (!existingCols.has(name)) {
      await db.prepare(`ALTER TABLE qrs ADD COLUMN ${name} ${def}`).run();
    }
  }
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_qrs_reseller ON qrs(reseller_email)`).run();

  const userCols = await db.prepare(`PRAGMA table_info(users)`).all();
  if (!(userCols.results || []).some(c => c.name === 'vendor_code')) {
    await db.prepare(`ALTER TABLE users ADD COLUMN vendor_code TEXT DEFAULT ''`).run();
  }
  await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_vendor ON users(vendor_code) WHERE vendor_code <> ''`).run();
  const noCode = await db.prepare(`SELECT email FROM users WHERE vendor_code = '' ORDER BY created_at ASC, email ASC`).all();
  for (const u of (noCode.results || [])) await assignVendorCode(db, u.email);

  const countRow = await db.prepare(`SELECT COUNT(*) as total FROM qrs`).first();
  if (!countRow || Number(countRow.total) === 0) {
    await seedD1Database(db);
  }

  // Una sola vez: las 80 tarjetas viejas (QR000001 a QR000080) se marcan como
  // "legado". Las tarjetas vendidas leen el sistema viejo (Sheet), así que acá
  // son una copia: ningún revendedor las puede tocar.
  const legacyDone = await db.prepare(`SELECT value FROM settings WHERE key = 'migration_legacy_done'`).first();
  if (!legacyDone) {
    await db.batch([
      db.prepare(`UPDATE qrs SET legacy = 1 WHERE key >= 'QR000001' AND key <= 'QR000080'`),
      db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migration_legacy_done', '1')`)
    ]);
  }

  d1Initialized = true;
}

// Número de vendedor: el siguiente al más alto. Los vendedores no se borran (se
// pausan), así que un número nunca se repite.
async function assignVendorCode(db, email) {
  await db.prepare(`UPDATE users SET vendor_code = (SELECT printf('%03d', COALESCE(MAX(CAST(vendor_code AS INTEGER)), 0) + 1) FROM users)
                    WHERE email = ? AND vendor_code = ''
                      AND (SELECT COALESCE(MAX(CAST(vendor_code AS INTEGER)), 0) FROM users) < 999`)
    .bind(email).run();
}

export async function seedD1Database(db) {
  const statements = [];
  statements.push(
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('basePage', ?)`).bind(INITIAL_DATA.settings.basePage)
  );

  for (const qr of INITIAL_DATA.qrs) {
    statements.push(
      db.prepare(`INSERT OR REPLACE INTO qrs (key, url, place, active) VALUES (?, ?, ?, ?)`)
        .bind(qr.key, sanitizeUrl(qr.url), sanitizeText(qr.place), qr.active ?? 1)
    );
  }

  // Insert in chunks of 50 to respect D1 batch limits
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }

  const hitCount = await db.prepare(`SELECT COUNT(*) as total FROM hits`).first();
  if (!hitCount || Number(hitCount.total) === 0) {
    const hitStatements = INITIAL_DATA.hits.map(h =>
      db.prepare(`INSERT INTO hits (qr_key, url, timestamp, date, date_time) VALUES (?, ?, ?, ?, ?)`)
        .bind(h.key, sanitizeUrl(h.url), h.timestamp, h.date, h.dateTime)
    );
    for (let i = 0; i < hitStatements.length; i += 50) {
      await db.batch(hitStatements.slice(i, i + 50));
    }
  }
}

const QR_COLUMNS = `key, url, place, active, reseller_email, sold_at, client_contact, payment_method, commission_paid_at, legacy, printed_at, combo_size, combo_price`;

// identity: { email, role } de auth.js. Sin identity (uso interno) devuelve todo.
export async function getAllData(env, identity = null) {
  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    const isReseller = identity && identity.role === 'reseller';

    const qrsStmt = isReseller
      ? db.prepare(`SELECT ${QR_COLUMNS} FROM qrs WHERE reseller_email = ? ORDER BY key ASC`).bind(identity.email)
      : db.prepare(`SELECT ${QR_COLUMNS} FROM qrs ORDER BY key ASC`);
    const hitsStmt = isReseller
      ? db.prepare(`SELECT h.id, h.qr_key as key, h.url, h.timestamp, h.date, h.date_time as dateTime FROM hits h JOIN qrs q ON q.key = h.qr_key WHERE q.reseller_email = ? ORDER BY h.timestamp ASC, h.id ASC`).bind(identity.email)
      : db.prepare(`SELECT id, qr_key as key, url, timestamp, date, date_time as dateTime FROM hits ORDER BY timestamp ASC, id ASC`);

    const [settingsRes, qrsRes, hitsRes] = await db.batch([
      db.prepare(`SELECT key, value FROM settings`),
      qrsStmt,
      hitsStmt
    ]);

    const allSettings = {
      basePage: INITIAL_DATA.settings.basePage
    };
    for (const row of (settingsRes.results || [])) {
      allSettings[row.key] = row.value;
    }
    const settings = isReseller
      ? { basePage: allSettings.basePage }
      : allSettings;

    const result = {
      storageMode: 'cloudflare-d1',
      settings,
      prices: COMBO_PRICES,
      qrs: qrsRes.results || [],
      hits: hitsRes.results || []
    };
    if (identity) result.me = { email: identity.email, role: identity.role, name: identity.name || '', vendor_code: identity.vendor_code || '' };
    if (identity && identity.role === 'admin') result.users = await listUsers(env);
    return result;
  }

  const state = getMemoryState();
  const result = {
    storageMode: 'memory',
    settings: state.settings,
    prices: COMBO_PRICES,
    qrs: identity && identity.role === 'reseller' ? [] : state.qrs,
    hits: identity && identity.role === 'reseller' ? [] : state.hits
  };
  if (identity) result.me = { email: identity.email, role: identity.role, name: identity.name || '', vendor_code: identity.vendor_code || '' };
  if (identity && identity.role === 'admin') result.users = [];
  return result;
}

// ---------------------------------------------------------------------------
// Revendedores
// ---------------------------------------------------------------------------

function requireD1(env) {
  if (!env?.DB) throw new Error('Esta función necesita la base de datos D1 conectada.');
  return env.DB;
}

function nowIso() {
  return new Date().toISOString();
}

export async function getQR(env, key) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  return db.prepare(`SELECT ${QR_COLUMNS} FROM qrs WHERE key = ?`).bind(sanitizeText(key)).first();
}

export async function listUsers(env) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const res = await db.prepare(`
    SELECT u.email, u.name, u.active, u.vendor_code, u.created_at,
      (SELECT COUNT(*) FROM qrs q WHERE q.reseller_email = u.email) AS assigned,
      (SELECT COUNT(*) FROM qrs q WHERE q.reseller_email = u.email AND q.sold_at <> '') AS sold,
      (SELECT COUNT(*) FROM qrs q WHERE q.reseller_email = u.email AND q.sold_at <> '' AND q.commission_paid_at = '') AS unpaid
    FROM users u ORDER BY u.created_at ASC, u.email ASC`).all();
  return res.results || [];
}

export async function upsertUser(env, { email, name = '', active = 1 }) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Mail inválido.');
  await db.prepare(`INSERT INTO users (email, name, active) VALUES (?, ?, ?)
                    ON CONFLICT(email) DO UPDATE SET name = excluded.name, active = excluded.active`)
    .bind(cleanEmail, sanitizeText(name), active ? 1 : 0)
    .run();
  await assignVendorCode(db, cleanEmail);
  return db.prepare(`SELECT email, name, active, vendor_code FROM users WHERE email = ?`).bind(cleanEmail).first();
}

// Le da tarjetas de stock a un revendedor (o las devuelve a Lucas con email '').
// Solo tarjetas nuevas (no legado) y que todavía no estén vendidas.
export async function assignQRs(env, keys, resellerEmail) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const cleanEmail = String(resellerEmail || '').trim().toLowerCase();
  if (cleanEmail) {
    const user = await db.prepare(`SELECT email FROM users WHERE email = ?`).bind(cleanEmail).first();
    if (!user) throw new Error('Ese revendedor no existe. Agregalo primero.');
  }
  const assigned = [];
  const skipped = [];
  for (const rawKey of (Array.isArray(keys) ? keys : [])) {
    const key = sanitizeText(rawKey);
    const qr = await db.prepare(`SELECT key, legacy, sold_at FROM qrs WHERE key = ?`).bind(key).first();
    if (!qr) { skipped.push({ key, reason: 'no existe' }); continue; }
    if (Number(qr.legacy) === 1 || isLegacyKey(key)) { skipped.push({ key, reason: 'es una tarjeta vieja' }); continue; }
    if (qr.sold_at) { skipped.push({ key, reason: 'ya está vendida' }); continue; }
    await db.prepare(`UPDATE qrs SET reseller_email = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`).bind(cleanEmail, key).run();
    assigned.push(key);
  }
  return { assigned, skipped };
}

// Marca ventas como rendidas: el vendedor ya le pasó a Lucas su parte.
// (La columna se llama commission_paid_at por la versión anterior del sistema.)
export async function setCommissionPaid(env, keys, paid = true) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const stamp = paid ? nowIso() : '';
  const updated = [];
  for (const rawKey of (Array.isArray(keys) ? keys : [])) {
    const key = sanitizeText(rawKey);
    const res = await db.prepare(`UPDATE qrs SET commission_paid_at = ? WHERE key = ? AND sold_at <> '' AND reseller_email <> ''`).bind(stamp, key).run();
    if (res?.meta?.changes) updated.push(key);
  }
  return { updated };
}

// El revendedor activa o corrige una tarjeta suya.
export async function resellerUpdateQR(env, identity, body) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const key = sanitizeText(body.key);
  const qr = await db.prepare(`SELECT ${QR_COLUMNS} FROM qrs WHERE key = ?`).bind(key).first();
  if (!qr || qr.reseller_email !== identity.email) {
    const err = new Error('Esta tarjeta no está asignada a vos.');
    err.status = 403;
    throw err;
  }
  if (Number(qr.legacy) === 1 || isLegacyKey(key)) {
    const err = new Error('Las tarjetas viejas solo las cambia Lucas.');
    err.status = 403;
    throw err;
  }

  const url = body.url !== undefined ? sanitizeUrl(body.url) : qr.url;
  if (url && !/^https?:\/\//i.test(url)) throw new Error('El link tiene que empezar con https://');
  const place = body.place !== undefined ? sanitizeText(body.place) : qr.place;
  const contact = body.client_contact !== undefined ? sanitizeText(body.client_contact) : qr.client_contact;
  const payment = body.payment_method !== undefined ? sanitizeText(body.payment_method) : qr.payment_method;
  if (url && !place) throw new Error('Poné el nombre del comercio.');

  // La venta queda registrada la primera vez que la tarjeta recibe un link.
  const soldAt = qr.sold_at || (url ? nowIso() : '');

  // El precio se fija al vender. Corregir el link no lo cambia; corregir el combo sí,
  // salvo que el vendedor ya le haya pagado a Lucas.
  const size = body.combo_size !== undefined ? Number(body.combo_size) : Number(qr.combo_size || 1);
  let price = Number(qr.combo_price || 0);
  if (size !== Number(qr.combo_size || 1) || !price) {
    if (qr.commission_paid_at) throw new Error('Esa venta ya está saldada: no se puede cambiar el combo.');
    price = comboPrice(size);
  }

  await db.prepare(`UPDATE qrs SET url = ?, place = ?, client_contact = ?, payment_method = ?, sold_at = ?, combo_size = ?, combo_price = ?, active = 1, updated_at = CURRENT_TIMESTAMP WHERE key = ?`)
    .bind(url, place, contact, payment, soldAt, size, price, key)
    .run();
  return db.prepare(`SELECT ${QR_COLUMNS} FROM qrs WHERE key = ?`).bind(key).first();
}

export function _resetInitForTests() {
  d1Initialized = false;
}

export async function resolveAndRecordHit(env, rawKey, waitUntil) {
  const key = sanitizeText(rawKey);
  if (!key) return { found: false, url: '' };

  const timeParts = getArgentinaTimeParts();
  const db = env?.DB;

  if (db) {
    await ensureD1Initialized(db);
    const qr = await db.prepare(`SELECT key, url, place, active FROM qrs WHERE key = ?`).bind(key).first();
    if (!qr) {
      return { found: false, url: '' };
    }

    const targetUrl = sanitizeUrl(qr.url);
    const recordPromise = db
      .prepare(`INSERT INTO hits (qr_key, url, timestamp, date, date_time) VALUES (?, ?, ?, ?, ?)`)
      .bind(key, targetUrl, timeParts.timestamp, timeParts.date, timeParts.dateTime)
      .run();

    if (typeof waitUntil === 'function') {
      waitUntil(recordPromise);
    } else {
      await recordPromise;
    }

    return {
      found: true,
      key: qr.key,
      url: targetUrl,
      place: qr.place || '',
      active: qr.active === undefined || qr.active === null ? 1 : Number(qr.active)
    };
  }

  // Fallback memory mode
  const state = getMemoryState();
  const qr = state.qrs.find(item => item.key === key);
  if (!qr) {
    return { found: false, url: '' };
  }

  const targetUrl = sanitizeUrl(qr.url);
  const nextId = state.hits.length > 0 ? Math.max(...state.hits.map(h => h.id || 0)) + 1 : 1;
  state.hits.push({
    id: nextId,
    key,
    url: targetUrl,
    timestamp: timeParts.timestamp,
    date: timeParts.date,
    dateTime: timeParts.dateTime
  });

  return {
    found: true,
    key: qr.key,
    url: targetUrl,
    place: qr.place || ''
  };
}

export async function upsertQR(env, { key, url, place, active = 1 }) {
  const cleanKey = sanitizeText(key);
  const cleanUrl = sanitizeUrl(url);
  const cleanPlace = sanitizeText(place);

  if (!cleanKey) throw new Error('La clave (Key) del QR es obligatoria.');

  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    await db
      .prepare(`INSERT INTO qrs (key, url, place, active, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET url = excluded.url, place = excluded.place, active = excluded.active, updated_at = CURRENT_TIMESTAMP`)
      .bind(cleanKey, cleanUrl, cleanPlace, active ? 1 : 0)
      .run();
    return { key: cleanKey, url: cleanUrl, place: cleanPlace, active: active ? 1 : 0 };
  }

  const state = getMemoryState();
  const existing = state.qrs.find(q => q.key === cleanKey);
  if (existing) {
    existing.url = cleanUrl;
    existing.place = cleanPlace;
    existing.active = active ? 1 : 0;
  } else {
    state.qrs.push({ key: cleanKey, url: cleanUrl, place: cleanPlace, active: active ? 1 : 0 });
    state.qrs.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  }
  return { key: cleanKey, url: cleanUrl, place: cleanPlace, active: active ? 1 : 0 };
}

// Cuántas tarjetas sin vender puede tener a la vez un revendedor que se fabrica las suyas.
export const MAX_UNSOLD_PER_RESELLER = 50;

const CARD_KEY_GLOB = 'QR[0-9][0-9][0-9][0-9]';

// Reserva los próximos números de un vendedor. El contador queda guardado aparte
// para que un código ya impreso no se vuelva a usar aunque se borre la tarjeta.
async function reserveCardNumbers(db, vendorCode, count) {
  const settingKey = `card_seq_${vendorCode}`;
  const maxRow = await db.prepare(`SELECT COALESCE(MAX(CAST(substr(key, 3, 4) AS INTEGER)), 0) AS n FROM qrs WHERE key GLOB ?`)
    .bind(CARD_KEY_GLOB + vendorCode).first();
  const existingMax = Number(maxRow?.n || 0);
  const row = await db.prepare(`INSERT INTO settings (key, value) SELECT ?1, CAST(?2 + ?3 AS TEXT) WHERE ?2 + ?3 <= ?4
      ON CONFLICT(key) DO UPDATE SET value = CAST(MAX(CAST(value AS INTEGER), ?2) + ?3 AS TEXT)
      WHERE MAX(CAST(value AS INTEGER), ?2) + ?3 <= ?4
      RETURNING value`)
    .bind(settingKey, existingMax, count, MAX_CARD_NUMBER).first();
  if (!row) throw new Error('Este vendedor llegó al máximo de 9999 tarjetas.');
  const last = Number(row.value);
  return Array.from({ length: count }, (_, i) => last - count + 1 + i);
}

// Fabrica tarjetas nuevas. Sin resellerEmail son de Lucas (vendedor 000).
export async function makeCards(env, { count = 10, resellerEmail = '', max = 200 } = {}) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const num = Number(count);
  if (!Number.isInteger(num) || num < 1 || num > max) throw new Error(`Podés fabricar entre 1 y ${max} tarjetas por vez.`);

  const email = String(resellerEmail || '').trim().toLowerCase();
  let vendorCode = ADMIN_VENDOR_CODE;
  if (email) {
    const user = await db.prepare(`SELECT vendor_code, active FROM users WHERE email = ?`).bind(email).first();
    if (!user || Number(user.active) !== 1) throw new Error('Ese revendedor no existe o está pausado.');
    if (!user.vendor_code) throw new Error('Ese revendedor no tiene número: se llegó al máximo de 999.');
    vendorCode = user.vendor_code;
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM qrs WHERE reseller_email = ? AND sold_at = ''`).bind(email).first();
    const left = MAX_UNSOLD_PER_RESELLER - Number(row?.n || 0);
    if (num > left) {
      throw new Error(left > 0
        ? `Se pueden tener hasta ${MAX_UNSOLD_PER_RESELLER} tarjetas sin vender. Quedan ${left} para fabricar.`
        : `Ya hay ${MAX_UNSOLD_PER_RESELLER} tarjetas sin vender. Vendé alguna para fabricar más.`);
    }
  }

  const keys = (await reserveCardNumbers(db, vendorCode, num)).map(n => buildCardKey(n, vendorCode));
  const stmts = keys.map(key => db.prepare(`INSERT INTO qrs (key, url, place, active, reseller_email) VALUES (?, '', '', 1, ?)`).bind(key, email));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return keys.map(key => ({ key, url: '', place: '', active: 1, reseller_email: email }));
}

// Anota que se bajó el PDF de estas tarjetas. El revendedor solo puede con las suyas.
export async function markPrinted(env, identity, keys) {
  const db = requireD1(env);
  await ensureD1Initialized(db);
  const list = (Array.isArray(keys) ? keys : []).map(sanitizeText).filter(k => !isLegacyKey(k)).slice(0, 200);
  const stamp = nowIso();
  const stmts = list.map(key => identity.role === 'admin'
    ? db.prepare(`UPDATE qrs SET printed_at = ? WHERE key = ?`).bind(stamp, key)
    : db.prepare(`UPDATE qrs SET printed_at = ? WHERE key = ? AND reseller_email = ?`).bind(stamp, key, identity.email));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return { printed: list.length };
}

export async function deleteQR(env, key) {
  const cleanKey = sanitizeText(key);
  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    await db.prepare(`DELETE FROM qrs WHERE key = ?`).bind(cleanKey).run();
    return { deleted: cleanKey };
  }
  const state = getMemoryState();
  state.qrs = state.qrs.filter(q => q.key !== cleanKey);
  return { deleted: cleanKey };
}

export async function deleteHit(env, id) {
  const numId = Number(id);
  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    await db.prepare(`DELETE FROM hits WHERE id = ?`).bind(numId).run();
    return { deletedId: numId };
  }
  const state = getMemoryState();
  state.hits = state.hits.filter(h => Number(h.id) !== numId);
  return { deletedId: numId };
}

export async function updateSettings(env, newSettings) {
  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    const stmts = [];
    for (const [k, v] of Object.entries(newSettings)) {
      stmts.push(
        db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`).bind(k, String(v ?? '').trim())
      );
    }
    if (stmts.length > 0) await db.batch(stmts);
    return newSettings;
  }

  const state = getMemoryState();
  Object.assign(state.settings, newSettings);
  return state.settings;
}

export async function bulkImportQRs(env, qrsList) {
  if (!Array.isArray(qrsList)) throw new Error('Lista de QRs inválida');
  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    const stmts = qrsList
      .filter(q => q && q.key)
      .map(q =>
        db.prepare(`INSERT INTO qrs (key, url, place, active, updated_at) VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
                    ON CONFLICT(key) DO UPDATE SET url = excluded.url, place = excluded.place, updated_at = CURRENT_TIMESTAMP`)
          .bind(sanitizeText(q.key), sanitizeUrl(q.url), sanitizeText(q.place))
      );
    for (let i = 0; i < stmts.length; i += 50) {
      await db.batch(stmts.slice(i, i + 50));
    }
    return { imported: stmts.length };
  }

  const state = getMemoryState();
  let count = 0;
  for (const q of qrsList) {
    if (!q || !q.key) continue;
    await upsertQR(env, q);
    count++;
  }
  return { imported: count };
}

// --------------------------------------------------------------------------
// Importar escaneos del Google Sheet viejo (hoja Hits)
// --------------------------------------------------------------------------
// Los QR impresos con la base de GitHub (QR000001 a QR000080) registran cada
// escaneo en el Google Sheet. Para que Analytics muestre lo mismo, se suman acá.
// Se compara por QR y minuto: si en un minuto el Sheet tiene 3 escaneos de un QR
// y la base ya tiene 1, se agregan 2. Así importar el historial completo dos
// veces no duplica nada, aunque el CSV no traiga los segundos.
const MINUTE_MS = 60 * 1000;

function hitBucket(key, timestamp) {
  return `${key}|${Math.floor(Number(timestamp) / MINUTE_MS)}`;
}

export function planHitsImport(existingHits, incomingHits) {
  const have = new Map();
  for (const h of existingHits || []) {
    const b = hitBucket(h.key, h.timestamp);
    have.set(b, (have.get(b) || 0) + 1);
  }

  const toInsert = [];
  let alreadyThere = 0;
  for (const h of incomingHits || []) {
    const key = sanitizeText(h && h.key);
    const timestamp = Number(h && h.timestamp);
    if (!key || !Number.isFinite(timestamp) || timestamp <= 0) continue;
    const b = hitBucket(key, timestamp);
    const left = have.get(b) || 0;
    if (left > 0) {
      have.set(b, left - 1);
      alreadyThere++;
      continue;
    }
    const parts = getArgentinaTimeParts(timestamp);
    toInsert.push({
      key,
      url: sanitizeUrl(h.url),
      timestamp,
      date: parts.date,
      dateTime: parts.dateTime
    });
  }
  return { toInsert, alreadyThere };
}

export async function importHits(env, incomingHits) {
  if (!Array.isArray(incomingHits)) throw new Error('Lista de escaneos inválida');
  if (incomingHits.length > 20000) throw new Error('Demasiadas filas en una sola importación');

  const db = env?.DB;
  if (db) {
    await ensureD1Initialized(db);
    const existing = await db.prepare(`SELECT qr_key as key, timestamp FROM hits`).all();
    const { toInsert, alreadyThere } = planHitsImport(existing.results || [], incomingHits);
    const stmts = toInsert.map(h =>
      db.prepare(`INSERT INTO hits (qr_key, url, timestamp, date, date_time) VALUES (?, ?, ?, ?, ?)`)
        .bind(h.key, h.url, h.timestamp, h.date, h.dateTime)
    );
    for (let i = 0; i < stmts.length; i += 50) {
      await db.batch(stmts.slice(i, i + 50));
    }
    return { added: toInsert.length, alreadyThere };
  }

  const state = getMemoryState();
  const { toInsert, alreadyThere } = planHitsImport(state.hits, incomingHits);
  let nextId = state.hits.reduce((max, h) => Math.max(max, Number(h.id) || 0), 0) + 1;
  for (const h of toInsert) state.hits.push({ id: nextId++, ...h });
  state.hits.sort((a, b) => a.timestamp - b.timestamp);
  return { added: toInsert.length, alreadyThere };
}
