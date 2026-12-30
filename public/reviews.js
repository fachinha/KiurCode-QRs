/* ==========================================================================
   KIURCODE QRs — Link de reseñas de Google a partir del link de Google Maps.
   ========================================================================== */

// ¿Es un link de Maps que hay que convertir? Los de reseñas ya armados no se tocan.
function needsReviewLink(text) {
  const t = String(text || '');
  if (/writereview\?placeid=|g\.page\/r\/[^/\s]+\/review/i.test(t)) return false;
  return /maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/|g\.page\/|share\.google|google\.[a-z.]+\/maps|maps\.google\./i.test(t);
}

async function fetchReviewLink(text) {
  const res = await api('/api/reviews', { method: 'POST', body: JSON.stringify({ link: text }) });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'No se pudo armar el link.');
  return data;
}

// Formulario del vendedor: cambia el link de Maps por el de reseñas.
async function convertActivationLink() {
  const input = document.getElementById('activateUrl');
  const original = input.value;
  if (!needsReviewLink(original)) return;
  setFormMsg('activateMsg', 'Armando el link de reseñas...');
  const data = await fetchReviewLink(original);
  if (input.value !== original) return;
  input.value = data.url;
  const place = document.getElementById('activatePlace');
  if (!place.value.trim() && data.name) place.value = data.name;
  updateActivationTestLink();
  setFormMsg('activateMsg', 'Link de reseñas listo. Tocá «Probar link» y fijate que sea el local correcto.', 'ok');
}

document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('activateUrl');
  const convert = () => convertActivationLink().catch(err => setFormMsg('activateMsg', err.message, 'error'));
  input.addEventListener('paste', () => setTimeout(convert, 0));

  document.getElementById('btnFindOnMaps').addEventListener('click', () => {
    const place = document.getElementById('activatePlace').value.trim();
    window.open('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place || 'comercios cerca'), '_blank', 'noopener');
  });

  document.getElementById('reviewToolForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById('reviewToolResult');
    out.hidden = true;
    setFormMsg('reviewToolMsg', 'Armando...');
    try {
      const data = await fetchReviewLink(document.getElementById('reviewToolInput').value);
      document.getElementById('reviewToolUrl').value = data.url;
      document.getElementById('reviewToolTest').href = data.url;
      out.hidden = false;
      setFormMsg('reviewToolMsg', `${data.name ? data.name + ': l' : 'L'}ink listo. Probalo antes de usarlo.`, 'ok');
    } catch (err) {
      setFormMsg('reviewToolMsg', err.message, 'error');
    }
  });
  document.getElementById('reviewToolCopy').addEventListener('click', async () => {
    const box = document.getElementById('reviewToolUrl');
    try {
      await navigator.clipboard.writeText(box.value);
      setFormMsg('reviewToolMsg', 'Copiado.', 'ok');
    } catch (e) {
      box.select();
    }
  });
});
