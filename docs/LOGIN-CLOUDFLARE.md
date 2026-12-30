# Poner el login del panel con Cloudflare Access

Esto lo hacés una sola vez, desde el panel de Cloudflare. Cuesta $0 en el plan Free de Zero Trust.

Qué queda protegido y qué no:

| Dirección | Quién entra |
|---|---|
| `/panel/` y `/api/...` | Solo vos y los revendedores que habilites |
| `/r/QR0001000` y `/?k=QR0001000` | Cualquiera (son los escaneos de las tarjetas) |
| `/sin-activar.html` | Cualquiera |

## 1. Activar Zero Trust (si nunca lo usaste)

1. Entrá a dash.cloudflare.com y abrí **Zero Trust** en el menú de la izquierda.
2. Elegí un nombre de equipo, por ejemplo `kiurcode`. Tu dirección de login va a ser `kiurcode.cloudflareaccess.com`.
3. Elegí el plan **Free**. Según la documentación de Cloudflare, aunque sea gratis te pide cargar un medio de pago; con el plan Free no te cobra. Si te muestra algún precio distinto de $0, frená y avisame.

El login por código al mail viene activado de entrada: la persona pone su mail y le llega un código.

## 2. Proteger la dirección de pages.dev

Cloudflare solo deja proteger tu `kiurcode-qrs.pages.dev` a través del propio proyecto de Pages:

1. **Workers & Pages** > proyecto **kiurcode-qrs** > **Settings** > **General** > **Access policy** > **Enable**.
   Eso crea en Zero Trust una aplicación para las vistas previas (`*.kiurcode-qrs.pages.dev`).
2. Andá a **Zero Trust** > **Access** > **Applications** y editá esa aplicación.
3. En la dirección (public hostname), **borrá el asterisco del subdominio**, así cubre `kiurcode-qrs.pages.dev`, y en **Path** poné `panel`.
4. Agregá otra dirección igual (mismo dominio, sin asterisco) con **Path** `api`.
   Si el panel no te deja agregar una segunda dirección, avisame y lo resolvemos de otra forma.
5. En la política (**Policy**) dejá **Action: Allow** y en **Include** elegí **Emails**: tu mail y el de cada revendedor.
6. Guardá. Después volvé a **Workers & Pages** > **kiurcode-qrs** > **Settings** > **General** y activá de nuevo **Access policy**, así las vistas previas también quedan protegidas.
7. Abrí la aplicación de Access que editaste y copiá el **Application Audience (AUD) Tag** (está en la pestaña de resumen de la aplicación).

No pongas `r` ni la raíz `/` en Access: si no, las tarjetas dejan de abrir para los clientes.

## 3. Variables del proyecto

En **Workers & Pages** > **kiurcode-qrs** > **Settings** > **Variables and Secrets**, agregá en **Production** (y en **Preview** si vas a probar la rama ahí):

| Nombre | Valor |
|---|---|
| `ACCESS_TEAM_DOMAIN` | `kiurcode.cloudflareaccess.com` (con tu nombre de equipo) |
| `ACCESS_AUD` | el AUD Tag del paso 2.7 |
| `ADMIN_EMAILS` | tu mail (si son varios, separados por coma) |

No cargues `DEV_AUTH_EMAIL` en Cloudflare: es solo para probar en la compu.

Después hacé un deploy nuevo para que tome las variables.

Si falta alguna variable, nadie entra al panel. Es a propósito: el panel no queda abierto por error.

## 4. Sumar un revendedor

Son dos pasos, y faltando cualquiera de los dos no entra:

1. En el panel, pestaña **Revendedores** > **Agregar revendedor** (nombre y mail). Le asigna su número y arma la invitación para mandarle por WhatsApp.
2. En Zero Trust, en la política de la aplicación, sumá ese mail en **Include > Emails**.

Mandale la invitación recién después del paso 2.

Para sacar a alguien: **Pausar** en el panel y borrar su mail de la política.

## 5. Probar la rama antes de pasarla a main

Mientras la rama `roles-revendedores` no esté en main, lo nuevo vive en
`https://roles-revendedores.kiurcode-qrs.pages.dev`. Para que tome las variables de **Preview**,
en **Workers & Pages** > **kiurcode-qrs** > **Deployments** buscá el último deploy de esa rama y
tocá **Retry deployment**.

Ojo: la vista previa usa la misma base de datos que la página publicada. Lo que cambies ahí
(revendedores, tarjetas asignadas) queda guardado de verdad. Probá con un revendedor de prueba y
una tarjeta nueva, nunca con QR000001 a QR000080.

Cuando protejas `/api` en el paso 2, la página publicada vieja deja de poder guardar cambios hasta
que pases la rama a main. Conviene configurar, probar y pasar a main el mismo día.

## 6. Probar después de pasar a main

1. Abrí `https://kiurcode-qrs.pages.dev/panel/` en una ventana de incógnito: tiene que pedirte el mail y el código.
2. Escaneá una tarjeta sin activar con el celular sin sesión: tiene que mostrar "Esta tarjeta todavía no está activada".
3. Escaneá una tarjeta activada: tiene que abrir el link del comercio directo.
