//! Comandos IPC relacionados con la red local.

use crate::network::interface::{list_network_interfaces, NetworkInterface};

/// Lista los adaptadores de red detectados.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `list_interfaces({ includeVirtual?: boolean }) -> NetworkInterface[]`.
#[tauri::command]
pub fn list_interfaces(include_virtual: Option<bool>) -> Result<Vec<NetworkInterface>, String> {
    list_network_interfaces(include_virtual.unwrap_or(false))
}
