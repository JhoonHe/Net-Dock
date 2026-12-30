---
id: T-007
titulo: "Ping sweep concurrente IcmpSendEcho y parser arp -a ES/EN"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 2
---

## Objetivo
Implementar los dos motores núcleo de descubrimiento en Rust:
1. `src-tauri/src/network/scanner.rs`: ping sweep concurrente sobre la subred usando `IcmpSendEcho` (Win32 `IpHelper` vía crate `windows`), concurrencia acotada con `tokio::sync::Semaphore` (48–64 sondas simultáneas, timeout 400–600 ms), salvaguarda para subredes mayores a `/22` y callback/emisión throttled de progreso.
2. `src-tauri/src/network/arp.rs`: ejecución de `arp -a` con el flag `CREATE_NO_WINDOW` (`0x0800_0000`), parser robusto compatible con Windows en **español e inglés** (`dinámico`/`dynamic`, `estático`/`static`), normalización MAC a `AA:BB:CC:DD:EE:FF`, descarte de broadcast/multicast (`FF:FF:FF:FF:FF:FF`, `01:00:5E:*`, `33:33:*`, `00:00:00:00:00:00`), filtrado a la subred seleccionada, incorporación del host local (`is_local = true`) y marca de gateway (`is_gateway = true`).

## Dependencias
- `T-005` (detección de interfaz/CIDR/gateway).
- `T-006` (resolución OUI para enriquecer resultados).

## Archivos que puede tocar
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/src/network/mod.rs`
- `src-tauri/src/network/scanner.rs`
- `src-tauri/src/network/arp.rs`

## Contrato que debe respetar
- `SPEC.md` §4.1.2 (ping sweep `IcmpSendEcho` sin subprocesos `ping.exe`) y §4.1.3 (`CREATE_NO_WINDOW`, parser ES/EN, filtrado multicast/broadcast).
- Sin privilegios de Administrador y sin parpadeos de ventanas CMD.

## Criterios de aceptación
- `scanner.rs` completa una `/24` en pocos segundos con concurrencia acotada y respeta la salvaguarda `> /22`.
- `arp.rs` parsea correctamente fixtures reales de `arp -a` en español y en inglés (con/sin acentos), normaliza MACs y descarta direcciones broadcast/multicast.
- Incluye el host local y marca correctamente `is_gateway`.

## Comando de verificación
```powershell
cd src-tauri
cargo test network::arp
cargo test network::scanner
```
