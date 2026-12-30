# NetDock — Especificación Técnica y Funcional (`SPEC.md`)

> **Versión:** 0.1.0  
> **Estado:** Planificado  
> **Plataforma objetivo:** Windows 10/11 (x64)  
> **Stack:** Tauri v2 · Rust · TypeScript · React + Vite · Tailwind CSS · SQLite (`rusqlite` bundled)  
> **Proyecto y tablero (MarkBoard):** [`project.md`](./project.md) · [`tasks/`](./tasks/) (`T-001` – `T-017`)  
> **Logo oficial:** [`assets/netdock-icon.png`](./assets/netdock-icon.png) *(prerrequisito previo a Fase 1)*

---

## 1. Resumen Ejecutivo

**NetDock** es una aplicación de escritorio nativa para Windows orientada al **monitoreo, inventario y diagnóstico de la red local (LAN)** sin depender del panel web ni de la aplicación móvil del proveedor de internet (Claro).

La arquitectura prioriza:

- **Operación 100% local y privada:** inventario de dispositivos, historial de velocidad, muestras de latencia y preferencias almacenados en SQLite local, sin telemetría externa.
- **Operación 100% en modo solo lectura sobre la LAN:** el descubrimiento de red, gestión de dispositivos/lista blanca, speedtest y monitoreo de latencia funcionan como usuario estándar de Windows (`asInvoker`), sin requerir permisos de Administrador ni drivers externos.
- **Estética modular tipo VS Code:** barra de actividad lateral, barra lateral colapsable, espacio de trabajo modular, barra de estado inferior con métricas en vivo y temas claro/oscuro basados en tokens CSS.

### 1.1 Requisitos del Sistema

| Componente | Requisito | Ámbito |
| :--- | :--- | :--- |
| Sistema operativo | Windows 10 (1809+) o Windows 11 (x64) | Fases 1–4 |
| Runtime web | Microsoft Edge WebView2 (incluido en Windows 11) | Fases 1–4 |
| Gestor de paquetes | `pnpm` (solo desarrollo y build) | Build |
| Toolchain | Rust estable (`x86_64-pc-windows-msvc`) + Node.js LTS | Build |

### 1.2 Fuera de alcance

**NetDock es estrictamente de solo lectura sobre la LAN.** Las siguientes capacidades quedan explícitamente excluidas del proyecto:

- **ARP spoofing / ARP cut:** no inyecta tramas ARP falsificadas ni interrumpe, pausa o corta la conectividad de ningún dispositivo en la red.
- **Modificación directa del router:** no automatiza bloqueos MAC en el router, no cambia configuraciones Wi-Fi, no reinicia equipos ni hace scraping del panel del proveedor de internet (Claro).
- **Permisos elevados o drivers de captura:** no requiere ejecutarse como Administrador ni instalar Npcap, WinPcap ni otros drivers de bajo nivel.

Para responder ante equipos no autorizados, NetDock ofrece un flujo de **lista blanca (`is_trusted`)**, alertas visuales/notificaciones nativas en Windows y un **botón rápido para copiar la dirección MAC al portapapeles**, facilitando el bloqueo manual desde el panel del router cuando el usuario lo considere necesario.

---

## 2. Identidad Visual, Logo y Sistema de Diseño

### 2.1 Logo Oficial y Pipeline de Íconos

- **Asset fuente:** `assets/netdock-icon.png` — ícono oscuro con esquinas redondeadas que muestra un conector Ethernet RJ45 azul/blanco conectado mediante un cable cian a una letra **`N`** geométrica en azul y cian dentro de un dock.
- **Generación de íconos Tauri:**
  ```powershell
  pnpm tauri icon assets/netdock-icon.png
  ```
  Esto genera los recursos multi-resolución dentro de `src-tauri/icons/` (`icon.ico`, `32x32.png`, `128x128.png`, `128x128@2x.png`, Square/Store logos de Windows), los cuales se referencian en `src-tauri/tauri.conf.json` bajo `bundle.icon`.
- **Reutilización de marca:** el mismo isotipo se usa en la barra superior (`Titlebar`), la vista *Acerca de* / configuración y el ícono del área de notificación (*system tray*, si se habilita).

> **Prerrequisito:** `assets/netdock-icon.png` debe estar presente en el repositorio antes de ejecutar `pnpm tauri icon` en la Fase 1.

### 2.2 Sistema de Tokens CSS y Temas (`dark` / `light` / `system`)

El sistema de temas se controla mediante el atributo `data-theme="dark" | "light"` en el elemento raíz (`<html>`), usando variables CSS semánticas consumidas tanto por estilos globales como por Tailwind CSS.

- **Tema por defecto:** `dark`, alineado con el fondo oscuro del ícono oficial.
- **Paleta de acento:** azul eléctrico como color primario y cian como acento secundario/datos activos.
- **Prevención de FOUC:** antes del montaje de React, un script síncrono mínimo en `index.html` lee `localStorage.getItem("netdock:theme")` (y resuelve `system` vía `prefers-color-scheme`) para aplicar `data-theme` en el primer frame; tras iniciar Tauri, la preferencia se sincroniza con `app_settings` en SQLite.

| Token CSS | Tema Oscuro (`dark`, default) | Tema Claro (`light`) | Uso |
| :--- | :--- | :--- | :--- |
| `--nd-bg-app` | `#0B0F19` | `#F1F5F9` | Fondo base del shell y barra de título |
| `--nd-bg-sidebar` | `#0F1623` | `#E9EEF5` | Activity Bar y barra lateral colapsable |
| `--nd-bg-workspace` | `#111827` | `#FFFFFF` | Área principal de trabajo |
| `--nd-bg-surface` | `#172033` | `#F8FAFC` | Tarjetas, tablas y paneles secundarios |
| `--nd-bg-elevated` | `#1E293B` | `#EEF2F7` | Menús, tooltips, hover de filas y modales |
| `--nd-border` | `#243047` | `#CBD5E1` | Divisores y bordes sutiles tipo VS Code |
| `--nd-text-primary` | `#F1F5F9` | `#0F172A` | Títulos, valores principales y texto activo |
| `--nd-text-secondary` | `#CBD5E1` | `#334155` | Etiquetas y cuerpo secundario |
| `--nd-text-muted` | `#64748B` | `#64748B` | Metadatos, placeholders e íconos inactivos |
| `--nd-accent-primary` | `#3B82F6` | `#2563EB` | Azul eléctrico: acciones primarias y selección |
| `--nd-accent-primary-hover` | `#60A5FA` | `#1D4ED8` | Hover de botones y controles primarios |
| `--nd-accent-secondary` | `#22D3EE` | `#0891B2` | Cian: gráficos, tráfico activo, enlaces y foco |
| `--nd-status-online` | `#10B981` | `#059669` | Estado en línea / latencia saludable |
| `--nd-status-offline` | `#64748B` | `#94A3B8` | Dispositivo fuera de línea |
| `--nd-status-warning` | `#F59E0B` | `#D97706` | Dispositivo desconocido / pico de latencia |
| `--nd-status-danger` | `#EF4444` | `#DC2626` | Pérdida de paquetes / error / alerta crítica |

### 2.3 Arquitectura de Layout Tipo VS Code

```text
+---------------------------------------------------------------------------------+
| [Logo] NetDock   [Interfaz: Wi-Fi 192.168.1.0/24 v]  [Escanear LAN]   [_][□][x] |  <- Titlebar (36px)
+----+--------------------+---------------------------------------+---------------+
|    |                    |                                       |               |
| D  |  SIDEBAR           |  MAIN WORKSPACE                       |  INSPECTOR    |
| S  |  (colapsable,      |  (vista activa: tabla de dispositivos |  (opcional al |
| L  |   Ctrl+B, ancho    |   / speedtest / monitor latencia /    |   seleccionar |
| A  |   persistido)      |   alertas / configuración)            |   dispositivo)|
| C  |                    |                                       |               |
|    |  - Filtros         |                                       |  MAC / IP     |
|    |  - Resumen subred  |                                       |  Nombre       |
|    |  - Gateway/Local   |                                       |  Tipo / Notas |
|    |                    |                                       |  Confiar      |
+----+--------------------+---------------------------------------+---------------+
| LAN 192.168.1.0/24 | 11/14 Online | 1 Desc. | GW: 2ms | 1.1.1.1: 18ms | 08:12 | ☾  |  <- Status Bar (24px)
+---------------------------------------------------------------------------------+
  ^
  Activity Bar (48px fija): Dispositivos (D), Speedtest (S), Latencia (L),
  Alertas (A, con badge numérico), Configuración (C)
```

- **Titlebar / Topbar (`36px`):** isotipo NetDock, selector de interfaz/subred activa, botón de escaneo rápido con indicador de progreso y controles de ventana integrados.
- **Activity Bar (`48px` fija):** navegación rápida entre las 5 vistas principales (`Dispositivos LAN`, `Speedtest`, `Monitor de Latencia`, `Alertas y Eventos`, `Configuración`), con indicador de acento azul eléctrico en el borde izquierdo de la vista activa.
- **Collapsible Sidebar (`220px–360px`, colapsable con botón y `Ctrl+B`):** estado y ancho persistidos en `app_settings`/`localStorage`. Incluye filtros contextuales (`Todos`, `Online`, `Offline`, `Lista blanca`, `Desconocidos`), resumen de subred/CIDR y accesos rápidos a Gateway y host local.
- **Main Workspace:** vista modular activa y panel inspector lateral derecho desplegable al seleccionar un dispositivo para editar metadatos sin perder contexto de la tabla.
- **Status Bar (`24px`):** CIDR activo, conteo `Online / Total`, indicador de dispositivos desconocidos (cuando > 0), RTT en vivo hacia Gateway y `1.1.1.1`, hora del último escaneo y toggle rápido de tema.

---

## 3. Estructura del Repositorio y Arquitectura IPC

### 3.1 Árbol de Directorios Propuesto

```text
NetDock/
├── assets/
│   └── netdock-icon.png            # Logo oficial (entrada para pnpm tauri icon)
├── index.html                      # Script anti-FOUC de tema + mount point
├── package.json                    # Scripts pnpm (dev, build, tauri)
├── tailwind.config.ts              # Mapeo de tokens CSS --nd-* a utilidades Tailwind
├── SPEC.md                         # Este documento
├── project.md                      # Marcador de proyecto y resumen de fases (MarkBoard)
├── tasks/                          # Tareas atómicas compatibles con MarkBoard (T-001 a T-017)
│   ├── T-001-scaffold-tauri-v2-react-tailwind.md
│   └── ...                         # Hasta T-017-ui-monitor-latencia-y-statusbar.md
├── src/
│   ├── main.tsx
│   ├── App.tsx                     # Shell principal tipo VS Code
│   ├── styles/
│   │   └── tokens.css              # Tokens dark/light y estilos base
│   ├── components/
│   │   └── layout/                 # Titlebar, ActivityBar, Sidebar, StatusBar, Inspector
│   ├── features/
│   │   ├── devices/                # Tabla LAN, íconos por device_type, copia rápida de MAC y lista blanca
│   │   ├── speedtest/              # Medidores, gráfica histórica, tabla, exportación
│   │   ├── latency/                # Gráfica en tiempo real GW vs 1.1.1.1 y stats
│   │   ├── alerts/                 # Bandeja de eventos, badge y filtro de desconocidos
│   │   └── settings/               # Tema, intervalos, histéresis y retención
│   ├── lib/
│   │   └── tauri.ts                # Wrappers tipados invoke() y listen()
│   └── types/
│       └── netdock.ts              # Contratos TypeScript compartidos con Rust
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json             # bundle.icon, resources: ["resources/oui.json"]
    ├── capabilities/               # Permisos Tauri v2 (default, notification, etc.)
    ├── icons/                      # Generados por pnpm tauri icon assets/netdock-icon.png
    ├── resources/
    │   └── oui.json                # Base local IEEE OUI -> fabricante (lookup O(1))
    └── src/
        ├── main.rs
        ├── lib.rs                  # Bootstrap y estado compartido
        ├── commands/               # Comandos IPC expuestos al frontend
        ├── db/
        │   ├── schema.sql          # DDL SQLite e índices
        │   ├── mod.rs              # Pool/conexión, PRAGMAs y migraciones
        │   └── repositories/       # devices, events, speedtest, latency, settings
        └── network/
            ├── mod.rs
            ├── interface.rs        # Auto-detección de adaptador, CIDR y gateway
            ├── scanner.rs          # Ping sweep concurrente (IcmpSendEcho + Semaphore)
            ├── arp.rs              # Ejecución CREATE_NO_WINDOW y parser ES/EN de arp -a
            ├── oui.rs              # Carga OnceLock de oui.json y lookup O(1)
            ├── speedtest.rs        # Trait SpeedtestProvider + impl Cloudflare
            └── latency.rs          # Monitor continuo paralelo GW + 1.1.1.1
```

### 3.2 Contrato IPC (Tauri Commands & Events)

#### Commands (`invoke`)

| Comando | Fase | Parámetros | Retorno | Descripción |
| :--- | :---: | :--- | :--- | :--- |
| `list_interfaces` | 2 | `{ includeVirtual?: boolean }` | `NetworkInterface[]` | Lista adaptadores de red detectados |
| `scan_network` | 2 | `{ interfaceId?: string }` | `ScanSummary` | Ejecuta ping sweep + ARP + OUI y hace merge en SQLite |
| `get_devices` | 3 | `{ filter?: DeviceFilter }` | `Device[]` | Obtiene inventario desde SQLite con filtros por estado (`online`/`offline`) y confianza (`Lista blanca` vs `Desconocidos`) |
| `update_device` | 3 | `{ mac, customName?, deviceType?, notes? }` | `Device` | Actualiza metadatos editables por el usuario |
| `set_device_trusted` | 3 | `{ mac, isTrusted: boolean }` | `Device` | Marca o desmarca un equipo como confiable |
| `delete_device` | 3 | `{ mac }` | `void` | Elimina un registro del historial local |
| `get_device_events` | 3 | `{ onlyUnacknowledged?: boolean, limit?: number }` | `DeviceEvent[]` | Consulta historial de eventos y alertas |
| `acknowledge_alerts` | 3 | `{ eventIds?: number[] }` | `number` | Marca alertas específicas o todas como leídas |
| `run_speedtest` | 4 | `{ provider?: string }` | `SpeedtestResult` | Inicia prueba de velocidad y persiste resultado |
| `cancel_speedtest` | 4 | `void` | `void` | Solicita cancelación cooperativa del test en curso |
| `get_speedtest_history` | 4 | `{ range?: "7d" \| "30d" \| "all" }` | `SpeedtestResult[]` | Devuelve historial para gráficas y tabla |
| `start_latency_monitor` | 4 | `{ intervalMs?: number, gatewayIp?: string }` | `void` | Arranca monitoreo paralelo GW y `1.1.1.1` |
| `stop_latency_monitor` | 4 | `void` | `void` | Detiene el loop de ping continuo |
| `get_latency_history` | 4 | `{ target?: "gateway" \| "wan", windowMinutes?: number }` | `LatencySample[]` | Recupera muestras recientes de latencia |
| `get_settings` | 3 | `void` | `AppSettings` | Lee configuración persistida en SQLite |
| `update_settings` | 3 | `{ patch: Partial<AppSettings> }` | `AppSettings` | Actualiza claves de configuración |

#### Events (`emit` → `listen`)

| Evento | Fase | Payload | Descripción |
| :--- | :---: | :--- | :--- |
| `scan:progress` | 2 | `{ scanned, total, ip, phase }` | Progreso del ping sweep y lectura ARP |
| `scan:complete` | 2 | `{ summary, devicesCount, durationMs }` | Fin de escaneo y actualización de inventario |
| `device:unknown_detected` | 3 | `{ device, eventId }` | Nuevo dispositivo con `is_trusted = 0` detectado |
| `speedtest:progress` | 4 | `{ stage, progressPct, currentMbps?, pingMs? }` | Progreso en vivo (`ping`, `download`, `upload`) |
| `speedtest:complete` | 4 | `{ result }` | Resultado final guardado en SQLite |
| `latency:tick` | 4 | `{ gateway, wan, stats }` | Muestra periódica con RTT y métricas móviles |
| `latency:alert` | 4 | `{ target, kind, valueMs?, message }` | Pico de latencia o pérdida sostenida |

---

## 4. Especificación Funcional por Módulos

### 4.1 Escáner de Red (Rust)

1. **Auto-detección de interfaz y subred (`interface.rs`):**
   - Usa APIs nativas de Windows (o el crate `default-net` combinado con `windows` `IpHelper`) para identificar el adaptador activo con ruta por defecto, su IPv4, máscara/prefijo CIDR, dirección MAC propia y gateway por defecto.
   - Filtra por defecto adaptadores virtuales comunes (`WSL`, `Hyper-V`, `vEthernet`, `Docker`, `VMware`, `VirtualBox`, `TAP`/`VPN`), permitiendo mostrarlos y seleccionarlos manualmente si el usuario lo desea.
2. **Ping sweep concurrente (`scanner.rs`):**
   - Enumera las IPs utilizables de la subred. Para redes `/24` (254 hosts) escanea de forma directa; para subredes mayores a `/22` (más de 1022 hosts) muestra advertencia y permite acotar al rango `/24` del gateway o confirmar explícitamente.
   - Emplea `IcmpSendEcho` (Win32 `IpHelper` vía crate `windows`) evitando subprocesos `ping.exe`, sin ventanas CMD y sin privilegios de Administrador.
   - Concurrencia acotada con `tokio::sync::Semaphore` (48–64 sondas simultáneas configurables) y timeout por host de `400–600 ms`.
   - Emite `scan:progress` throttled (por ejemplo cada 8–16 hosts o 100 ms) para mantener la UI fluida.
3. **Lectura y parseo de tabla ARP (`arp.rs`):**
   - Ejecuta `arp -a` con el flag `CREATE_NO_WINDOW` (`0x0800_0000`) de `std::os::windows::process::CommandExt` para evitar parpadeos de consola.
   - Parser tolerante a idioma del sistema operativo Windows (español e inglés): reconoce encabezados de interfaz y entradas `dinámico` / `dynamic` y `estático` / `static` independientemente de mayúsculas o acentos.
   - Normaliza direcciones MAC a formato canónico `AA:BB:CC:DD:EE:FF`.
   - Descarta direcciones broadcast y multicast (`FF:FF:FF:FF:FF:FF`, `01:00:5E:*`, `33:33:*`, `00:00:00:00:00:00`).
   - Agrega explícitamente el host local (`is_local = true`) —ya que no aparece en su propia tabla ARP— y marca el gateway detectado (`is_gateway = true`).
   - Filtra las entradas a la subred de la interfaz seleccionada.
4. **Resolución de fabricante por OUI (`oui.rs`):**
   - Empaqueta `src-tauri/resources/oui.json` (generado a partir del registro público IEEE MA-L con clave de 6 caracteres hexadecimales en mayúsculas sin separadores, p. ej. `"F4F26D": "TP-Link Technologies Co.,Ltd."`).
   - Se carga de forma perezosa una sola vez en `OnceLock<HashMap<String, String>>` para consultas O(1) completamente offline.
   - Detecta direcciones MAC administradas localmente (bit U/L activo en el primer octeto) para etiquetarlas como `"MAC aleatoria / privada"` cuando no haya coincidencia en el diccionario OUI.

### 4.2 Persistencia SQLite y Gestión de Dispositivos/Alertas

- **Ubicación de la base de datos:** `<app_data_dir>/netdock.db`.
- **Motor:** `rusqlite` con feature `bundled` (sin necesidad de instalar `sqlite3.dll` en Windows).
- **Configuración de conexión:**
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  ```

#### Esquema SQL (`src-tauri/src/db/schema.sql`)

```sql
CREATE TABLE IF NOT EXISTS devices (
    mac_address      TEXT PRIMARY KEY,              -- Formato canónico AA:BB:CC:DD:EE:FF
    custom_name      TEXT,                          -- Alias asignado por el usuario
    hostname         TEXT,                          -- Nombre resuelto en LAN (si existe)
    last_ip          TEXT NOT NULL,                 -- Última IPv4 observada
    vendor           TEXT,                          -- Fabricante resuelto por OUI
    device_type      TEXT NOT NULL DEFAULT 'unknown',
    status           TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline')),
    is_gateway       INTEGER NOT NULL DEFAULT 0 CHECK (is_gateway IN (0, 1)),
    is_local         INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
    is_trusted       INTEGER NOT NULL DEFAULT 0 CHECK (is_trusted IN (0, 1)),
    missed_scans     INTEGER NOT NULL DEFAULT 0,    -- Contador para histéresis offline
    notes            TEXT,
    first_seen       TEXT NOT NULL,                 -- ISO-8601 UTC
    last_seen        TEXT NOT NULL                  -- ISO-8601 UTC
);

CREATE TABLE IF NOT EXISTS device_events (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    mac_address      TEXT NOT NULL REFERENCES devices(mac_address) ON DELETE CASCADE,
    event_type       TEXT NOT NULL,                 -- new_device, ip_changed, came_online, went_offline
    details          TEXT,                          -- JSON o texto descriptivo
    acknowledged     INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_events_ack_created
    ON device_events (acknowledged, created_at DESC);

CREATE TABLE IF NOT EXISTS speedtest_results (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    download_mbps    REAL NOT NULL,
    upload_mbps      REAL NOT NULL,
    ping_ms          REAL NOT NULL,
    jitter_ms        REAL NOT NULL,
    packet_loss_pct  REAL DEFAULT 0,
    server_name      TEXT,
    server_location  TEXT,
    isp              TEXT,
    provider         TEXT NOT NULL DEFAULT 'cloudflare',
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_speedtest_created
    ON speedtest_results (created_at DESC);

CREATE TABLE IF NOT EXISTS latency_samples (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    target           TEXT NOT NULL CHECK (target IN ('gateway', 'wan')),
    target_ip        TEXT NOT NULL,
    rtt_ms           REAL,                          -- NULL si hubo timeout
    success          INTEGER NOT NULL CHECK (success IN (0, 1)),
    recorded_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_latency_target_time
    ON latency_samples (target, recorded_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
    key              TEXT PRIMARY KEY,
    value            TEXT NOT NULL,                 -- Valor serializado (JSON string)
    updated_at       TEXT NOT NULL
);
```

#### Catálogo de `device_type` e Íconos

`router`, `pc`, `laptop`, `phone`, `tablet`, `tv`, `console`, `iot`, `printer`, `server`, `unknown` (mapeados a íconos vectoriales de Lucide en el frontend, con coloración por estado y soporte para selección rápida desde el panel inspector).

#### Reglas de Negocio

- **Merge de escaneo e histéresis `offline`:** un dispositivo visto en el escaneo pasa inmediatamente a `online`, `missed_scans = 0`, actualizando `last_seen` y registrando evento `ip_changed` si cambió su IPv4 o `came_online` si estaba offline. Un dispositivo ausente incrementa `missed_scans` y solo pasa a `offline` cuando alcanza el umbral configurable (`offline_grace_scans`, por defecto **2 escaneos consecutivos**), evitando falsos positivos con celulares en modo ahorro Wi-Fi.
- **Flujo de lista blanca (`is_trusted`) y alertas de dispositivos desconocidos:** cualquier dispositivo nuevo cuya MAC no esté registrada se inserta con `is_trusted = 0` (salvo que el usuario agregue explícitamente el host local o gateway durante la inicialización). Esto dispara:
  1. Registro en `device_events` con `event_type = 'new_device'` y `acknowledged = 0`.
  2. Emisión de `device:unknown_detected`.
  3. Incremento del badge numérico en el ícono de *Alertas* en la Activity Bar y notificación nativa de Windows (`tauri-plugin-notification`).
  4. Acción rápida **"Añadir a lista blanca y nombrar"** en la notificación/banner/inspector que asigna `custom_name`, `device_type` e `is_trusted = 1`.
- **Separación visual Lista blanca vs Desconocidos:** tanto la `Sidebar` como la vista principal `DevicesView` ofrecen filtros rápidos explícitos (`Todos`, `Online`, `Offline`, `Lista blanca`, `Desconocidos`) para aislar de inmediato los equipos con `is_trusted = 1` frente a los no confiables (`is_trusted = 0`).
- **Copia rápida de dirección MAC por fila:** cada fila de dispositivo en `DevicesView` (y en el panel `Inspector`) incluye un botón rápido para copiar la dirección MAC al portapapeles con confirmación visual breve (ícono de check / etiqueta *"Copiada"* durante ~1.5–2 s), pensado para pegar y bloquear manualmente un intruso en el panel del router si hace falta.
- **Retención de muestras de latencia:** purga automática periódica de registros en `latency_samples` más antiguos que `latency_retention_hours` (por defecto 48 horas, configurable entre 24h y 168h) para mantener el tamaño de `netdock.db` bajo control.

### 4.3 Speedtest con Historial y Gráficas

- **Abstracción en Rust:** trait `SpeedtestProvider` que permite cambiar o añadir servidores en el futuro sin acoplar la UI.
- **Proveedor principal (`cloudflare`):** usa los endpoints públicos de Cloudflare (`speed.cloudflare.com/__down` y `speed.cloudflare.com/__up`) con HTTP/HTTPS vía `reqwest` + `rustls`:
  1. **Fase Ping/Jitter:** 10 solicitudes ligeras secuenciales para calcular RTT mediano/promedio y jitter (media de diferencias absolutas consecutivas).
  2. **Fase Descarga:** múltiples flujos paralelos con tamaños escalonados durante ~6–8 s, reportando Mbps instantáneos y progreso vía `speedtest:progress`.
  3. **Fase Subida:** flujos paralelos con payloads sintéticos aleatorios/no comprimibles durante ~6–8 s, reportando Mbps instantáneos.
  4. **Cancelación cooperativa:** `tokio_util::sync::CancellationToken` aborta solicitudes en curso de forma limpia mediante `cancel_speedtest`.
- **Persistencia:** guarda el resultado completo en `speedtest_results` (incluyendo metadata de servidor/ubicación si está disponible).
- **Interfaz de usuario:**
  - Tarjetas/medidores en vivo para **Descarga (Mbps)**, **Subida (Mbps)**, **Ping (ms)** y **Jitter (ms)**.
  - Gráfica histórica interactiva (descarga y subida en el tiempo, selector de rango `7d` / `30d` / `Todo`, tooltip detallado).
  - Tabla de historial con eliminación individual y exportación a **CSV** y **JSON**.

### 4.4 Monitor de Latencia en Vivo

- **Motor asíncrono (`latency.rs`):** loop controlado por `CancellationToken` con intervalo configurable (`1000 ms` por defecto) que envía `IcmpSendEcho` en paralelo hacia:
  1. **Gateway local** (auto-detectado o configurado manualmente).
  2. **Destino WAN público (`1.1.1.1`)** (configurable como alternativa).
- **Diagnóstico diferencial (LAN vs ISP Claro):**
  - *Gateway saludable + `1.1.1.1` con picos o pérdida* → probable saturación o incidencia externa del ISP (Claro).
  - *Gateway con picos o pérdida + `1.1.1.1` afectado* → probable congestión Wi-Fi, interferencia o carga excesiva en el router local.
- **Estadísticas en ventana móvil:** RTT actual, promedio, mínimo, máximo, jitter y porcentaje de pérdida de paquetes sobre la ventana visible (p. ej. últimos 60/300 puntos).
- **Alertas de umbral:** valores por defecto de pico `> 25 ms` para Gateway y `> 100 ms` para `1.1.1.1` (configurables), emitiendo `latency:alert` cuando hay picos o timeouts consecutivos.
- **Visualización:** gráfica de líneas en tiempo real con ambas series superpuestas (cian para Gateway, azul eléctrico para `1.1.1.1`), marcadores verticales/puntos rojos para paquetes perdidos y resumen compacto siempre visible en la Status Bar.

---

## 5. Roadmap de Implementación (4 Fases)

| Fase | Título | Dependencias | Tareas (`tasks/`) | Alcance y Criterio de Cierre |
| :---: | :--- | :---: | :---: | :--- |
| **1** | Setup de Tauri v2, íconos de NetDock y shell UI tipo VS Code | `assets/netdock-icon.png` | `T-001` – `T-004` | Proyecto compilable en Windows con íconos generados vía `pnpm tauri icon`, tokens CSS dark/light (azul eléctrico + cian) sin FOUC y layout modular con sidebar colapsable (`Ctrl+B`) y status bar. |
| **2** | Motor de descubrimiento de red en Rust (ping sweep + ARP + OUI) | Fase 1 | `T-005` – `T-008` | Auto-detección de subred/gateway, ping sweep concurrente con `IcmpSendEcho`, parser `arp -a` compatible ES/EN sin ventana CMD y resolución OUI local desde `oui.json` con tests unitarios en verde. |
| **3** | Persistencia SQLite y gestión de dispositivos/alertas | Fase 2 | `T-009` – `T-013` | `netdock.db` en WAL con migraciones, CRUD de dispositivos por MAC como PK, histéresis online/offline, lista blanca (`is_trusted`) con filtro *Lista blanca* vs *Desconocidos*, botón rápido de copiar MAC por fila, panel inspector editable, alertas + notificación nativa y escaneo periódico. |
| **4** | Speedtest con historial y monitor de latencia en vivo | Fase 3 | `T-014` – `T-017` | Pruebas de velocidad Cloudflare con progreso, cancelación, historial y exportación; monitor paralelo de latencia hacia gateway y `1.1.1.1` con gráficas en tiempo real, pérdida de paquetes y resumen en Status Bar. |

El resumen del proyecto y las 17 tareas atómicas compatibles con MarkBoard se encuentran en [`project.md`](./project.md) y [`tasks/`](./tasks/) (`T-001` a `T-017`).

---

## 6. Consideraciones de Seguridad, Windows y Pruebas

### 6.1 Seguridad y Particularidades de Windows

- **Sin ventanas emergentes:** toda invocación a subprocesos del sistema (como `arp -a`) debe aplicar `CREATE_NO_WINDOW`.
- **Mínimo privilegio (solo lectura):** el manifiesto de ejecución solicita siempre `asInvoker`. NetDock no requiere privilegios de Administrador ni drivers externos y solo realiza operaciones de lectura/consulta sobre la LAN.
- **Privacidad:** NetDock solo se comunica con la red local y, bajo demanda explícita del usuario o monitor activo, con `1.1.1.1` (ICMP) y `speed.cloudflare.com` (speedtest). No envía datos de dispositivos ni nombres personalizados fuera del equipo.

### 6.2 Estrategia de Pruebas

- **Unit tests en Rust (`cargo test`):**
  - Cálculo de rangos CIDR y filtrado de adaptadores virtuales.
  - Parser de salida `arp -a` usando fixtures reales en **español** e **inglés** (incluyendo filtrado de multicast/broadcast y normalización MAC).
  - Lookup OUI (`oui.json`) incluyendo detección de MAC aleatoria/privada.
  - Migraciones SQLite, CRUD por MAC, merge con histéresis `missed_scans`, filtrado por lista blanca (`is_trusted`) y generación de eventos `new_device` / `ip_changed`.
  - Cálculo de jitter, media y pérdida de paquetes en Speedtest y Latency Monitor.
- **Verificación de frontend:**
  - Comprobación de tipos (`pnpm tsc --noEmit`) y build de producción (`pnpm build`).
  - Pruebas visuales de contraste y legibilidad en tema `dark` y `light`, colapso de la barra lateral (`Ctrl+B`), filtro *Lista blanca* vs *Desconocidos* y botón de copiar MAC con confirmación visual breve.
- **Validación manual en LAN real (Windows 10/11):**
  - Escaneo completo sobre la red doméstica de Claro verificando detección del router gateway, host propio y equipos activos.
  - Comparación de `arp -a` del sistema frente a la tabla de NetDock.
  - Prueba del flujo de lista blanca: detección de MAC nueva, notificación Windows, copia de MAC al portapapeles y clasificación como confiable.
  - Speedtest completo con cancelación intermedia y exportación CSV/JSON.
  - Monitor de latencia observando respuesta ante desconexión temporal de WAN o carga Wi-Fi.
