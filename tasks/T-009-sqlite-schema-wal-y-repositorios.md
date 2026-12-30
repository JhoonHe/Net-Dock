---
id: T-009
titulo: "Esquema SQLite WAL (rusqlite bundled) y repositorios base"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 3
---

## Objetivo
Integrar `rusqlite` con la feature `bundled` (sin dependencias DLL externas en Windows) y crear la capa de persistencia en `src-tauri/src/db/`. Inicializar `<app_data_dir>/netdock.db` aplicando `PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON` y `busy_timeout = 5000`, ejecutar las migraciones desde `src-tauri/src/db/schema.sql` (`devices`, `device_events`, `speedtest_results`, `latency_samples`, `app_settings` e índices) y estructurar los repositorios base en `src-tauri/src/db/repositories/`.

## Dependencias
- `T-001`.

## Archivos que puede tocar
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/src/db/schema.sql`
- `src-tauri/src/db/mod.rs`
- `src-tauri/src/db/repositories/mod.rs`
- `src-tauri/src/db/repositories/devices.rs`
- `src-tauri/src/db/repositories/events.rs`
- `src-tauri/src/db/repositories/settings.rs`
- `src-tauri/src/lib.rs`

## Contrato que debe respetar
- `SPEC.md` §4.2 (DDL exacto SQLite, `mac_address TEXT PRIMARY KEY`, `CHECK` constraints, índices y `PRAGMAs`).
- El inicializador debe ser idempotente al arrancar varias veces la app.

## Criterios de aceptación
- `netdock.db` se crea automáticamente en `app_data_dir()` con modo WAL activo.
- Las 5 tablas y sus índices existen según `SPEC.md` §4.2.
- Los tests unitarios en Rust sobre SQLite en memoria prueban migraciones idempotentes y operaciones CRUD básicas.

## Comando de verificación
```powershell
cd src-tauri
cargo test db::
```
