/* ==========================================================================
   KIURCODE QRs — Formatos de tarjeta y link que lleva cada una.
   Para sumar un formato: copiá uno de la lista y cambiá las medidas (todo en mm,
   desde la esquina de arriba a la izquierda).
     background  imagen del diseño SIN el QR (ej. '/formatos/tarjeta.png'), a 300 dpi
     qr          dónde va el QR y cuánto mide de lado (mínimo recomendado: 20 mm)
     code        dónde se imprime el código (x = centro del texto)
     texts       textos sueltos; no hacen falta si el diseño ya los trae en la imagen
     nfc         en qué parte se pega la etiqueta, en palabras
     draft       true = formato de prueba, se avisa en pantalla
   ========================================================================== */
(function () {
  const PUBLIC_BASE = 'https://kiurcode-qrs.pages.dev/';

  const FORMATS = [
    {
      id: 'prueba-tarjeta',
      name: 'Tarjeta 8,5 × 5,4 cm',
      draft: true,
      w: 85, h: 54,
      background: '',
      qr: { x: 48, y: 9, size: 31 },
      code: { x: 63.5, y: 46, size: 3 },
      texts: [
        { text: 'Acercá el celular', x: 6, y: 20, size: 4.6, bold: true },
        { text: 'o escaneá el código', x: 6, y: 26.5, size: 3.6 }
      ],
      nfc: 'Pegala atrás, del lado izquierdo, lejos del QR.'
    },
    {
      id: 'prueba-cartel',
      name: 'Cartel 10 × 15 cm',
      draft: true,
      w: 100, h: 150,
      background: '',
      qr: { x: 20, y: 48, size: 60 },
      code: { x: 50, y: 116, size: 4.5 },
      texts: [
        { text: 'Acercá el celular', x: 50, y: 24, size: 8.5, bold: true, center: true },
        { text: 'o escaneá el código', x: 50, y: 35, size: 6, center: true }
      ],
      nfc: 'Pegala atrás, arriba, a la altura del texto.'
    }
  ];

  // Las tarjetas se imprimen una sola vez, así que nunca pueden salir con la base
  // de GitHub (sistema viejo), una vista previa de Cloudflare o localhost.
  function cardBase(basePage) {
    try {
      const u = new URL(String(basePage || ''));
      const host = u.hostname;
      const bad = u.protocol !== 'https:' || host.endsWith('github.io') || host === 'localhost' ||
        host.endsWith('.kiurcode-qrs.pages.dev');
      return bad ? PUBLIC_BASE : u.origin + '/';
    } catch (e) {
      return PUBLIC_BASE;
    }
  }

  function cardUrl(key, basePage) {
    return cardBase(basePage) + 'r/' + encodeURIComponent(key);
  }

  // Cuántas entran en una hoja A4 y dónde va cada una.
  function sheetLayout(format, { pageW = 210, pageH = 297, margin = 8, gap = 4 } = {}) {
    const cols = Math.max(1, Math.floor((pageW - 2 * margin + gap) / (format.w + gap)));
    const rows = Math.max(1, Math.floor((pageH - 2 * margin + gap) / (format.h + gap)));
    const x0 = (pageW - (cols * format.w + (cols - 1) * gap)) / 2;
    const y0 = (pageH - (rows * format.h + (rows - 1) * gap)) / 2;
    const slots = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) slots.push({ x: x0 + c * (format.w + gap), y: y0 + r * (format.h + gap) });
    }
    return slots;
  }

  globalThis.KiurCards = { PUBLIC_BASE, FORMATS, cardBase, cardUrl, sheetLayout };
})();
