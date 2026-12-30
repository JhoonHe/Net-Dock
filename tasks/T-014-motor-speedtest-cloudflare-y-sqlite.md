---
id: T-014
titulo: "Motor Speedtest Cloudflare con cancelación y persistencia SQLite"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 4
---

## Objetivo
Definir el trait `SpeedtestProvider` e implementar el proveedor principal `cloudflare` en `src-tauri/src/network/speedtest.rs` usando `reqwest` + `rustls` contra `speed.cloudflare.com/__down` y `speed.cloudflare.com/__up`:
1. Fase ping/jitter: 10 solicitudes ligeras secuenciales calculando RTT y jitter.
2. Fase descarga: flujos paralelos con tamaños escalonados (~6–8 s) reportando Mbps instantáneos.
3. Fase subida: flujos paralelos con payloads no comprimibles (~6–8 s) reportando Mbps instantáneos.
4. Cancelación cooperativa vía `tokio_util::sync::CancellationToken` y eventos `speedtest:progress` / `speedtest:complete`.

Crear el repositorio SQLite para `speedtest_results` y exponer los comandos IPC `run_speedtest`, `cancel_speedtest` y `get_speedtest_history({ range })`.

## Dependencias
- `T-009` (tabla `speedtest_results` en SQLite).

## Archivos que puede tocar
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/src/network/speedtest.rs`
- `src-tauri/src/db/repositories/speedtest.rs`
- `src-tauri/src/db/repositories/mod.rs`
- `src-tauri/src/commands/speedtest.rs`
- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/lib.rs`
- `src/lib/tauri.ts`
- `src/types/netdock.ts`

## Contrato que debe respetar
- `SPEC.md` §3.2 (`run_speedtest`, `cancel_speedtest`, `get_speedtest_history`, `speedtest:progress`, `speedtest:complete`) y §4.3.
- Impedir dos pruebas de velocidad simultáneas.

## Criterios de aceptación
- `run_speedtest` devuelve descarga, subida, ping y jitter y guarda el resultado en `speedtest_results`.
- `cancel_speedtest` aborta la prueba en curso limpiamente sin guardar registros corruptos.
- Tests unitarios en Rust validan cálculo de jitter/Mbps y cancelación cooperativa.

## Comando de verificación
```powershell
cd src-tauri
cargo test network::speedtest
cargo test db::
```
