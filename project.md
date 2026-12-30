---
nombre: NetDock
descripcion: Aplicación de escritorio Windows (Tauri v2 + Rust + SQLite) para monitorear y gestionar la red local (LAN) sin depender del portal ni de la app de Claro.
creado: 2026-12-30
---

# NetDock

Aplicación de escritorio nativa para **Windows 10/11 (x64)** diseñada para descubrir, inventariar y diagnosticar la red local (LAN) de forma 100% local, sin depender del panel web ni de la app del proveedor de internet (Claro).

- **Stack:** Tauri v2 · Rust · TypeScript · React + Vite · Tailwind CSS · SQLite (`rusqlite` bundled).
- **Identidad visual:** logo oficial en `assets/netdock-icon.png` (conector RJ45 azul/blanco conectado por cable cian a una `N` geométrica dentro de un dock) y paleta de acento azul eléctrico y cian sobre temas `dark` (default) y `light` con tokens CSS (`data-theme`).
- **Estética:** shell modular tipo VS Code (`Titlebar`, `ActivityBar`, `Sidebar` colapsable con `Ctrl+B`, `Workspace`, `Inspector` y `StatusBar`).
- **Alcance y privilegios:** aplicación estrictamente **de solo lectura sobre la LAN** como usuario estándar de Windows (`asInvoker`). No requiere permisos de Administrador ni drivers externos, y no incluye ARP spoofing, corte de red ni modificación directa del router.

## Documentación y artefactos clave

- Especificación técnica y funcional: [`SPEC.md`](./SPEC.md)
- Logo oficial (prerrequisito de Fase 1): `assets/netdock-icon.png` *(pendiente de incorporar en el workspace)*
- Tareas atómicas (MarkBoard): [`tasks/`](./tasks/)

## Fases y criterios de aceptación

| Fase | Entrega | Criterio de aprobación | Tareas en `tasks/` |
| --- | --- | --- | --- |
| 1. Setup y shell UI | Tauri v2 + React + Tailwind, íconos NetDock, tokens CSS dark/light y workbench VS Code | La app compila y abre en Windows con el ícono oficial, tema dark/light sin FOUC y barra lateral colapsable (`Ctrl+B`) | `T-001` – `T-004` |
| 2. Escáner de red (Rust) | Detección de subred/gateway, ping sweep `IcmpSendEcho`, parser `arp -a` ES/EN y lookup OUI local | En una `/24` real descubre gateway, host local y activos sin ventanas CMD; `cargo test` en verde | `T-005` – `T-008` |
| 3. SQLite, dispositivos y alertas | Base `netdock.db` en WAL, inventario por MAC (PK), histéresis offline, lista blanca (`is_trusted`), copia rápida de MAC, inspector y alertas de desconocidos | Los datos persisten tras reinicio; un equipo nuevo fuera de lista blanca dispara evento, badge y notificación Windows; la tabla separa *Lista blanca* vs *Desconocidos* y permite copiar la MAC con confirmación | `T-009` – `T-013` |
| 4. Speedtest y latencia | Speedtest Cloudflare con historial/exportación y monitor paralelo gateway vs `1.1.1.1` | Medición en vivo cancelable con CSV/JSON; gráfica dual de latencia con timeouts y resumen en `StatusBar` | `T-014` – `T-017` |

> **Nota:** las 17 tareas atómicas (`T-001` a `T-017`) están en estado `pendiente` y siguen estrictamente el formato de frontmatter de MarkBoard.
