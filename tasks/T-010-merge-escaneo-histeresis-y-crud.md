---
id: T-010
titulo: "Merge de escaneo por MAC, histéresis offline y comandos CRUD"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 3
---

## Objetivo
Conectar `scan_network` con el repositorio SQLite de `devices` usando `mac_address` como llave primaria:
- Equipos presentes en el escaneo: pasar a `online`, `missed_scans = 0`, actualizar `last_seen`, `last_ip` y `vendor` (si antes era nulo), registrando `came_online` si estaban `offline` o `ip_changed` si cambió su IPv4.
- Equipos ausentes: incrementar `missed_scans` y solo marcar `offline` (registrando `went_offline`) al alcanzar `offline_grace_scans` (default `2` escaneos consecutivos).
- Preservar siempre `custom_name`, `device_type`, `notes` e `is_trusted`.

Exponer los comandos IPC `get_devices` (con filtrado por estado `online`/`offline` y confianza `Lista blanca` / `is_trusted = 1` vs `Desconocidos` / `is_trusted = 0`), `update_device`, `set_device_trusted`, `delete_device`, `get_settings` y `update_settings`. La tabla `devices` es de solo lectura sobre la LAN y no incluye columnas de pausa ni control de tráfico.

## Dependencias
- `T-008` (comando `scan_network`).
- `T-009` (capa SQLite y repositorios).

## Archivos que puede tocar
- `src-tauri/src/db/repositories/devices.rs`
- `src-tauri/src/db/repositories/settings.rs`
- `src-tauri/src/commands/devices.rs`
- `src-tauri/src/commands/settings.rs`
- `src-tauri/src/commands/network.rs`
- `src-tauri/src/lib.rs`
- `src/lib/tauri.ts`
- `src/types/netdock.ts`

## Contrato que debe respetar
- `SPEC.md` §3.2 (firmas IPC de dispositivos y settings) y §4.2 (reglas de merge e histéresis `missed_scans`).
- Los equipos nuevos se insertan con `is_trusted = 0` por defecto.

## Criterios de aceptación
- `custom_name`, `device_type`, `notes` e `is_trusted` sobreviven intactos a múltiples escaneos y reinicios.
- Un equipo ausente en 1 solo escaneo permanece `online` con `missed_scans = 1`; tras 2 ausencias consecutivas pasa a `offline`.
- Tests unitarios en Rust validan `ip_changed`, `came_online`, `went_offline` e histéresis.

## Comando de verificación
```powershell
cd src-tauri
cargo test
```
