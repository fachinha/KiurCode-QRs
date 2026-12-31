# KiurCode QRs — QRs Dinámicos + Planilla Editable + Analytics en Cloudflare

Aplicación web ultrarrápida para gestionar códigos QR dinámicos como en Google Sheets y visualizar estadísticas de escaneos en tiempo real, diseñada para correr 100% gratis en **Cloudflare Pages + Cloudflare D1**.

---

## Qué incluye esta aplicación

1. **Redirección Instantánea (<20 ms en el Edge de Cloudflare)**:
   - Al escanear `/?k=QR000011` o `/r/QR000011`, Cloudflare responde con una redirección HTTP `302` directa al destino sin pantalla de carga ni demoras de Google Apps Script, registrando el escaneo en segundo plano (`waitUntil`).
   - Compatible también con `fetch` desde tu página actual `https://fachinha.github.io/QRdinamicos/?k=QR000011`.
2. **Planilla Editable tipo Google Sheets (`Planilla Config`)**:
   - Tus **80 códigos QR (`QR000001` al `QR000080`)** y tus **231 escaneos históricos** ya vienen pre-migrados y limpios de caracteres invisibles.
   - Hacé clic en cualquier celda de **Target (Link de Destino)** o **Nombre del Local** para editar. Se guarda solo al presionar `Enter`, `Flecha Abajo` o salir de la celda.
   - Vista previa del QR en cada fila + descarga en **PNG de Alta Resolución** con el código `QR0000XX` impreso debajo.
   - Banner en vivo arriba que te muestra cuál fue el **último QR escaneado** (ideal cuando escaneás un sticker físico vacío como `QR000013` o `QR000045` para saber qué número es y asignarle link en 1 clic).
3. **Dashboard de Analytics (`Analytics`)**:
   - Filtros por **QR / Local** y **Período** (7 días, 30 días, 90 días, 1 año, Todo el tiempo).
   - Tarjetas de KPIs, gráfico diario de **Hits por día**, **Ranking Top 10 por local**, tabla de rendimiento y registro en vivo de la **Hoja Hits** (con botón para borrar escaneos de prueba).

---

## Admin y revendedores

- **Admin (vos):** planilla completa, generar tarjetas, darle stock a cada revendedor, ver sus ventas, cuánto le debe cada uno y marcar cuándo le pagan (pestaña **Revendedores**).
- **Revendedor:** solo ve sus tarjetas. Activa una cuando la vende (comercio, link, contacto y forma de pago) y ve cuánto ganó y cuánto le debe a Lucas. Él le cobra al comercio y va mitad y mitad con Lucas, también en los combos. Los precios están en `functions/_shared/prices.js` y cada venta guarda el suyo (pestaña **Mis tarjetas**). No puede tocar tarjetas de otros ni las 80 viejas (`QR000001` a `QR000080`, que siguen funcionando con el sistema viejo).
- **Fabricar (admin y revendedor):** crea los códigos, baja un PDF A4 con las tarjetas en tamaño real y graba la etiqueta NFC (desde la web, solo con Chrome en Android; en otros equipos copia el link para usar una app). Un revendedor puede tener hasta 50 tarjetas sin vender.
- **Reseñas de Google:** se pega el link del local en Google Maps y el panel arma el de reseñas (`functions/_shared/reviews.js`). No usa clave de Google ni tiene costo. Google no documenta ese formato, así que siempre hay que tocar «Probar».
- **Códigos nuevos:** `QR` + 4 dígitos de tarjeta + 3 de vendedor. `QR0001001` es la tarjeta 1 del vendedor 001; Lucas es el 000. Un número ya usado no se repite, aunque se borre la tarjeta.
- **Formatos de tarjeta:** están en `public/card-formats.js`, en milímetros. El diseño va como imagen sin el QR en `public/formatos/`.
- **Link impreso:** las tarjetas nuevas salen con `https://kiurcode-qrs.pages.dev/r/CODIGO`. Si vas a usar un dominio propio, definilo antes de imprimir: el link impreso no se puede cambiar.
- Una tarjeta sin activar que escanea un cliente muestra `/sin-activar.html`. Si la escanea un revendedor o el admin con sesión iniciada, abre el panel para activarla.
- El login lo hace **Cloudflare Access**. Los pasos están en [docs/LOGIN-CLOUDFLARE.md](docs/LOGIN-CLOUDFLARE.md). Sin esas variables, el panel no deja entrar a nadie.

---

## Cómo probarla en tu PC ahora mismo

Necesitás Node 22.5 o más nuevo. No hay que instalar nada más.

```bash
node server.js
```

Abrí **`http://localhost:8788/panel/`**. Entrás como admin (`admin@local`). Para ver el panel de un revendedor, agregalo desde la pestaña Revendedores y después corré:

```bash
DEV_AUTH_EMAIL=mail-del-revendedor@gmail.com node server.js
```

Los datos de prueba quedan en `data/local.sqlite`, que no se sube a GitHub.

---

## Cómo subirla a Cloudflare (Gratis en 3 pasos)

### Paso 1: Crear la Base de Datos D1 en Cloudflare
1. Entrá a tu panel de [Cloudflare Dashboard](https://dash.cloudflare.com/) -> **Workers & Pages** -> **D1 SQL Database**.
2. Hacé clic en **Create Database** y ponéle de nombre `kiurcode-qrs-db`.

### Paso 2: Subir el proyecto a Cloudflare Pages
1. Subí esta carpeta a un repositorio de GitHub (o desplegá con `npx wrangler pages deploy public --project-name kiurcode-qrs`).
2. En Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> pestaña **Pages** -> **Connect to Git** y elegí tu repositorio.
3. En **Build settings**, dejá el comando de build vacío y en **Build output directory** poné: `public`

### Paso 3: Vincular la base de datos D1 (`DB`)
1. Dentro de tu proyecto en Cloudflare Pages, andá a **Settings** -> **Bindings** -> **Add** -> **D1 database**.
2. En **Variable name** escribí exactamente: `DB`
3. Seleccioná `kiurcode-qrs-db` y guardá.
4. ¡Listo! En la primera visita a tu web de Cloudflare, la aplicación **crea sola las tablas y carga automáticamente tus 80 QRs y todo el historial de escaneos de Google Sheets**.
