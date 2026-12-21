# Sincronización de los QR viejos con el Google Sheet

Los QR viejos (QR000001 a QR000080) están impresos con la base de GitHub y
redirigen con el Google Sheet "QRs DINAMICOS". Eso no se toca. Un Worker de
Cloudflare lee el Sheet cada 15 minutos (solo lectura) y trae a esta página:

- los links y nombres de la pestaña **Config**, para la pestaña "QR viejos";
- los escaneos de la pestaña **Hits**, sin duplicar, para Analytics.

## Configuración (una sola vez)

### 1. Cuenta de servicio de Google (gratis)
1. Entrá a https://console.cloud.google.com y creá un proyecto (por ejemplo `kiurcode-qrs`).
2. En **APIs y servicios → Biblioteca**, buscá **Google Sheets API** y tocá **Habilitar**.
3. En **IAM y administración → Cuentas de servicio**, tocá **Crear cuenta de servicio**
   (nombre: `qrs-sync`). No hace falta darle roles.
4. Entrá a la cuenta creada → pestaña **Claves** → **Agregar clave → Crear clave nueva → JSON**.
   Se descarga un archivo `.json`. Guardalo bien: es una credencial.

### 2. Compartir el Sheet como Lector
En el Sheet "QRs DINAMICOS" → **Compartir** → pegá el mail de la cuenta de servicio
(termina en `iam.gserviceaccount.com`, está en el JSON como `client_email`) →
permiso **Lector** → desmarcá "Notificar" → Compartir. Esto no cambia los datos
ni cómo redirigen los QR.

### 3. Worker programado
Desde la carpeta `sync-worker` del repo:

```
npx wrangler deploy
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT
npx wrangler secret put SHEET_ID
```

- En `GOOGLE_SERVICE_ACCOUNT` pegá todo el contenido del `.json`.
- En `SHEET_ID` pegá el id del Sheet: lo que está entre `/d/` y `/edit` en su link.

### 4. Botón "Sincronizar ahora" (opcional)
En Cloudflare → **Workers & Pages → kiurcode-qrs → Settings → Variables and Secrets**
(Production) agregá las mismas dos: `GOOGLE_SERVICE_ACCOUNT` (tipo Secret) y `SHEET_ID`.
Después volvé a desplegar (o hacé un push).

## Cómo saber si anda
En la pestaña **QR viejos** aparece "Última sincronización: ..." con la hora y cuántos
escaneos sumó. Si falla, muestra el motivo (por ejemplo, el Sheet no está compartido
con la cuenta de servicio).
