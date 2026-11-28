# MyCloud

Tu propio panel de archivos al estilo Nextcloud, ejecutándose en tu PC. Navega las
unidades de tu equipo, sube, descarga, renombra y comparte archivos con enlaces
protegidos por contraseña, con usuarios y roles, panel de administración, registro
de actividad y actualizaciones que se instalan desde la propia app.

- **Sin dependencias**: solo Node.js 20 o superior. Nada que instalar con `npm install`.
- **Interfaz oscura** (con interruptor al tema claro) y adaptada a móvil.
- **Unidades reales**: detecta los discos conectados y **nunca muestra la unidad del sistema** (`C:`).
- **Usuarios con roles**: administrador, moderador e invitado; fijos o temporales.
- **Enlaces compartidos**: contraseña opcional, caducidad y límite de descargas.
- **Registro**: accesos, cambios, avisos y errores de la plataforma en una pestaña.
- **Actualizaciones dentro de la app**: aviso, descarga e instalación sin salir de MyCloud.

---

## Instalación

Página oficial de descargas: **<https://mycloud.profilebio.me/>**. Esa web es estática:
**no ejecuta MyCloud**, solo reparte el programa. Todo lo que hagas con tus archivos ocurre
en tu equipo.

### Windows · instalador `.exe` (recomendado)

[**Descargar MyCloud-Setup.exe**](https://github.com/profilebiome/mycloud/releases/latest/download/MyCloud-Setup.exe)
Doble clic, siguiente y listo. El instalador:

- **trae Node.js y `cloudflared` dentro**: no hay que instalar nada más (ni `winget`, ni Node, ni Cloudflare);
- **no pide permisos de administrador** (instala en tu usuario, `%LOCALAPPDATA%\Programs\MyCloud`);
- **no abre ninguna ventana de consola**;
- crea los accesos directos **MyCloud** (abre el panel), **Detener MyCloud** y **Desinstalar**, y
  **abre el panel** al terminar para crear la cuenta y seguir configurando todo;
- al reinstalar conserva `data\` (usuarios, enlaces y registro).

> Windows puede avisar con SmartScreen porque el instalador no está firmado con un
> certificado comercial: **Más información → Ejecutar de todas formas**.
> Ver [Firmar el instalador](#firmar-el-instalador-smartscreen) para quitarlo del todo.

### Windows · un comando (PowerShell)

```powershell
irm https://mycloud.profilebio.me/install.ps1 | iex
```

### Linux y macOS

```bash
curl -fsSL https://mycloud.profilebio.me/install.sh | bash
```

Ambos comandos descargan el **último paquete publicado** en
[Releases](https://github.com/profilebiome/mycloud/releases) en `~/MyCloud`
(`%USERPROFILE%\MyCloud` en Windows), conservan `data/` si ya había una instalación y
arrancan el panel en <http://127.0.0.1:8090>. Variables: `MYCLOUD_DIR` (carpeta),
`MYCLOUD_PORT` (puerto) y `MYCLOUD_NO_START=1` (instalar sin arrancar).

### Descarga directa (sin comandos)

| Sistema | Archivo | Qué hace |
| --- | --- | --- |
| Windows 10/11 | [MyCloud-Setup.exe](https://github.com/profilebiome/mycloud/releases/latest/download/MyCloud-Setup.exe) | Instala todo y abre el panel |
| Windows portable | [mycloud-windows.zip](https://github.com/profilebiome/mycloud/releases/latest/download/mycloud-windows.zip) | Descomprime y abre `iniciar.bat` |
| Linux y macOS | [mycloud-linux.tar.gz](https://github.com/profilebiome/mycloud/releases/latest/download/mycloud-linux.tar.gz) | Descomprime y ejecuta `./iniciar.sh` |

Los paquetes ZIP/tar.gz traen el programa completo y necesitan **Node.js 20+**; `data/`
(usuarios, enlaces y registro) se crea a tu lado en el primer arranque.

> Con MyCloud ya en marcha, la página **`/instalar`** del propio servidor es exactamente la
> misma página que la web oficial, y `/downloads/mycloud-*` genera el paquete desde tu copia.

---

## Instalación desde este repositorio

Requisito: **Node.js 20 o superior** (no hay dependencias que instalar).

```bash
# 1. Clona el proyecto
git clone https://github.com/profilebiome/mycloud.git
cd mycloud

# 2. Arranca (Windows, macOS o Linux)
node server/index.js
```

Abre <http://127.0.0.1:8090> y sigue el asistente. Para desarrollo con recarga
automática: `npm run dev`.

---

## Arranque rápido

```bash
node server/index.js
# o
npm start
```

Abre <http://127.0.0.1:8090> (en el primer arranque se abre solo) y sigue el asistente.
La primera vez te guía un **asistente de dos pasos**:

1. Crear el **usuario administrador** (usuario + contraseña).
2. Elegir **cómo se entra**: solo en tu equipo/red local, túnel rápido de Cloudflare
   o tu dominio con Cloudflare. El asistente te da los comandos exactos (ya con tu
   puerto) para copiar, permite **probar la URL** y guarda el dominio para los enlaces.

Puedes saltar el paso 2 y configurarlo más tarde en **Administración → Acceso**. Desde
esa pestaña se instala `cloudflared` (Windows, Linux y macOS), se crea el túnel, se
apunta tu dominio y se comprueba la URL pública, sin tocar la terminal.

> Si no quieres que se abra el navegador: `MYCLOUD_OPEN=0`. Para forzarlo: `MYCLOUD_OPEN=1`.
> `node server/index.js --open` hace lo mismo y `--stop` detiene el servidor que esté en
> marcha (lee `data/server.pid` y comprueba que sea el suyo antes de pararlo).

Para desarrollo con recarga automática del servidor:

```bash
npm run dev
```

---

## Publicar con Cloudflare desde la app

No hace falta editar código ni variables para publicarlo:

1. Entra como administrador y abre **Administración → Acceso** (o elige el modo en el
   asistente de primer uso, segundo paso).
2. Elige el modo:

| Modo | Qué hace |
| --- | --- |
| **Solo en este equipo / red local** | Sin internet. Los enlaces usan la dirección desde la que entres |
| **Túnel rápido de Cloudflare** | MyCloud descarga `cloudflared`, arranca el túnel y rellena la URL `https://…trycloudflare.com` por ti |
| **Mi dominio con Cloudflare** | URL fija (por ejemplo `https://cloud.tudominio.com`) para los enlaces; los comandos se generan con tu dominio y tu puerto |

3. **Túnel rápido**: pulsa **Instalar y arrancar túnel**. No hace falta terminal ni
   permisos de administrador: el binario oficial se descarga a `data/bin`, se arranca
   el túnel y la URL pública se guarda sola (se comprueba con una petición real a
   `/healthz`). Si el DNS de tu equipo aún no resuelve el dominio recién creado, el
   aviso lo explica y la comprobación se hace por IP.
4. **Dominio propio**: copia los comandos de la tarjeta (el primero, `cloudflared tunnel
   login`, es un inicio de sesión en el navegador que solo se hace una vez), escribe tu
   dominio y pulsa **Probar URL**.
5. **Guardar acceso**. Desde ese momento los enlaces compartidos se generan con ese
   dominio y la sesión lo muestra como URL actual.

> El túnel rápido se reanuda solo al reiniciar el servidor y **la URL cambia** en cada
> arranque: los enlaces ya compartidos con la URL anterior dejan de funcionar. Para
> enlaces permanentes usa un dominio propio.
>
> Si prefieres fijarlo por entorno, `MYCLOUD_BASE_URL` tiene prioridad sobre lo
> guardado y la app lo indica en esa misma tarjeta.

### Instalar MyCloud en otro equipo

Con el servidor en marcha, abre **`/instalar`** (por ejemplo <http://127.0.0.1:8090/instalar>).
Es una página pública de MyCloud con descargas directas generadas por el propio servidor:

- **Windows**: `mycloud-<versión>-windows.zip` (incluye `iniciar.bat`).
- **Linux / macOS**: `mycloud-<versión>-linux.tar.gz` (incluye `iniciar.sh`).

Solo hace falta Node.js 20+; no se incluye `data/` ni nada de tu configuración. La
misma página enlaza a los instaladores oficiales de `cloudflared` para Windows y Linux.

Los pasos manuales de Cloudflare (túnel con nombre, DNS, proxy inverso) están en
[Verlo desde cualquier parte del mundo](#verlo-desde-cualquier-parte-del-mundo).

---

## Usuarios y roles

| Rol | Puede | No puede |
| --- | --- | --- |
| **Administrador** | Todo: archivos, enlaces, usuarios, unidades visibles, diagnóstico y actualizaciones | — |
| **Moderador** | Navegar, subir, crear carpetas, renombrar, borrar y crear/revocar enlaces | Gestionar usuarios, unidades ni ajustes del sistema |
| **Invitado** | Navegar y descargar | Subir, borrar, renombrar ni compartir |

Cada usuario puede ser:

- **Fijo**: no caduca.
- **Temporal**: caduca en la fecha y hora que elijas; a partir de ahí no puede
  entrar y su sesión abierta deja de valer al instante.

Cambiar la contraseña, el rol o el estado de un usuario cierra sus sesiones. Nunca
se puede quedar el sistema sin un administrador activo, ni quitarte a ti mismo el
rol o borrar tu propio usuario.

---

## Panel de administración

Sección **Administración** (solo administradores), con cinco pestañas:

| Pestaña | Qué hace |
| --- | --- |
| **Usuarios** | Crear, editar y borrar usuarios; contraseña, rol, tipo y caducidad |
| **Discos** | Ver todas las unidades detectadas y activar/desactivar cuáles se muestran |
| **Acceso** | Tres modos en tarjetas (solo aquí · túnel rápido · mi dominio), estado del túnel y de `cloudflared`, prueba de la URL y los comandos manuales plegados en «avanzado» |
| **Sistema** | Comprobaciones, limpieza de temporales, revisión de enlaces y estado de la versión |
| **Registro** | Actividad, avisos y errores, con filtros por nivel y búsqueda; se puede vaciar |

### Unidades: la unidad del sistema no se expone

La unidad donde está Windows (`C:`) **nunca aparece** en el panel, ni en las migas,
ni por la API: cualquier petición sobre una ruta de esa unidad responde 403. El
resto de unidades se pueden activar o desactivar en **Administración → Discos**;
una unidad oculta deja de listarse y sus enlaces públicos dejan de servirse.

Las unidades extraíbles se detectan con PowerShell y se marcan como `EXT`; si
PowerShell no está disponible se sigue funcionando con la letra de la unidad.

---

## Compartir archivos

1. Abre una unidad o carpeta y pulsa el icono **Compartir** de un archivo o carpeta.
2. Opcionalmente define **contraseña**, **caducidad** (24 h, 7 días, 30 días) y **límite de descargas**.
3. Pulsa **Crear enlace**. Obtendrás dos URLs:

| URL | Uso |
| --- | --- |
| `https://tu-dominio/s/<token>` | Página del enlace: pide contraseña si la tiene y muestra el archivo |
| `https://tu-dominio/s/<token>/download` | Descarga directa (también pide contraseña por cookie) |

Las carpetas compartidas incluyen navegación y descarga de cada archivo. Desde
**Compartidos** puedes copiar los enlaces de nuevo o revocarlos al instante.

> Los enlaces no exponen nunca la ruta real del disco: solo el nombre del archivo.

---

## Registro de actividad y problemas

Cada suceso relevante se guarda en `data/logs.json` (últimas 400 entradas):

- `acceso`: entradas, salidas, intentos fallidos (con IP) y cuentas caducadas.
- `usuarios`, `unidades`, `enlaces`, `mantenimiento`: quién hizo qué.
- `servidor`: errores 500 con su traza y problemas del sistema de archivos.
- `cliente`: errores de JavaScript recogidos del navegador.
- `actualizacion`: comprobaciones, descargas e instalaciones.

Se ven en **Administración → Registro**. Los errores se tiñen de rojo y los avisos
de ámbar, y el filtro por nivel permite ir directo a lo que hay que arreglar.

---

## Actualizaciones dentro de la app

Cuando hay una versión nueva, al entrar aparece una ventana con las notas y el
botón **Instalar y reiniciar**. La descarga y la instalación ocurren dentro de
MyCloud: el navegador no se va a GitHub ni a ninguna otra web, y al terminar la
página se recarga sola con la versión nueva. Tus `data/` (usuarios, ajustes,
enlaces y registro) nunca se sobrescriben.

Configura el manifiesto de versiones con una variable de entorno:

```bash
MYCLOUD_UPDATE_URL=https://tu-servidor/mi-cloud/stable.json node server/index.js
```

El manifiesto es un JSON pequeño:

```json
{
  "version": "1.2.0",
  "notes": "- Interfaz oscura\n- Registro de actividad\n- Actualizaciones dentro de la app",
  "file": "mycloud-1.2.0.tar.gz",
  "sha256": "9f2c…"
}
```

- `file` se resuelve contra la URL del manifiesto.
- El paquete es un `.tar.gz` del proyecto (con `package.json` y `server/` en la
  raíz o en una carpeta contenedora).
- Se comprueba el `sha256` antes de instalar; si no coincide, no se toca nada.
- Se copia sobre la instalación saltando `data/`, `.git`, `node_modules` y `.dev`.
- El servidor se reinicia solo; la salida del nuevo proceso queda en `data/mycloud.log`.

Las comprobaciones se hacen al arrancar y cada 6 horas
(`MYCLOUD_UPDATE_HOURS`), y en el momento desde **Administración → Sistema**.
Sin `MYCLOUD_UPDATE_URL` la app funciona igual y solo muestra que no hay servidor
de actualizaciones configurado.

---

## Mi cuenta (lo que ve cada usuario)

La pestaña **Mi cuenta** reúne el usuario y las tres formas de entrar, con su dirección y
botón de copiar:

| Camino | Dirección | Quién lo puede activar |
| --- | --- | --- |
| **En este equipo** | `http://127.0.0.1:8090` | siempre |
| **En tu red local** | `http://192.168.x.x:8090` | un administrador, con el botón **Permitir en mi red** (abre `0.0.0.0` al momento, sin reiniciar, y se recuerda en `settings.json`) |
| **Desde internet** | tu dominio o la URL del túnel | un administrador, desde **Administración → Acceso** |

También muestra tu sesión (rol, tipo, caducidad, última entrada y permisos), el cambio de
contraseña, la versión instalada y el resumen del túnel: si hay túnel, de qué tipo y si está
activo, y si hay que instalar algo (no: MyCloud descarga `cloudflared` solo cuando lo eliges).

---

## Verlo desde cualquier parte del mundo

MyCloud se ejecuta **en tu PC**, así que para abrirlo desde fuera necesitas publicar
el puerto con un túnel. La forma más rápida y sin abrir puertos en el router es
**Cloudflare Tunnel**:

```bash
# 1. Instala cloudflared (Windows)
winget install --id Cloudflare.cloudflared

# 2. Prueba inmediata con una URL temporal (sin cuenta)
cloudflared tunnel --url http://localhost:8090
```

Ese comando imprime una URL `https://algo-random.trycloudflare.com` que ya funciona
desde cualquier lugar. Para tener **tu propio dominio**:

```bash
cloudflared tunnel login
cloudflared tunnel create mycloud
cloudflared tunnel route dns mycloud cloud.tudominio.com
cloudflared tunnel run --url http://localhost:8090 mycloud
```

Ahora `https://cloud.tudominio.com` sirve tu MyCloud. Cloudflare conserva la cabecera
`Host`, así que los enlaces compartidos se generan solos con tu dominio. Si usas otro
proxy que no la conserve, arranca con:

```bash
MYCLOUD_BASE_URL=https://cloud.tudominio.com node server/index.js
```

**Todo esto lo hace la app por ti** (no hay que ejecutar ninguno de los comandos de arriba),
y con el instalador de Windows **`cloudflared` ya viene dentro**:

- `cloudflared` **ya está instalado** con el `.exe` (en `runtime\cloudflared.exe`). Si usas el
  ZIP o el código, MyCloud lo **descarga solo** la primera vez que eliges un túnel, sin
  permisos de administrador. Abrir la pestaña «Acceso» no descarga nada.
- **Túnel rápido**: no necesita cuenta ni perfil; Cloudflare da una URL
  `…trycloudflare.com` que cambia al reiniciar. Ideal para una prueba.
- **Tu dominio**: solo hay que pulsar **Autorizar con Cloudflare** (una vez, se abre el
  navegador) y escribir el subdominio. MyCloud crea o reutiliza el túnel, apunta el DNS y al
  reiniciar lo reconecta solo. `mycloud.profilebio.me` está reservado para la web oficial.
- El estado y la URL activa se ven en **Administración → Acceso** y en **Mi cuenta**.

**Alternativas**: Tailscale (`tailscale funnel 8090`), un VPS con Nginx/Caddy como
proxy inverso, o abrir el puerto 8090 en el router (menos recomendable: sin HTTPS el
tráfico va en claro).

### Acceso por la red local

Por defecto MyCloud escucha solo en `127.0.0.1`. Hay tres formas de abrirlo a tu red:

- desde el propio panel: **Mi cuenta → Permitir en mi red** (un administrador, sin reiniciar);
- arrancando con `--lan`; o con el entorno:

```bash
HOST=0.0.0.0 node server/index.js
```

Windows pedirá permiso de firewall la primera vez. Usa la IP local de tu PC, por
ejemplo `http://192.168.1.40:8090`.

---

## Configuración

Variables de entorno opcionales:

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `8090` | Puerto del servidor (también vale `MYCLOUD_PORT`) |
| `HOST` | `127.0.0.1` | Interfaz de escucha (`0.0.0.0` para red local) |
| `MYCLOUD_BASE_URL` | — | Dominio público para los enlaces; tiene prioridad sobre el guardado en Administración → Acceso |
| `MYCLOUD_NAME` | `MyCloud` | Nombre mostrado en la API |
| `MYCLOUD_DATA_DIR` | `./data` | Carpeta de ajustes, usuarios, enlaces y registro |
| `MYCLOUD_PASSWORD` | — | Fija/sincroniza la contraseña del usuario `admin` al arrancar |
| `MYCLOUD_PORT` | — | Alias de `PORT` (lo usan los instaladores y `iniciar.sh`) |
| `MYCLOUD_OPEN` | automático | `1` abre el panel en el navegador al arrancar, `0` no lo abre (por defecto se abre solo la primera vez) |
| `MYCLOUD_UPDATE_URL` | — | Manifiesto JSON de actualizaciones |
| `MYCLOUD_UPDATE_HOURS` | `6` | Cada cuántas horas se busca una versión nueva |

Si olvidas la contraseña del administrador, borra `data/users.json` y vuelve a abrir
la web: el asistente de primer arranque pedirá crear un administrador nuevo (los
enlaces compartidos se conservan).

---

## Qué guarda en disco

```
data/
├── settings.json   # secreto de sesiones y preferencias (unidades ocultas, tema)
├── users.json      # usuarios: hash scrypt, rol, tipo y caducidad
├── shares.json     # metadatos de los enlaces compartidos
├── logs.json       # registro de actividad y problemas (400 entradas)
├── mycloud.log     # salida del servidor tras una actualización
├── updates/        # paquetes descargados y extracción temporal
└── tmp/            # subidas en curso
```

Nada de esto contiene tus archivos: MyCloud trabaja directamente sobre las unidades,
sin copiar nada. **Copia de seguridad**: guarda `data/` junto con el proyecto.

---

## Seguridad

- Contraseñas con **scrypt** y sesiones firmadas con **HMAC-SHA256** (cookie `HttpOnly`,
  `SameSite=Lax`, `Secure` cuando hay HTTPS), ligadas al usuario y a su versión.
- Límite de intentos por IP y usuario en el acceso, y por IP y enlace en los protegidos.
- La unidad del sistema no es accesible por ninguna ruta, ni siquiera para el administrador.
- Rutas de los enlaces confinadas a la carpeta compartida (bloqueo de `..` y rutas absolutas).
- Los archivos HTML/SVG se descargan en lugar de abrirse en línea dentro del panel.
- Las actualizaciones exigen `sha256` y se aplican sobre el código, nunca sobre `data/`.
- Cabeceras `Content-Security-Policy`, `nosniff`, `no-referrer` y `X-Frame-Options`.

Sirve MyCloud **siempre por HTTPS** (el túnel ya lo hace) y usa contraseñas largas:
quien entre tendrá acceso a las unidades publicadas.

---

## Estructura del proyecto

```
server/
├── index.js      # servidor HTTP, rutas, permisos y API de administración
├── auth.js       # tickets firmados y límites de intentos
├── users.js      # usuarios, roles, caducidad, hash y sesiones
├── state.js      # settings.json (secreto y preferencias)
├── drives.js     # detección de unidades, tipos y filtrado
├── logs.js       # registro de actividad y problemas
├── tunnel.js     # cloudflared: túnel rápido y dominio propio
├── packaging.js  # paquetes ZIP/tar.gz de la app (panel y Releases)
├── updater.js    # comprobación, descarga e instalación de versiones
├── tar.js        # extractor tar.gz sin dependencias
├── shares.js     # enlaces compartidos y validaciones
├── fsutil.js     # listados, rutas seguras y streaming
├── store.js      # persistencia JSON atómica
└── config.js     # variables de entorno y rutas
public/
├── index.html    # panel
├── instalar.html # página de instalación (también es la web oficial)
├── login.html    # acceso / primera configuración
├── share.html    # página pública del enlace
├── css/app.css   # tema oscuro/claro
└── js/           # app.js, instalar.js, login.js, share.js, reporter.js
scripts/
├── build-site.mjs      # arma el sitio que publica GitHub Pages
├── package.mjs         # genera los paquetes del release
├── build-installer.mjs # genera MyCloud-Setup.exe (Node incluido, sin consola)
├── audit.mjs           # auditoría de punta a punta (npm test)
└── arreglar-dominio.mjs# diagnóstico y arreglo del DNS del dominio oficial
installer/
├── mycloud.nsi   # instalador NSIS (accesos directos, desinstalador)
└── MyCloud.ico   # icono del instalador y de los accesos
.github/workflows/
├── pages.yml     # publica mycloud.profilebio.me
└── release.yml   # empaqueta y publica los instaladores en cada tag
install.ps1       # instalador de Windows (un comando)
install.sh        # instalador de Linux y macOS (un comando)
```

## El instalador de Windows (`MyCloud-Setup.exe`)

`scripts/build-installer.mjs` descarga Node.js para Windows, copia `node.exe` cambiándole el
subsistema PE de consola a ventanas (**sin ventana negra**) y compila `installer/mycloud.nsi`
con NSIS. Resultado: `dist/MyCloud-Setup.exe` (~22 MB) que instala en
`%LOCALAPPDATA%\Programs\MyCloud` **sin permisos de administrador**, con estos accesos:

| Acceso directo | Qué hace |
| --- | --- |
| **MyCloud** (escritorio y menú Inicio) | Arranca el servidor en segundo plano y abre el panel |
| **Detener MyCloud** | `mycloud-server.exe … --stop` (lee `data/server.pid` y comprueba que sea suyo) |
| **Desinstalar MyCloud** | Quita archivos, accesos y registro; pregunta si borrar `data\` |

```bash
npm run installer     # requiere makensis (NSIS 3) en el PATH
```

En Windows, sin NSIS instalado, vale el zip portable: `.cache/nsis/`.

### Firmar el instalador (SmartScreen)

El aviso **«Windows protected your PC»** no depende del código: Windows lo muestra a
cualquier `.exe` descargado **sin firma de código** y sin reputación. No se puede «ocultar»
desde el programa; desaparece cuando el instalador va firmado con un certificado y ese
certificado gana reputación.

El workflow ya está preparado: si añades dos secretos al repositorio, cada release se firma
solo (SHA-256 con sellado de tiempo de DigiCert) y el `.exe` publicado sale firmado.

1. Consigue un certificado de firma de código en formato `.pfx`:
   - **gratis para proyectos abiertos**: [SignPath.io](https://signpath.io/) (Open Source) o
     el certificado *Open Source* de Certum;
   - de pago: cualquier autoridad (DigiCert, Sectigo, GlobalSign…). Un **EV** quita el aviso
     desde el primer día; un **OV/estándar** lo quita cuando acumula reputación.
2. Conviértelo a base64 y súbelo como secreto:

   ```bash
   base64 -w0 mi-certificado.pfx > cert.b64
   ```

   - secreto `WINDOWS_CERT_PFX` → el contenido de `cert.b64`
   - secreto `WINDOWS_CERT_PASSWORD` → la contraseña del `.pfx`
3. Vuelve a publicar (`git tag v1.2.3 && git push origin v1.2.3`). El paso
   «Firmar el instalador» aparece en el log y `osslsigncode verify` confirma la firma.

Sin certificado, el instalador sigue funcionando igual: solo aparece ese aviso una vez por
descarga (y deja de aparecer si el usuario pulsa «Ejecutar de todas formas»).

## Auditoría

```bash
npm test                              # 20 comprobaciones (sin tocar discos)
MYCLOUD_AUDIT_DIR=E:\pruebas npm test # + subir/listar/renombrar/descargar/borrar y enlaces
```

`scripts/audit.mjs` arranca un servidor con datos temporales y verifica: sesión y permisos por
rol, alta y login, bloqueo de rutas privadas, recorrido de directorios, usuarios y roles,
registro, enlaces con contraseña (incluida la descarga sin desbloquear), protección de la
carpeta `data`, generación de paquetes y las firmas de las cookies. Termina con código 1 si
algo falla.

## La web oficial (`mycloud.profilebio.me`)

Ese dominio **no ejecuta MyCloud**: es un sitio estático con los botones de descarga. La
página existe una sola vez, en `public/instalar.html` (la misma que sirve la app en
`/instalar`), y `scripts/build-site.mjs` la copia al formato que espera GitHub Pages junto a
`install.ps1` e `install.sh`.

- **Publicar la web**: `.github/workflows/pages.yml` la despliega en cada cambio de
  `public/instalar.html`, `public/js/instalar.js`, `install.ps1`, `install.sh` o del propio
  script. También se puede ejecutar a mano desde *Actions → Publicar la web*.
- **Publicar instaladores**: al empujar un tag `v1.2.3` (la versión debe coincidir con
  `package.json`), `.github/workflows/release.yml` genera `MyCloud-Setup.exe`,
  `mycloud-windows.zip` y `mycloud-linux.tar.gz`, arranca el paquete de Linux en limpio para
  comprobarlo y los sube a GitHub Releases. Los enlaces de la web usan
  `releases/latest/download/…`, así que no hay que tocar el HTML al publicar una versión nueva.
- **DNS**: `mycloud.profilebio.me` debe ser un `CNAME` a `profilebiome.github.io` en modo
  **DNS only** (nube gris). Si el dominio devuelve el **error 1033** de Cloudflare, el registro
  apunta a un túnel apagado: `node scripts/arreglar-dominio.mjs --check` lo diagnostica y
  `node scripts/arreglar-dominio.mjs` lo corrige. Usa el token que `cloudflared tunnel login`
  dejó en `~/.cloudflared/cert.pem` (lo ofrece si existe) o pide un API token de Cloudflare con
  permiso *Zona → DNS → Editar*; el token no se guarda en el proyecto.
- **Local**: `node scripts/build-site.mjs dist-site` y `node scripts/package.mjs dist` generan
  el sitio y los paquetes para revisarlos antes de publicar.

## API (resumen)

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/session` | Estado de configuración, usuario, permisos, tema y unidades |
| `POST` | `/api/setup` · `/api/login` · `/api/logout` · `/api/password` | Acceso y contraseña |
| `GET` | `/api/drives` · `/api/list?path=` | Unidades visibles y carpetas |
| `POST` | `/api/upload?path=&name=` | Subida (cuerpo = bytes del archivo) |
| `GET` | `/api/download?path=` · `/api/raw?path=` | Descarga / vista previa (con `Range`) |
| `POST` | `/api/mkdir` · `/api/rename` · `/api/delete` | Gestión de archivos |
| `GET` `POST` `DELETE` | `/api/shares` | Crear y revocar enlaces |
| `GET` | `/api/public/:token` · `/api/public/:token/list` | Metadatos públicos |
| `POST` | `/api/public/:token/unlock` | Desbloquear con contraseña |
| `GET` | `/s/:token` · `/s/:token/download` | Página y descarga del enlace |
| `GET` `POST` `PATCH` `DELETE` | `/api/admin/users` | Usuarios (solo administrador) |
| `GET` `PUT` | `/api/admin/drives` | Unidades visibles |
| `GET` | `/api/admin/status` | Diagnóstico del servidor |
| `GET` `DELETE` | `/api/admin/logs` | Registro de actividad |
| `GET` `PUT` | `/api/admin/access` | Acceso público: URL, modo y comandos de Cloudflare |
| `POST` | `/api/admin/access/test` | Comprobar que la URL pública responde (y diagnóstico de DNS) |
| `GET` `POST` | `/api/admin/cloudflared` · `/api/admin/cloudflared/install` | Estado e instalación automática de cloudflared |
| `POST` | `/api/admin/tunnel/start` · `/api/admin/tunnel/stop` | Arrancar/parar el túnel rápido |
| `POST` | `/api/admin/tunnel/login` · `/api/admin/tunnel/connect` | Autorizar Cloudflare y conectar el túnel del dominio propio |
| `GET` | `/instalar` · `/downloads/mycloud-windows.zip` · `/downloads/mycloud-linux.tar.gz` | Página de instalación (la misma de la web oficial) y paquetes generados por este servidor |
| `POST` | `/api/admin/maintenance` | Limpiar temporales / revisar enlaces |
| `GET` `POST` | `/api/admin/update` · `/api/admin/update/check` · `/api/admin/update/install` | Actualizaciones |
| `POST` | `/api/client-errors` | Errores del navegador al registro |

---

## Límites conocidos

- Descargar una **carpeta completa como ZIP** no está incluido; las carpetas compartidas
  permiten descargar cada archivo.
- No hay papelera: eliminar borra directamente del disco (con confirmación).
- El límite de intentos usa `X-Forwarded-For` (necesario detrás de un túnel), así que no
  protege frente a clientes que falseen esa cabecera.
- La actualización automática reemplaza archivos del proyecto: si editas el código a
  mano, esos cambios se perderán al instalar una versión nueva.
- El PC debe estar encendido y con el túnel activo para el acceso remoto.

## Solución de problemas

- **Cloudflare Error 1033 / «Cloudflare is currently unable to resolve it»**: el DNS de tu
  dominio apunta a un túnel que **no tiene ninguna conexión abierta** desde este equipo.
  Abre **Administración → Acceso → Mi dominio con Cloudflare**, elige en
  **«Túnel de Cloudflare»** el túnel al que apunta tu dominio (suele llamarse igual que la
  primera parte del dominio) y pulsa **Conectar mi dominio**. MyCloud arranca
  `cloudflared tunnel run` con tu dominio y lo deja conectado; al reiniciar el servidor lo
  reconecta solo. Si no tenías ningún túnel, se crea uno y se apunta el dominio.
  `mycloud.profilebio.me` está **reservado** para el sitio oficial de descargas: la app
  rechaza conectarlo a tu panel para no volver a romperlo.
- **El dominio abre 404 en vez de MyCloud**: el túnel conectado no es el que usa ese DNS;
  elige otro túnel en la lista y vuelve a conectar.
- **No aparece una unidad**: conéctala y pulsa *Buscar unidades* en
  **Administración → Discos** (la detección se cachea 30 s).
- **Un usuario no puede entrar**: revisa en **Usuarios** si está desactivado o caducado.
- **Algo falla**: **Administración → Registro**, filtra por *Errores*; ahí está el mensaje,
  el ámbito y la traza.
- **El servidor no arranca**: mira la consola o `data/mycloud.log`; el puerto 8090 puede
  estar ocupado (`PORT=8091 node server/index.js`).
- **El acceso directo «a veces abre y a veces no»**: no debería. Con el instalador, pulsar
  «MyCloud» siempre acaba en el panel: si ya había un servidor en el puerto, se abre el que
  está en marcha en vez de fallar. Si algo va mal, el motivo queda anotado en
  `data/mycloud.log` (junto a `data/logs.json`).
