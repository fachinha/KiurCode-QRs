// QR viejos: los impresos con la base de GitHub (QR000001 a QR000080).
// Redirigen con el Google Sheet "QRs DINAMICOS", así que acá son de solo lectura
// y se actualizan con la sincronización. Los nuevos (QR000081 en adelante) se
// manejan desde esta página.
export const LEGACY_MAX_NUMBER = 80;

export function qrNumber(key) {
  const m = String(key || '').trim().match(/^QR0*(\d+)$/i);
  return m ? Number(m[1]) : null;
}

// Todo lo que no es un QR nuevo cuenta como viejo (incluye claves de prueba del Sheet como "casa comida").
export function isLegacyKey(key, legacyMax = LEGACY_MAX_NUMBER) {
  const n = qrNumber(key);
  return n === null || n <= legacyMax;
}
