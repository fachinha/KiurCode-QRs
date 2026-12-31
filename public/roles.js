/* ==========================================================================
   KIURCODE QRs — Vistas por rol: "Mis tarjetas" (revendedor) y
   "Revendedores" (admin). Usa STATE, api(), escapeHtml() y fetchAndRenderAll()
   de app.js.
   ========================================================================== */

function money(n) {
  return '$' + Math.round(Number(n || 0)).toLocaleString('es-AR');
}

// El vendedor le cobra al comercio y va mitad y mitad con Lucas. En un combo, cada
// tarjeta carga con su parte del precio total, porque se activan de a una.
// commission_paid_at guarda cuándo se saldó esa venta.
function comboSize(qr) {
  return Number(qr.combo_size || 1);
}

function halfOf(qr) {
  return Number(qr.combo_price || STATE.prices[1] || 0) / comboSize(qr) / 2;
}

function sumHalves(qrs) {
  return Math.round(qrs.reduce((total, qr) => total + halfOf(qr), 0));
}

function comboName(size) {
  return Number(size) === 1 ? 'Sola' : `Combo x${size}`;
}

// Cuántas tarjetas faltan activar para completar los combos de ese tamaño.
function missingInCombo(qrs, size) {
  const n = qrs.filter(q => q.sold_at && comboSize(q) === size).length;
  return (size - (n % size)) % size;
}

function formatSoldDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
}

function setFormMsg(id, text, kind) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'role-form-msg' + (kind ? ' ' + kind : '');
}

function kpiCard(label, value) {
  return `<div class="kpi-card"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value">${escapeHtml(value)}</div></div>`;
}

function settlementPill(qr) {
  if (!qr.sold_at) return '<span class="pill off">Sin vender</span>';
  if (qr.commission_paid_at) return `<span class="pill paid">Rendida ${escapeHtml(formatSoldDate(qr.commission_paid_at))}</span>`;
  return `<span class="pill unpaid">Falta rendir ${money(halfOf(qr))}</span>`;
}

// Convierte "QR000081-QR000085, QR000090" en la lista de claves.
function parseKeyList(raw) {
  const keys = [];
  for (const chunk of String(raw || '').split(/[,\s]+/).filter(Boolean)) {
    const range = /^QR(\d+)-QR?(\d+)$/i.exec(chunk);
    if (range) {
      const from = parseInt(range[1], 10);
      const to = parseInt(range[2], 10);
      if (range[1].length === 7 && range[2].length === 7) {
        // Código nuevo: el rango avanza por número de tarjeta, dentro del mismo vendedor.
        if (from % 1000 === to % 1000 && to >= from && (to - from) / 1000 < 200) {
          for (let n = from; n <= to; n += 1000) keys.push('QR' + String(n).padStart(7, '0'));
        }
      } else if (to >= from && to - from < 200) {
        for (let n = from; n <= to; n++) keys.push('QR' + String(n).padStart(6, '0'));
      }
    } else {
      keys.push(chunk.toUpperCase());
    }
  }
  return [...new Set(keys)];
}

function renderRoleViews() {
  if (!STATE.me) return;
  if (STATE.me.role === 'reseller') renderResellerView();
  if (STATE.me.role === 'admin') renderAdminResellersView();
  renderMakerView();
}

// --------------------------------------------------------------------------
// REVENDEDOR
// --------------------------------------------------------------------------

function renderResellerView() {
  const hitCounts = getHitCountMap();
  const sold = STATE.qrs.filter(q => q.sold_at);
  const stock = STATE.qrs.filter(q => !q.sold_at && !q.url);
  const unpaid = sold.filter(q => !q.commission_paid_at);

  const hello = document.getElementById('mineHello');
  if (hello) hello.textContent = STATE.me.name ? `Hola, ${STATE.me.name}` : 'Mis tarjetas';

  const navCount = document.getElementById('navMineCount');
  if (navCount) navCount.textContent = String(STATE.qrs.length);

  document.getElementById('mineKpis').innerHTML = [
    kpiCard('Tarjetas sin vender', stock.length),
    kpiCard('Vendidas', sold.length),
    kpiCard('Le debés a Lucas', money(sumHalves(unpaid))),
    kpiCard('Tu ganancia', money(sumHalves(sold)))
  ].join('');

  document.getElementById('activateCombo').innerHTML = Object.entries(STATE.prices)
    .map(([size, price]) => `<option value="${size}">${comboName(size)} · ${money(price)}</option>`).join('');

  const select = document.getElementById('activateKey');
  const previous = select.value;
  select.innerHTML = '';
  if (STATE.qrs.length === 0) {
    select.innerHTML = '<option value="">Todavía no tenés tarjetas asignadas</option>';
  } else {
    for (const qr of stock) {
      select.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(qr.key)}">${escapeHtml(qr.key)} · sin vender</option>`);
    }
    for (const qr of sold) {
      select.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(qr.key)}">${escapeHtml(qr.key)} · ${escapeHtml(qr.place || 'vendida')} (corregir)</option>`);
    }
  }
  if (previous && STATE.qrs.some(q => q.key === previous)) select.value = previous;
  fillActivationForm(select.value);

  const body = document.getElementById('mineSalesBody');
  body.innerHTML = sold.length === 0
    ? '<tr><td colspan="6" class="role-muted" style="text-align:center; padding:18px;">Todavía no registraste ventas.</td></tr>'
    : sold.map(qr => `
      <tr>
        <td><span class="key-badge">${escapeHtml(qr.key)}</span></td>
        <td>${escapeHtml(qr.place)}<br><span class="role-muted">${comboName(comboSize(qr))}</span></td>
        <td>${escapeHtml(formatSoldDate(qr.sold_at))}</td>
        <td>${(hitCounts[qr.key] || 0).toLocaleString('es-AR')}</td>
        <td>${settlementPill(qr)}</td>
        <td><button type="button" class="btn" data-edit-key="${escapeHtml(qr.key)}" style="padding:5px 10px; font-size:12px;">Editar</button></td>
      </tr>`).join('');

  document.getElementById('mineStockList').textContent = stock.length
    ? stock.map(q => q.key).join(', ')
    : 'No te quedan tarjetas. Creá más en «Fabricar».';
}

function fillActivationForm(key) {
  const qr = STATE.qrs.find(q => q.key === key);
  document.getElementById('activatePlace').value = qr ? (qr.place || '') : '';
  document.getElementById('activateUrl').value = qr ? (qr.url || '') : '';
  document.getElementById('activateContact').value = qr ? (qr.client_contact || '') : '';
  const combo = document.getElementById('activateCombo');
  combo.value = String(qr ? comboSize(qr) : 1);
  combo.disabled = Boolean(qr && qr.commission_paid_at);
  const payment = document.getElementById('activatePayment');
  if (qr && qr.payment_method) {
    if (![...payment.options].some(o => o.value === qr.payment_method)) {
      payment.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(qr.payment_method)}">${escapeHtml(qr.payment_method)}</option>`);
    }
    payment.value = qr.payment_method;
  }
  updateActivationTestLink();
}

function updateActivationTestLink() {
  const link = document.getElementById('activateTestLink');
  const url = document.getElementById('activateUrl').value.trim();
  link.href = /^https?:\/\//i.test(url) ? url : '#';
}

function openActivationFor(key) {
  switchView('mine');
  const select = document.getElementById('activateKey');
  const qr = STATE.qrs.find(q => q.key === key);
  if (!qr) {
    setFormMsg('activateMsg', `La tarjeta ${key} no está asignada a vos. Avisale a Lucas.`, 'error');
    return;
  }
  select.value = key;
  fillActivationForm(key);
  setFormMsg('activateMsg', `Escaneaste ${key}. Completá los datos para activarla.`, 'ok');
  document.getElementById(qr.place ? 'activateUrl' : 'activatePlace').focus();
}

function setupResellerEvents() {
  const select = document.getElementById('activateKey');
  if (!select) return;
  select.addEventListener('change', () => {
    setFormMsg('activateMsg', '');
    fillActivationForm(select.value);
  });
  document.getElementById('activateUrl').addEventListener('input', updateActivationTestLink);

  document.getElementById('mineSalesBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-key]');
    if (!btn) return;
    openActivationFor(btn.getAttribute('data-edit-key'));
  });

  document.getElementById('activateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = select.value;
    if (!key) return;
    try {
      await convertActivationLink();
    } catch (err) {
      setFormMsg('activateMsg', err.message, 'error');
      return;
    }
    const payload = {
      key,
      place: document.getElementById('activatePlace').value.trim(),
      url: document.getElementById('activateUrl').value.trim(),
      client_contact: document.getElementById('activateContact').value.trim(),
      combo_size: Number(document.getElementById('activateCombo').value),
      payment_method: document.getElementById('activatePayment').value
    };
    setFormMsg('activateMsg', 'Guardando...');
    try {
      const res = await api('/api/qrs', { method: 'PUT', body: JSON.stringify(payload) });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo guardar.');
      await fetchAndRenderAll();
      const done = `Listo: ${key} ya lleva a ${payload.place}. Probala escaneándola.`;
      const missing = missingInCombo(STATE.qrs, payload.combo_size);
      const next = STATE.qrs.find(q => !q.sold_at && !q.url);
      if (missing && next) {
        // Combo a medias: deja cargada la próxima tarjeta con los datos del mismo comercio.
        select.value = next.key;
        fillActivationForm(next.key);
        document.getElementById('activatePlace').value = payload.place;
        document.getElementById('activateContact').value = payload.client_contact;
        document.getElementById('activatePayment').value = payload.payment_method;
        document.getElementById('activateCombo').value = String(payload.combo_size);
        setFormMsg('activateMsg', `${done} ${missing === 1 ? 'Falta 1 tarjeta' : `Faltan ${missing} tarjetas`} del combo: seguí con ${next.key}.`, 'ok');
      } else {
        select.value = key;
        fillActivationForm(key);
        setFormMsg('activateMsg', missing ? `${done} Para completar el combo ${missing === 1 ? 'falta 1 tarjeta: creala' : `faltan ${missing} tarjetas: crealas`} en «Fabricar».` : done, 'ok');
      }
    } catch (err) {
      setFormMsg('activateMsg', err.message, 'error');
    }
  });
}

// --------------------------------------------------------------------------
// ADMIN
// --------------------------------------------------------------------------

function userName(email) {
  const u = STATE.users.find(x => x.email === email);
  return u ? (u.name || u.email) : email;
}

function renderAdminResellersView() {
  const activeUsers = STATE.users.filter(u => Number(u.active) === 1);
  const resellerSales = STATE.qrs.filter(q => q.reseller_email && q.sold_at);
  const unpaid = resellerSales.filter(q => !q.commission_paid_at);

  const navCount = document.getElementById('navResellersCount');
  if (navCount) navCount.textContent = String(activeUsers.length);

  document.getElementById('resellerKpis').innerHTML = [
    kpiCard('Revendedores activos', activeUsers.length),
    kpiCard('Ventas de revendedores', resellerSales.length),
    kpiCard('Te deben', money(sumHalves(unpaid))),
    kpiCard('Tarjetas libres sin asignar', STATE.qrs.filter(q => !q.url && !q.reseller_email && Number(q.legacy) !== 1).length)
  ].join('');

  const assignSelect = document.getElementById('assignReseller');
  const prev = assignSelect.value;
  assignSelect.innerHTML = activeUsers.length
    ? activeUsers.map(u => `<option value="${escapeHtml(u.email)}">${escapeHtml(u.name || u.email)}</option>`).join('')
      + '<option value="">— Devolver a mi stock —</option>'
    : '<option value="">Agregá un revendedor primero</option>';
  if (prev !== '' && activeUsers.some(u => u.email === prev)) assignSelect.value = prev;

  const body = document.getElementById('resellersBody');
  body.innerHTML = STATE.users.length === 0
    ? '<tr><td colspan="5" class="role-muted" style="text-align:center; padding:18px;">Todavía no agregaste revendedores.</td></tr>'
    : STATE.users.map(u => {
      const stock = Number(u.assigned || 0) - Number(u.sold || 0);
      const active = Number(u.active) === 1;
      const mine = resellerSales.filter(q => q.reseller_email === u.email);
      const owed = sumHalves(mine.filter(q => !q.commission_paid_at));
      const incomplete = [2, 3, 4].filter(size => missingInCombo(mine, size) > 0)
        .map(size => `Combo x${size}: ${missingInCombo(mine, size) === 1 ? 'falta activar 1' : `faltan activar ${missingInCombo(mine, size)}`}`);
      return `
      <tr>
        <td><strong>${escapeHtml(u.name || '')}</strong> <span class="key-badge">${escapeHtml(u.vendor_code || '')}</span><br><span class="role-muted">${escapeHtml(u.email)}</span></td>
        <td>${stock}</td>
        <td>${Number(u.sold || 0)}</td>
        <td>${owed > 0 ? `<span class="pill unpaid">${money(owed)}</span>` : '<span class="pill off">$0</span>'}${incomplete.map(t => `<br><span class="role-muted">${t}</span>`).join('')}</td>
        <td style="white-space:nowrap;">
          ${Number(u.unpaid || 0) > 0 ? `<button type="button" class="btn" data-pay="${escapeHtml(u.email)}" style="padding:5px 10px; font-size:12px;">Ya me pagó</button>` : ''}
          ${active ? `<button type="button" class="btn" data-invite="${escapeHtml(u.email)}" style="padding:5px 10px; font-size:12px;">Invitar</button>` : ''}
          <button type="button" class="btn" data-toggle-user="${escapeHtml(u.email)}" data-active="${active ? 1 : 0}" style="padding:5px 10px; font-size:12px;">${active ? 'Pausar' : 'Reactivar'}</button>
        </td>
      </tr>`;
    }).join('');

  const salesBody = document.getElementById('resellerSalesBody');
  salesBody.innerHTML = resellerSales.length === 0
    ? '<tr><td colspan="5" class="role-muted" style="text-align:center; padding:18px;">Sin ventas de revendedores todavía.</td></tr>'
    : resellerSales
      .slice()
      .sort((a, b) => String(b.sold_at).localeCompare(String(a.sold_at)))
      .map(qr => `
      <tr>
        <td><span class="key-badge">${escapeHtml(qr.key)}</span><br><span class="role-muted">${escapeHtml(formatSoldDate(qr.sold_at))}</span></td>
        <td>${escapeHtml(qr.place)}<br><span class="role-muted">${comboName(comboSize(qr))}</span></td>
        <td>${escapeHtml(userName(qr.reseller_email))}</td>
        <td>${escapeHtml(qr.client_contact || '—')}<br><span class="role-muted">${escapeHtml(qr.payment_method || '')}</span></td>
        <td>${settlementPill(qr)}</td>
      </tr>`).join('');
}

function showInvite(user) {
  const text = [
    `Hola ${user.name || ''}! Ya podés vender tarjetas Kiur Code.`,
    '',
    `1. Entrá a ${KiurCards.cardBase(STATE.settings.basePage)}panel/`,
    `2. Poné este mail: ${user.email}. Te llega un código, lo escribís y listo.`,
    '3. En «Fabricar» creás tus tarjetas, las imprimís y les pegás la etiqueta NFC.',
    '',
    `Precios: ${Object.entries(STATE.prices).map(([size, price]) => `${Number(size) === 1 ? '1 tarjeta' : `combo x${size}`} ${money(price)}`).join(', ')}.`,
    'Cobrás vos y vamos mitad y mitad: la mitad te la quedás y la otra me la pasás.',
    `Tu número de vendedor es ${user.vendor_code}.`
  ].join('\n').replace('Hola !', 'Hola!');
  document.getElementById('inviteText').value = text;
  document.getElementById('btnWhatsappInvite').href = 'https://wa.me/?text=' + encodeURIComponent(text);
  document.getElementById('inviteBox').hidden = false;
}

function setupAdminResellerEvents() {
  const addForm = document.getElementById('addResellerForm');
  if (!addForm) return;

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('resellerName').value.trim();
    const email = document.getElementById('resellerEmail').value.trim();
    setFormMsg('addResellerMsg', 'Guardando...');
    try {
      const res = await api('/api/users', { method: 'POST', body: JSON.stringify({ name, email, active: 1 }) });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo agregar.');
      addForm.reset();
      await fetchAndRenderAll();
      setFormMsg('addResellerMsg', `${name} es el vendedor ${data.user.vendor_code}. Antes de mandarle la invitación, sumá ${data.user.email} en Cloudflare Access.`, 'ok');
      showInvite(data.user);
    } catch (err) {
      setFormMsg('addResellerMsg', err.message, 'error');
    }
  });

  document.getElementById('btnCopyInvite').addEventListener('click', async () => {
    const box = document.getElementById('inviteText');
    try {
      await navigator.clipboard.writeText(box.value);
      setFormMsg('addResellerMsg', 'Invitación copiada.', 'ok');
    } catch (e) {
      box.select();
      setFormMsg('addResellerMsg', 'No se pudo copiar sola: el texto quedó seleccionado para que lo copies.', 'error');
    }
  });

  document.getElementById('btnAssignNextFree').addEventListener('click', () => {
    const free = STATE.qrs.filter(q => !q.url && !q.reseller_email && !q.sold_at && Number(q.legacy) !== 1).slice(0, 5);
    document.getElementById('assignKeys').value = free.map(q => q.key).join(', ');
    if (free.length < 5) setFormMsg('assignMsg', `Solo hay ${free.length} libres. Generá más con +10 QRs en la planilla.`, 'error');
  });

  document.getElementById('assignForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const keys = parseKeyList(document.getElementById('assignKeys').value);
    const reseller = document.getElementById('assignReseller').value;
    if (keys.length === 0) return;
    setFormMsg('assignMsg', 'Asignando...');
    try {
      const res = await api('/api/qrs', { method: 'POST', body: JSON.stringify({ action: 'assign', keys, reseller_email: reseller }) });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo asignar.');
      await fetchAndRenderAll();
      const skipped = (data.skipped || []).map(s => `${s.key} (${s.reason})`).join(', ');
      setFormMsg('assignMsg', `Asignadas: ${data.assigned.length}.${skipped ? ' No se asignaron: ' + skipped + '.' : ''}`, skipped ? 'error' : 'ok');
      document.getElementById('assignKeys').value = '';
    } catch (err) {
      setFormMsg('assignMsg', err.message, 'error');
    }
  });

  document.getElementById('resellersBody').addEventListener('click', async (e) => {
    const payBtn = e.target.closest('[data-pay]');
    const toggleBtn = e.target.closest('[data-toggle-user]');
    const inviteBtn = e.target.closest('[data-invite]');

    if (inviteBtn) {
      const user = STATE.users.find(u => u.email === inviteBtn.getAttribute('data-invite'));
      if (user) {
        setFormMsg('addResellerMsg', '');
        showInvite(user);
        document.getElementById('inviteBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    if (payBtn) {
      const email = payBtn.getAttribute('data-pay');
      const pending = STATE.qrs.filter(q => q.reseller_email === email && q.sold_at && !q.commission_paid_at);
      const keys = pending.map(q => q.key);
      const total = money(sumHalves(pending));
      if (!window.confirm(`¿${userName(email)} ya te pagó ${total} por ${keys.length} ${keys.length === 1 ? 'tarjeta' : 'tarjetas'}?`)) return;
      const res = await api('/api/qrs', { method: 'POST', body: JSON.stringify({ action: 'commission', keys, paid: true }) });
      const data = await res.json().catch(() => ({}));
      if (data.ok) await fetchAndRenderAll();
    }

    if (toggleBtn) {
      const email = toggleBtn.getAttribute('data-toggle-user');
      const user = STATE.users.find(u => u.email === email);
      const nextActive = toggleBtn.getAttribute('data-active') === '1' ? 0 : 1;
      if (!nextActive && !window.confirm(`¿Pausar a ${userName(email)}? No va a poder entrar al panel hasta que lo reactives.`)) return;
      const res = await api('/api/users', { method: 'POST', body: JSON.stringify({ email, name: user ? user.name : '', active: nextActive }) });
      const data = await res.json().catch(() => ({}));
      if (data.ok) await fetchAndRenderAll();
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupResellerEvents();
  setupAdminResellerEvents();
});
