// Precio de venta de las tarjetas, según cuántas lleva el comercio juntas.
// Son los mismos de kiurcode.pages.dev: si cambian allá, hay que cambiarlos acá.
// Cada venta guarda su precio del momento, así que un cambio no toca deudas viejas.
export const COMBO_PRICES = { 1: 20000, 2: 35000, 3: 50000, 4: 65000 };

export function comboPrice(size) {
  const price = COMBO_PRICES[size];
  if (!price) throw new Error('Elegí si la vendiste sola o en un combo de 2, 3 o 4.');
  return price;
}
