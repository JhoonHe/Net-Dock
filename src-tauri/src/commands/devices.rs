//! Comandos IPC de gestión de dispositivos (`devices`).

use serde::Deserialize;
use tauri::State;

use crate::db::repositories::devices as devices_repo;
use crate::db::repositories::devices::Device;
use crate::db::Database;

/// Catálogo de `device_type` aceptado por la UI (`SPEC.md` §4.2).
pub const DEVICE_TYPES: [&str; 11] = [
    "router",
    "pc",
    "laptop",
    "phone",
    "tablet",
    "tv",
    "console",
    "iot",
    "printer",
    "server",
    "unknown",
];

/// Filtros de inventario recibidos desde el frontend.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFilter {
    pub status: Option<String>,
    pub is_trusted: Option<bool>,
    pub search: Option<String>,
}

fn require_device(conn: &rusqlite::Connection, mac: &str) -> Result<Device, String> {
    devices_repo::get_by_mac(conn, mac)
        .map_err(|error| format!("no se pudo consultar el dispositivo {mac}: {error}"))?
        .ok_or_else(|| format!("No se encontró el dispositivo con MAC {mac}."))
}

fn normalize_optional_text(value: Option<String>) -> Option<Option<String>> {
    value.map(|text| {
        if text.trim().is_empty() {
            None
        } else {
            Some(text)
        }
    })
}

/// Obtiene el inventario desde SQLite con filtros opcionales.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `get_devices({ filter?: DeviceFilter }) -> Device[]`.
#[tauri::command]
pub fn get_devices(
    state: State<'_, Database>,
    filter: Option<DeviceFilter>,
) -> Result<Vec<Device>, String> {
    let filter = filter.unwrap_or_default();
    if let Some(status) = filter.status.as_deref() {
        if status != "online" && status != "offline" {
            return Err(format!("Estado de filtro inválido: {status}"));
        }
    }

    let conn = state.lock();
    devices_repo::list_filtered(
        &conn,
        filter.status.as_deref(),
        filter.is_trusted,
        filter.search.as_deref(),
    )
    .map_err(|error| format!("no se pudo listar dispositivos: {error}"))
}

/// Actualiza metadatos editables por el usuario.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `update_device({ mac, customName?, deviceType?, notes? }) -> Device`.
#[tauri::command]
pub fn update_device(
    state: State<'_, Database>,
    mac: String,
    custom_name: Option<String>,
    device_type: Option<String>,
    notes: Option<String>,
) -> Result<Device, String> {
    if let Some(ref kind) = device_type {
        if !DEVICE_TYPES.contains(&kind.as_str()) {
            return Err(format!("Tipo de dispositivo inválido: {kind}"));
        }
    }

    let conn = state.lock();
    let mut device = require_device(&conn, &mac)?;

    if let Some(name) = normalize_optional_text(custom_name) {
        device.custom_name = name;
    }
    if let Some(kind) = device_type {
        device.device_type = kind;
    }
    if let Some(device_notes) = normalize_optional_text(notes) {
        device.notes = device_notes;
    }

    devices_repo::update(&conn, &device)
        .map_err(|error| format!("no se pudo actualizar el dispositivo {mac}: {error}"))?;
    Ok(device)
}

/// Marca o desmarca un dispositivo como confiable (lista blanca).
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `set_device_trusted({ mac, isTrusted }) -> Device`.
#[tauri::command]
pub fn set_device_trusted(
    state: State<'_, Database>,
    mac: String,
    is_trusted: bool,
) -> Result<Device, String> {
    let conn = state.lock();
    devices_repo::set_trusted(&conn, &mac, is_trusted)
        .map_err(|error| format!("no se pudo actualizar la confianza de {mac}: {error}"))?
        .ok_or_else(|| format!("No se encontró el dispositivo con MAC {mac}."))
}

/// Elimina un registro del historial local (eventos asociados por cascada).
///
/// Contrato IPC (`SPEC.md` §3.2): `delete_device({ mac }) -> void`.
#[tauri::command]
pub fn delete_device(state: State<'_, Database>, mac: String) -> Result<(), String> {
    let conn = state.lock();
    let deleted = devices_repo::delete(&conn, &mac)
        .map_err(|error| format!("no se pudo eliminar el dispositivo {mac}: {error}"))?;
    if !deleted {
        return Err(format!("No se encontró el dispositivo con MAC {mac}."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogo_de_tipos_incluye_los_once_permitidos() {
        assert_eq!(DEVICE_TYPES.len(), 11);
        for expected in [
            "router", "pc", "laptop", "phone", "tablet", "tv", "console", "iot", "printer",
            "server", "unknown",
        ] {
            assert!(DEVICE_TYPES.contains(&expected), "falta tipo {expected}");
        }
    }

    #[test]
    fn texto_vacio_limpia_campos_opcionales() {
        assert_eq!(normalize_optional_text(None), None);
        assert_eq!(normalize_optional_text(Some("  ".to_string())), Some(None));
        assert_eq!(
            normalize_optional_text(Some("Alias".to_string())),
            Some(Some("Alias".to_string()))
        );
    }
}
