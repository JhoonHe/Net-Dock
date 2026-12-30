---
id: T-005
titulo: "Auto-detección de interfaz de red, subred CIDR y gateway"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 2
---

## Objetivo
Implementar `src-tauri/src/network/interface.rs` para detectar automáticamente el adaptador de red activo en Windows, su IPv4 local, máscara/prefijo CIDR, dirección MAC propia y gateway por defecto. Filtrar por defecto adaptadores virtuales comunes (`WSL`, `Hyper-V`, `vEthernet`, `Docker`, `VMware`, `VirtualBox`, `TAP`/`VPN`) manteniendo la opción de listarlos cuando `includeVirtual = true`. Exponer el comando IPC `list_interfaces` y registrar tests unitarios para cálculo de rangos CIDR y filtrado de adaptadores.

## Dependencias
- `T-001`.

## Archivos que puede tocar
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/src/network/mod.rs`
- `src-tauri/src/network/interface.rs`
- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/commands/network.rs`
- `src-tauri/src/lib.rs`

## Contrato que debe respetar
- `SPEC.md` §3.2 (`list_interfaces({ includeVirtual?: boolean }) -> NetworkInterface[]`) y §4.1.1 (auto-detección y filtrado de adaptadores virtuales).
- Sin privilegios de Administrador y sin abrir consolas CMD.

## Criterios de aceptación
- Detecta correctamente la interfaz activa de la LAN doméstica (IPv4, prefijo CIDR, MAC y gateway).
- Con `includeVirtual = false`, los adaptadores virtuales quedan ocultos; con `true`, se incluyen etiquetados como virtuales.
- Tests unitarios en Rust validan enumeración de hosts para `/24`, `/28` y advertencia para subredes mayores a `/22`.

## Comando de verificación
```powershell
cd src-tauri
cargo test network::interface
```
