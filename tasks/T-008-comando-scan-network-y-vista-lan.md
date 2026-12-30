---
id: T-008
titulo: "Comando scan_network, eventos de progreso y vista LAN en vivo"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 2
---

## Objetivo
Orquestar el flujo completo de escaneo en el comando IPC `scan_network({ interfaceId? })` emitiendo los eventos `scan:progress` y `scan:complete`. Conectar el selector de interfaz y el botón *Escanear LAN* del `Titlebar`, actualizar los slots de CIDR y última hora en la `StatusBar` y renderizar en `DevicesView` los dispositivos descubiertos en tiempo real (IP, MAC, fabricante OUI, badges `Gateway` / `Este equipo`, barra de progreso y duración). Añadir tests unitarios Rust cubriendo el pipeline de enriquecimiento.

## Dependencias
- `T-004` (shell tipo VS Code).
- `T-007` (ping sweep + parser ARP).

## Archivos que puede tocar
- `src-tauri/src/commands/network.rs`
- `src-tauri/src/lib.rs`
- `src/lib/tauri.ts`
- `src/types/netdock.ts`
- `src/components/layout/Titlebar.tsx`
- `src/components/layout/StatusBar.tsx`
- `src/features/devices/DevicesView.tsx`

## Contrato que debe respetar
- `SPEC.md` §3.2 (`scan_network`, `scan:progress`, `scan:complete`) y §4.1 (flujo ping sweep → ARP → OUI).
- Evitar escaneos concurrentes duplicados (proteger con estado/mutex o `AtomicBool` y deshabilitar botón mientras escanea).

## Criterios de aceptación
- El usuario puede elegir adaptador, lanzar escaneo, ver progreso en vivo y obtener la lista de equipos activos con fabricante OUI.
- Nunca aparece una ventana CMD durante el escaneo en Windows.
- `cargo test`, `pnpm tsc --noEmit` y `pnpm build` pasan sin errores.

## Comando de verificación
```powershell
cd src-tauri
cargo test
cd ..
pnpm tsc --noEmit
pnpm build
```
