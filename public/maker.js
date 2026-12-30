/* ==========================================================================
   KIURCODE QRs — Vista "Fabricar": crear tarjetas, bajar el PDF para imprimir
   y grabar la etiqueta NFC. La usan el admin y los revendedores.
   ========================================================================== */

const MAKER = { selected: new Set(), format: null, busy: false };
const CARD_DPI = 300;
const pxPerMm = CARD_DPI / 25.4;

function makerCards() {
  if (!STATE.me) return [];
  const target = makerTarget();
  return STATE.qrs.filter(q => !isLegacyKey(q.key) && !q.url && !q.sold_at &&
    (STATE.me.role === 'reseller' || (q.reseller_email || '') === target));
}

function makerTarget() {
  return STATE.me && STATE.me.role === 'admin' ? document.getElementById('makeFor').value : '';
}

function urlOfCard(key) {
  return KiurCards.cardUrl(key, STATE.settings.basePage);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar el diseño de la tarjeta.'));
    img.src = src;
  });
}

// Dibuja una tarjeta a 300 dpi. La vista previa y el PDF usan este mismo dibujo.
async function drawCard(format, key) {
  const mm = n => Math.round(n * pxPerMm);
  const canvas = document.createElement('canvas');
  canvas.width = mm(format.w);
  canvas.height = mm(format.h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (format.background) ctx.drawImage(await loadImage(format.background), 0, 0, canvas.width, canvas.height);

  await Promise.all(['700 40px "Plus Jakarta Sans"', '600 40px "Plus Jakarta Sans"', '700 40px "JetBrains Mono"'].map(f => document.fonts.load(f).catch(() => {})));
  ctx.fillStyle = '#09090B';
  for (const t of format.texts || []) {
    ctx.font = `${t.bold ? 700 : 600} ${mm(t.size)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = t.center ? 'center' : 'left';
    ctx.fillText(t.text, mm(t.x), mm(t.y));
  }

  const size = mm(format.qr.size);
  const pad = mm(2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(mm(format.qr.x) - pad, mm(format.qr.y) - pad, size + 2 * pad, size + 2 * pad);
  const qrCanvas = document.createElement('canvas');
  new QRious({ element: qrCanvas, value: urlOfCard(key), size, level: 'M', background: '#FFFFFF', foreground: '#000000' });
  ctx.drawImage(qrCanvas, mm(format.qr.x), mm(format.qr.y));

  ctx.fillStyle = '#09090B';
  ctx.font = `700 ${mm(format.code.size)}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(key, mm(format.code.x), mm(format.code.y));
  return canvas;
}

async function buildCardsPdf(format, keys) {
  if (!window.jspdf) throw new Error('No se pudo cargar el generador de PDF. Revisá la conexión y recargá la página.');
  const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const slots = KiurCards.sheetLayout(format);
  for (let i = 0; i < keys.length; i++) {
    const slot = slots[i % slots.length];
    if (i > 0 && i % slots.length === 0) pdf.addPage();
    const canvas = await drawCard(format, keys[i]);
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', slot.x, slot.y, format.w, format.h, undefined, 'FAST');
    pdf.setDrawColor(190);
    pdf.setLineWidth(0.1);
    pdf.rect(slot.x, slot.y, format.w, format.h); // línea de corte
  }
  return pdf;
}

async function renderMakerPreview() {
  const box = document.getElementById('makerPreview');
  const format = MAKER.format;
  const key = [...MAKER.selected][0] || 'QR0001' + (STATE.me?.vendor_code || '000');
  try {
    const canvas = await drawCard(format, key);
    if (MAKER.format !== format) return;
    box.replaceChildren(canvas);
  } catch (err) {
    setFormMsg('printMsg', err.message, 'error');
  }
  document.getElementById('makerNfcHint').textContent = format.nfc || '';
  document.getElementById('makerDraftNote').hidden = !format.draft;
}

function updateMakerSelection() {
  const n = MAKER.selected.size;
  const perSheet = KiurCards.sheetLayout(MAKER.format).length;
  document.getElementById('makerSelInfo').textContent = n
    ? `${n} ${n === 1 ? 'elegida' : 'elegidas'} · ${Math.ceil(n / perSheet)} ${Math.ceil(n / perSheet) === 1 ? 'hoja' : 'hojas'} A4`
    : 'Elegí al menos una tarjeta.';
  document.getElementById('btnMakerPdf').disabled = n === 0 || MAKER.busy;
}

function renderMakerView() {
  if (!STATE.me) return;
  const isAdmin = STATE.me.role === 'admin';
  const forSelect = document.getElementById('makeFor');
  if (isAdmin) {
    const prev = forSelect.value;
    const users = STATE.users.filter(u => Number(u.active) === 1);
    forSelect.innerHTML = '<option value="">Para mí · 000</option>' + users
      .map(u => `<option value="${escapeHtml(u.email)}">${escapeHtml(u.name || u.email)} · ${escapeHtml(u.vendor_code)}</option>`).join('');
    if (users.some(u => u.email === prev)) forSelect.value = prev;
  }
  document.getElementById('makerVendorCode').textContent = STATE.me.vendor_code || '—';

  const cards = makerCards();
  const keys = new Set(cards.map(c => c.key));
  MAKER.selected = new Set([...MAKER.selected].filter(k => keys.has(k)));

  document.getElementById('makerList').innerHTML = cards.length === 0
    ? '<p class="role-muted">No hay tarjetas sin vender. Fabricá las primeras arriba.</p>'
    : cards.map(c => `
      <div class="maker-row">
        <label>
          <input type="checkbox" data-card="${escapeHtml(c.key)}" ${MAKER.selected.has(c.key) ? 'checked' : ''}>
          <span class="key-badge">${escapeHtml(c.key)}</span>
          ${c.printed_at ? '<span class="pill paid">PDF bajado</span>' : '<span class="pill off">Sin imprimir</span>'}
        </label>
        <button type="button" class="btn" data-nfc="${escapeHtml(c.key)}">Grabar NFC</button>
      </div>`).join('');
  updateMakerSelection();
  renderMakerPreview();
}

// Graba el link en la etiqueta. Solo Chrome en Android puede hacerlo desde la web;
// en el resto se copia el link para usar una app de NFC.
async function writeNfcTag(key) {
  const url = urlOfCard(key);
  if (!('NDEFReader' in window)) {
    let copied = true;
    try { await navigator.clipboard.writeText(url); } catch (e) { copied = false; }
    setFormMsg('nfcMsg', `Este equipo no graba NFC desde la web (se puede con Chrome en Android). ${copied ? 'Te copié el link' : 'El link es'} de ${key}: ${url}. Grabalo con una app como NFC Tools, opción URL.`, 'error');
    return;
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  setFormMsg('nfcMsg', `Apoyá la etiqueta de ${key} atrás del celular y no la muevas...`);
  try {
    await new window.NDEFReader().write({ records: [{ recordType: 'url', data: url }] }, { signal: abort.signal });
    setFormMsg('nfcMsg', `Listo: etiqueta grabada. Pegala en la tarjeta ${key}, no en otra.`, 'ok');
  } catch (err) {
    const why = {
      NotAllowedError: 'Falta el permiso de NFC, o el NFC del celular está apagado.',
      NotSupportedError: 'Este celular no tiene NFC.',
      AbortError: 'No detecté ninguna etiqueta.'
    }[err.name] || 'Se cortó la grabación. Dejá la etiqueta quieta contra el celular.';
    setFormMsg('nfcMsg', `${why} Tocá "Grabar NFC" para probar de nuevo.`, 'error');
  } finally {
    clearTimeout(timer);
  }
}

function setupMakerEvents() {
  const formatSelect = document.getElementById('makerFormat');
  formatSelect.innerHTML = KiurCards.FORMATS
    .map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}${f.draft ? ' (prueba)' : ''}</option>`).join('');
  MAKER.format = KiurCards.FORMATS[0];
  formatSelect.addEventListener('change', () => {
    MAKER.format = KiurCards.FORMATS.find(f => f.id === formatSelect.value);
    updateMakerSelection();
    renderMakerPreview();
  });

  document.getElementById('makeFor').addEventListener('change', () => {
    MAKER.selected.clear();
    renderMakerView();
  });

  document.getElementById('makeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnMake');
    if (btn.disabled) return;
    btn.disabled = true;
    setFormMsg('makeMsg', 'Fabricando...');
    try {
      const body = { action: 'make', count: Number(document.getElementById('makeCount').value) };
      if (STATE.me.role === 'admin') body.reseller_email = makerTarget();
      const res = await api('/api/qrs', { method: 'POST', body: JSON.stringify(body) });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudieron fabricar.');
      const keys = data.created.map(c => c.key);
      MAKER.selected = new Set(keys);
      await fetchAndRenderAll();
      setFormMsg('makeMsg', keys.length === 1 ? `Lista: ${keys[0]}. Ya quedó elegida para imprimir.` : `Listas: ${keys[0]} a ${keys[keys.length - 1]}. Ya quedaron elegidas para imprimir.`, 'ok');
    } catch (err) {
      setFormMsg('makeMsg', err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('makerList').addEventListener('change', (e) => {
    const key = e.target.getAttribute('data-card');
    if (!key) return;
    if (e.target.checked) MAKER.selected.add(key); else MAKER.selected.delete(key);
    updateMakerSelection();
    renderMakerPreview();
  });
  document.getElementById('makerList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nfc]');
    if (btn) writeNfcTag(btn.getAttribute('data-nfc'));
  });
  document.getElementById('btnSelectUnprinted').addEventListener('click', () => {
    MAKER.selected = new Set(makerCards().filter(c => !c.printed_at).map(c => c.key));
    renderMakerView();
  });

  document.getElementById('btnMakerPdf').addEventListener('click', async () => {
    const keys = [...MAKER.selected].sort();
    MAKER.busy = true;
    updateMakerSelection();
    setFormMsg('printMsg', 'Armando el PDF...');
    try {
      const pdf = await buildCardsPdf(MAKER.format, keys);
      pdf.save(`tarjetas-${keys[0]}${keys.length > 1 ? '-a-' + keys[keys.length - 1] : ''}.pdf`);
      const res = await api('/api/qrs', { method: 'POST', body: JSON.stringify({ action: 'printed', keys }) });
      if (res.ok) await fetchAndRenderAll();
      setFormMsg('printMsg', 'PDF listo. Imprimilo en A4 al 100% (tamaño real, sin "ajustar a la página").', 'ok');
    } catch (err) {
      setFormMsg('printMsg', err.message, 'error');
    } finally {
      MAKER.busy = false;
      updateMakerSelection();
    }
  });
}

document.addEventListener('DOMContentLoaded', setupMakerEvents);
