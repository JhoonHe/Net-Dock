---
id: T-011
titulo: "Alertas de dispositivos desconocidos y notificaciones Windows"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 3
---

## Objetivo
Implementar el flujo completo de detección y notificación para dispositivos cuya MAC no está en la **lista blanca (`is_trusted = 0`)**:
- Al insertar un equipo nuevo en `devices` fuera de la lista blanca, crear un registro en `device_events` con `event_type = 'new_device'` y `acknowledged = 0`, y emitir `device:unknown_detected`.
- Exponer los comandos IPC `get_device_events` y `acknowledge_alerts`.
- Integrar `tauri-plugin-notification` (permisos en `src-tauri/capabilities/`) para disparar notificaciones nativas en Windows.
- Mostrar badge numérico de alertas no leídas en la `ActivityBar` y construir la vista `AlertsView` con filtros por tipo/estado, acción *Marcar como leídas*, salto rápido al dispositivo y accesos rápidos para **añadir a lista blanca** o **copiar la MAC** al portapapeles.

## Dependencias
- `T-010`.

## Archivos que puede tocar
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/capabilities/default.json`
- `src-tauri/src/db/repositories/events.rs`
- `src-tauri/src/commands/events.rs`
- `src-tauri/src/commands/network.rs`
- `src-tauri/src/lib.rs`
- `src/lib/tauri.ts`
- `src/components/layout/ActivityBar.tsx`
- `src/features/alerts/AlertsView.tsx`

## Contrato que debe respetar
- `SPEC.md` §3.2 (`get_device_events`, `acknowledge_alerts`, `device:unknown_detected`) y §4.2 (reglas de negocio de alertas).
- No repetir notificación `new_device` para una MAC que ya existe en SQLite.

## Criterios de aceptación
- Detectar una MAC nueva fuera de lista blanca (`is_trusted = 0`) genera evento en SQLite, actualiza el badge en `ActivityBar` y dispara notificación nativa en Windows.
- Desde `AlertsView` es posible marcar alertas como leídas (`acknowledged = 1`), abrir el dispositivo, añadirlo a la lista blanca o copiar su MAC al portapapeles.

## Comando de verificación
```powershell
cd src-tauri
cargo test
cd ..
pnpm tsc --noEmit
pnpm build
```
