/* ==========================================================================
   Importar escaneos de la hoja "Hits" del Google Sheet viejo.

   Los QR impresos (QR000001 a QR000080) apuntan a fachinha.github.io/QRdinamicos,
   que registra cada escaneo en el Google Sheet, no en Cloudflare. Este archivo
   lee esa hoja (CSV descargado o filas copiadas) y arma la lista de escaneos
   para sumar a la base de Cloudflare.

   Funciona en el navegador (window.KiurHitsImport) y en Node (module.exports)
   para las pruebas.
   ========================================================================== */
(function (root) {
  const AR_OFFSET_MS = -3 * 60 * 60 * 1000; // Argentina, UTC-3, sin horario de verano

  function clean(value) {
    return String(value ?? '')
      .replace(/[\u200B-\u200D\uFEFF\u2060]+/g, '')
      .trim();
  }

  // CSV con comillas ("a,b" y "" escapadas). Si la fila tiene tabs, es TSV (copiar y pegar del Sheet).
  function splitRow(line) {
    if (line.includes('\t')) return line.split('\t').map(clean);
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        cells.push(clean(cur));
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(clean(cur));
    return cells;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  // Devuelve el timestamp (ms) o null. Las fechas sin zona se toman como hora de Argentina.
  function parseSheetDate(raw) {
    const text = clean(raw);
    if (!text) return null;

    // ISO con zona: 2026-12-20T20:24:10.000Z
    if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
      const ms = Date.parse(text);
      return Number.isNaN(ms) ? null : ms;
    }

    let y, mo, d, h = 0, mi = 0, s = 0;
    let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      h = Number(m[4] || 0); mi = Number(m[5] || 0); s = Number(m[6] || 0);
    } else {
      m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
      if (!m) return null;
      let a = Number(m[1]);
      let b = Number(m[2]);
      // Formato argentino día/mes. Solo si el segundo número no puede ser mes, es mes/día.
      if (b > 12 && a <= 12) [a, b] = [b, a];
      d = a; mo = b; y = Number(m[3]);
      h = Number(m[4] || 0); mi = Number(m[5] || 0); s = Number(m[6] || 0);
    }

    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
    return Date.UTC(y, mo - 1, d, h, mi, s) - AR_OFFSET_MS;
  }

  function timeParts(ms) {
    const ar = new Date(ms + AR_OFFSET_MS);
    const yyyy = ar.getUTCFullYear();
    const mm = pad(ar.getUTCMonth() + 1);
    const dd = pad(ar.getUTCDate());
    return {
      timestamp: ms,
      date: `${yyyy}-${mm}-${dd}`,
      dateTime: `${dd}/${mm}/${yyyy} ${pad(ar.getUTCHours())}:${pad(ar.getUTCMinutes())}`
    };
  }

  // Cada fila: clave del QR, link y fecha, en cualquier orden. Las filas sin fecha válida
  // (encabezados, vacías) se saltean.
  function parseSheetHits(text) {
    const hits = [];
    let skipped = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cells = splitRow(line);
      let timestamp = null;
      let url = '';
      let key = '';
      for (const cell of cells) {
        if (!cell) continue;
        if (timestamp === null) {
          const ts = parseSheetDate(cell);
          if (ts !== null) { timestamp = ts; continue; }
        }
        if (!url && /^https?:\/\//i.test(cell)) { url = cell; continue; }
        if (!key) key = cell;
      }
      if (timestamp === null || !key) { skipped++; continue; }
      hits.push({ key, url, ...timeParts(timestamp) });
    }
    return { hits, skipped };
  }

  const api = { parseSheetHits, parseSheetDate, splitRow, timeParts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KiurHitsImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
