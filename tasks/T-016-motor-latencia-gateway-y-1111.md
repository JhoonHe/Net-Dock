---
id: T-016
titulo: "Monitor de latencia paralelo a gateway y 1.1.1.1 con purga SQLite"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 4
---

## Objetivo
Implementar `src-tauri/src/network/latency.rs`: un loop asíncrono controlado por `CancellationToken` (intervalo default `1000 ms`, configurable) que ejecuta `IcmpSendEcho` en paralelo hacia:
1. El **gateway local** (auto-detectado o configurado manualmente).
2. **`1.1.1.1`** (WAN, configurable).

Calcular métricas de ventana móvil (RTT actual, media, min, max, jitter y % pérdida de paquetes), detectar picos por umbral configurable (`>25 ms` gateway / `>100 ms` WAN) o timeouts consecutivos emitiendo `latency:alert`, y emitir cada ciclo `latency:tick`. Persistir muestras en `latency_samples` con purga automática por retención (`latency_retention_hours`, default `48h`, rango `24h–168h`). Exponer `start_latency_monitor`, `stop_latency_monitor` y `get_latency_history`.

## Dependencias
- `T-005` (detección de gateway local).
- `T-009` (tabla `latency_samples` en SQLite).

## Archivos que puede tocar
- `src-tauri/src/network/latency.rs`
- `src-tauri/src/db/repositories/latency.rs`
- `src-tauri/src/db/repositories/mod.rs`
- `src-tauri/src/commands/latency.rs`
- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/lib.rs`
- `src/lib/tauri.ts`
- `src/types/netdock.ts`

## Contrato que debe respetar
- `SPEC.md` §3.2 (comandos y eventos de latencia) y §4.4 (monitor paralelo, diagnóstico diferencial, retención).
- No bloquear el hilo principal ni acumular tareas zombies al detener/reiniciar el monitor.

## Criterios de aceptación
- Envía pings paralelos a gateway y `1.1.1.1` sin abrir ventanas CMD y emite `latency:tick` al intervalo configurado.
- Registra timeouts (`success = 0`, `rtt_ms = NULL`) correctamente en el % de pérdida de paquetes.
- La purga automática elimina muestras más antiguas que `latency_retention_hours`.
- Tests unitarios en Rust cubren métricas móviles, detección de picos y purga de retención.

## Comando de verificación
```powershell
cd src-tauri
cargo test network::latency
cargo test db::
```
