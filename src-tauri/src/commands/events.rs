//! Comandos IPC de eventos y alertas (`device_events`).

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_notification::NotificationExt;

use crate::db::repositories::devices::Device;
use crate::db::repositories::events as events_repo;
use crate::db::repositories::events::DeviceEvent;
use crate::db::Database;

/// Payload de `device:unknown_detected` (`SPEC.md` §3.2).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnknownDeviceDetectedPayload {
    pub device: Device,
    pub event_id: i64,
}

/// Consulta el historial de eventos y alertas.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `get_device_events({ onlyUnacknowledged?: boolean, limit?: number }) -> DeviceEvent[]`.
#[tauri::command]
pub fn get_device_events(
    state: State<'_, Database>,
    only_unacknowledged: Option<bool>,
    limit: Option<u32>,
) -> Result<Vec<DeviceEvent>, String> {
    let conn = state.lock();
    events_repo::list_filtered(&conn, only_unacknowledged.unwrap_or(false), limit)
        .map_err(|error| format!("no se pudieron consultar los eventos: {error}"))
}

/// Marca alertas específicas o todas como leídas.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `acknowledge_alerts({ eventIds?: number[] }) -> number`.
#[tauri::command]
pub fn acknowledge_alerts(
    state: State<'_, Database>,
    event_ids: Option<Vec<i64>>,
) -> Result<usize, String> {
    let conn = state.lock();
    match event_ids {
        Some(ids) => events_repo::acknowledge_ids(&conn, &ids),
        None => events_repo::acknowledge_all(&conn),
    }
    .map_err(|error| format!("no se pudieron reconocer las alertas: {error}"))
}

/// Dispara una notificación nativa de Windows para un dispositivo desconocido.
pub fn notify_unknown_device(app: &AppHandle, device: &Device) {
    let label = device
        .custom_name
        .clone()
        .or_else(|| device.hostname.clone())
        .unwrap_or_else(|| "Dispositivo desconocido".to_string());
    let vendor = device.vendor.as_deref().unwrap_or("fabricante desconocido");
    let body = format!(
        "{label} ({}) detectado en {} · {vendor}",
        device.mac_address, device.last_ip
    );
    let _ = app
        .notification()
        .builder()
        .title("NetDock — Dispositivo desconocido")
        .body(body)
        .show();
}
