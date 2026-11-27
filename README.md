# MyCloud

Tu propio panel de archivos al estilo Nextcloud, ejecutándose en tu PC. Navega los discos de tu equipo, sube, descarga, renombra y comparte archivos con enlaces protegidos por contraseña y con una URL de descarga directa.

- **Sin dependencias**: solo Node.js 20 o superior. Nada que instalar con `npm install`.
- **Discos reales**: detecta automáticamente las unidades (`C:`, `D:`, …) y su espacio libre.
- **Enlaces compartidos**: contraseña opcional, caducidad y límite de descargas.
- **URL de descarga directa**: cada enlace incluye `/s/<token>/download` para pegar donde quieras.
- **Acceso remoto**: funciona detrás de cualquier túnel o proxy (Cloudflare Tunnel, Tailscale…), con tu dominio.

---

## Arranque rápido

```bash
node server/index.js
# o
npm start
```

Abre <http://127.0.0.1:8090>. La primera vez te pedirá **crear la contraseña de administrador**; esa contraseña protege el acceso a todos tus discos, así que guárdala bien.

Para desarrollo con recarga automática del servidor:

```bash
npm run dev
```

---

## Compartir archivos

1. Abre una unidad o carpeta y pulsa el icono **Compartir** de un archivo o carpeta.
2. Opcionalmente define **contraseña**, **caducidad** (24 h, 7 días, 30 días) y **límite de descargas**.
3. Pulsa **Crear enlace**. Obtendrás dos URLs:

| URL | Uso |
| --- | --- |
| `https://tu-dominio/s/<token>` | Página del enlace: pide contraseña si la tiene y muestra el archivo |
| `https://tu-dominio/s/<token>/download` | Descarga directa (también pide contraseña por cookie) |

Las carpetas compartidas incluyen navegación y descarga de cada archivo. Desde **Compartidos** puedes copiar los enlaces de nuevo o revocarlos al instante.

> Los enlaces no exponen nunca la ruta real del disco: solo el nombre del archivo.

---

## Verlo desde cualquier parte del mundo

MyCloud se ejecuta **en tu PC**, así que para abrirlo desde fuera necesitas publicar el puerto con un túnel. La forma más rápida y sin abrir puertos en el router es **Cloudflare Tunnel**:

```bash
# 1. Instala cloudflared (Windows)
winget install --id Cloudflare.cloudflared

# 2. Prueba inmediata con una URL temporal (sin cuenta)
cloudflared tunnel --url http://localhost:8090
```

Ese comando imprime una URL `https://algo-random.trycloudflare.com` que ya funciona desde cualquier lugar. Para tener **tu propio dominio**:

```bash
cloudflared tunnel login
cloudflared tunnel create mycloud
cloudflared tunnel route dns mycloud cloud.tudominio.com
cloudflared tunnel run --url http://localhost:8090 mycloud
```

Ahora `https://cloud.tudominio.com` sirve tu MyCloud. Cloudflare conserva la cabecera `Host`, así que los enlaces compartidos se generan solos con tu dominio. Si usas otro proxy que no la conserve, arranca con:

```bash
MYCLOUD_BASE_URL=https://cloud.tudominio.com node server/index.js
```

**Alternativas**: Tailscale (`tailscale funnel 8090`), un VPS con Nginx/Caddy como proxy inverso, o abrir el puerto 8090 en el router (menos recomendable: sin HTTPS el tráfico va en claro).

### Acceso por la red local

Por defecto MyCloud escucha solo en `127.0.0.1`. Para entrar desde el móvil u otro equipo de tu casa:

```bash
HOST=0.0.0.0 node server/index.js
```

Windows pedirá permiso de firewall la primera vez. Usa la IP local de tu PC, por ejemplo `http://192.168.1.40:8090`.

---

## Configuración

Variables de entorno opcionales:

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `8090` | Puerto del servidor |
| `HOST` | `127.0.0.1` | Interfaz de escucha (`0.0.0.0` para red local) |
| `MYCLOUD_BASE_URL` | — | Dominio público para los enlaces (`https://cloud.tudominio.com`) |
| `MYCLOUD_NAME` | `MyCloud` | Nombre mostrado en la API |
| `MYCLOUD_DATA_DIR` | `./data` | Carpeta de ajustes y metadatos |
| `MYCLOUD_PASSWORD` | — | Fija la contraseña de administrador y oculta el cambio desde la interfaz |

Si olvidas la contraseña, borra `data/settings.json` y vuelve a abrir la web para crear una nueva (los enlaces compartidos creados se conservan).

---

## Qué guarda en disco

```
data/
├── settings.json   # hash scrypt de la contraseña + secreto de sesiones
├── shares.json     # metadatos de los enlaces compartidos
└── tmp/            # subidas en curso
```

Nada de esto contiene tus archivos: MyCloud trabaja directamente sobre los discos, sin copiar nada. **Copia de seguridad**: guarda `data/` junto con el proyecto.

---

## Seguridad

- Contraseña de administrador con **scrypt** y sesiones firmadas con **HMAC-SHA256** (cookie `HttpOnly`, `SameSite=Lax`, `Secure` cuando hay HTTPS).
- Límite de intentos: 12 por IP cada 15 minutos en el acceso, 15 por IP y enlace cada 10 minutos en enlaces protegidos.
- Rutas de los enlaces confinadas a la carpeta compartida (bloqueo de `..` y rutas absolutas).
- Cabeceras `Content-Security-Policy`, `nosniff` y `no-referrer`.
- El servidor no permite borrar ni renombrar una unidad completa.

Sirve MyCloud **siempre por HTTPS** (el túnel ya lo hace) y usa una contraseña larga: quien entre tendrá acceso a tus archivos.

---

## Estructura del proyecto

```
server/
├── index.js      # servidor HTTP, rutas y API
├── auth.js       # contraseñas, sesiones, tickets y límites
├── shares.js     # enlaces compartidos y validaciones
├── fsutil.js     # discos, listados, rutas seguras, streaming
├── store.js      # persistencia JSON atómica
└── config.js     # variables de entorno y rutas
public/
├── index.html    # dashboard
├── login.html    # acceso / primera configuración
├── share.html    # página pública del enlace
├── css/app.css
└── js/           # app.js, login.js, share.js
```

## API (resumen)

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/session` | Estado de configuración y sesión |
| `POST` | `/api/setup` · `/api/login` · `/api/logout` · `/api/password` | Acceso y contraseña |
| `GET` | `/api/drives` · `/api/list?path=` | Discos y carpetas |
| `POST` | `/api/upload?path=&name=` | Subida (cuerpo = bytes del archivo) |
| `GET` | `/api/download?path=` · `/api/raw?path=` | Descarga / vista previa (con `Range`) |
| `POST` | `/api/mkdir` · `/api/rename` · `/api/delete` | Gestión de archivos |
| `GET` `POST` `DELETE` | `/api/shares` | Crear y revocar enlaces |
| `GET` | `/api/public/:token` · `/api/public/:token/list` | Metadatos públicos |
| `POST` | `/api/public/:token/unlock` | Desbloquear con contraseña |
| `GET` | `/s/:token` · `/s/:token/download` | Página y descarga del enlace |

---

## Límites conocidos

- Descargar una **carpeta completa como ZIP** no está incluido; las carpetas compartidas permiten descargar cada archivo.
- No hay papelera: eliminar borra directamente del disco (con confirmación).
- Una sola cuenta de administrador (no multiusuario).
- El PC debe estar encendido y con el túnel activo para el acceso remoto.
