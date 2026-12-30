//! Comandos IPC de configuración persistente (`app_settings`).

use rusqlite::Connection;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::db::repositories::settings as settings_repo;
use crate::db::Database;

/// Configuración persistida de NetDock (`SPEC.md` §3.2 y §4.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub active_interface_id: Option<String>,
    pub offline_grace_scans: i64,
    pub auto_scan_enabled: bool,
    pub auto_scan_interval_minutes: i64,
    pub latency_interval_ms: i64,
    pub latency_retention_hours: i64,
    pub latency_gateway_threshold_ms: i64,
    pub latency_wan_threshold_ms: i64,
    pub sidebar_collapsed: bool,
    pub sidebar_width: i64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            active_interface_id: None,
            offline_grace_scans: 2,
            auto_scan_enabled: false,
            auto_scan_interval_minutes: 5,
            latency_interval_ms: 1000,
            latency_retention_hours: 48,
            latency_gateway_threshold_ms: 25,
            latency_wan_threshold_ms: 100,
            sidebar_collapsed: false,
            sidebar_width: 260,
        }
    }
}

fn read_setting<T: DeserializeOwned>(
    conn: &Connection,
    key: &str,
    default: T,
) -> rusqlite::Result<T> {
    Ok(settings_repo::get_json::<T>(conn, key)?.unwrap_or(default))
}

fn persist<T: Serialize>(
    conn: &Connection,
    key: &str,
    value: &T,
    updated_at: &str,
) -> Result<(), String> {
    settings_repo::set_json(conn, key, value, updated_at)
        .map_err(|error| format!("no se pudo guardar el ajuste {key}: {error}"))
}

fn current_utc(conn: &Connection) -> Result<String, String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |row| {
        row.get(0)
    })
    .map_err(|error| format!("no se pudo obtener la marca de tiempo: {error}"))
}

fn as_i64(value: &Value, field: &str) -> Result<i64, String> {
    value
        .as_i64()
        .ok_or_else(|| format!("el ajuste {field} debe ser un número entero"))
}

fn as_bool(value: &Value, field: &str) -> Result<bool, String> {
    value
        .as_bool()
        .ok_or_else(|| format!("el ajuste {field} debe ser booleano"))
}

fn as_theme(value: &Value) -> Result<String, String> {
    let theme = value
        .as_str()
        .ok_or_else(|| "el ajuste theme debe ser texto".to_string())?;
    match theme {
        "dark" | "light" | "system" => Ok(theme.to_string()),
        _ => Err(format!("tema inválido: {theme}")),
    }
}

fn as_optional_string(value: &Value, field: &str) -> Result<Option<String>, String> {
    if value.is_null() {
        return Ok(None);
    }
    value
        .as_str()
        .map(|text| Some(text.to_string()))
        .ok_or_else(|| format!("el ajuste {field} debe ser texto o null"))
}

/// Carga la configuración completa aplicando valores por defecto.
pub fn load_settings(conn: &Connection) -> rusqlite::Result<AppSettings> {
    let defaults = AppSettings::default();
    Ok(AppSettings {
        theme: read_setting(conn, "theme", defaults.theme)?,
        active_interface_id: read_setting(
            conn,
            "active_interface_id",
            defaults.active_interface_id,
        )?,
        offline_grace_scans: read_setting(
            conn,
            "offline_grace_scans",
            defaults.offline_grace_scans,
        )?,
        auto_scan_enabled: read_setting(
            conn,
            "auto_scan_enabled",
            defaults.auto_scan_enabled,
        )?,
        auto_scan_interval_minutes: read_setting(
            conn,
            "auto_scan_interval_minutes",
            defaults.auto_scan_interval_minutes,
        )?,
        latency_interval_ms: read_setting(
            conn,
            "latency_interval_ms",
            defaults.latency_interval_ms,
        )?,
        latency_retention_hours: read_setting(
            conn,
            "latency_retention_hours",
            defaults.latency_retention_hours,
        )?,
        latency_gateway_threshold_ms: read_setting(
            conn,
            "latency_gateway_threshold_ms",
            defaults.latency_gateway_threshold_ms,
        )?,
        latency_wan_threshold_ms: read_setting(
            conn,
            "latency_wan_threshold_ms",
            defaults.latency_wan_threshold_ms,
        )?,
        sidebar_collapsed: read_setting(
            conn,
            "sidebar_collapsed",
            defaults.sidebar_collapsed,
        )?,
        sidebar_width: read_setting(conn, "sidebar_width", defaults.sidebar_width)?,
    })
}

/// Aplica un patch parcial de configuración y persiste solo las claves presentes.
pub fn apply_settings_patch(
    conn: &Connection,
    patch: &Value,
) -> Result<AppSettings, String> {
    let object = patch
        .as_object()
        .ok_or_else(|| "el patch de configuración debe ser un objeto".to_string())?;
    let mut settings = load_settings(conn)
        .map_err(|error| format!("no se pudo leer la configuración: {error}"))?;
    let now = current_utc(conn)?;

    for (key, value) in object {
        match key.as_str() {
            "theme" => {
                let theme = as_theme(value)?;
                persist(conn, "theme", &theme, &now)?;
                settings.theme = theme;
            }
            "activeInterfaceId" => {
                let interface_id = as_optional_string(value, key)?;
                persist(conn, "active_interface_id", &interface_id, &now)?;
                settings.active_interface_id = interface_id;
            }
            "offlineGraceScans" => {
                let scans = as_i64(value, key)?;
                if scans < 1 {
                    return Err("offlineGraceScans debe ser al menos 1".to_string());
                }
                persist(conn, "offline_grace_scans", &scans, &now)?;
                settings.offline_grace_scans = scans;
            }
            "autoScanEnabled" => {
                let enabled = as_bool(value, key)?;
                persist(conn, "auto_scan_enabled", &enabled, &now)?;
                settings.auto_scan_enabled = enabled;
            }
            "autoScanIntervalMinutes" => {
                let minutes = as_i64(value, key)?;
                if minutes < 1 {
                    return Err("autoScanIntervalMinutes debe ser al menos 1".to_string());
                }
                persist(conn, "auto_scan_interval_minutes", &minutes, &now)?;
                settings.auto_scan_interval_minutes = minutes;
            }
            "latencyIntervalMs" => {
                let interval = as_i64(value, key)?;
                if interval < 1 {
                    return Err("latencyIntervalMs debe ser al menos 1".to_string());
                }
                persist(conn, "latency_interval_ms", &interval, &now)?;
                settings.latency_interval_ms = interval;
            }
            "latencyRetentionHours" => {
                let hours = as_i64(value, key)?;
                if hours < 1 {
                    return Err("latencyRetentionHours debe ser al menos 1".to_string());
                }
                persist(conn, "latency_retention_hours", &hours, &now)?;
                settings.latency_retention_hours = hours;
            }
            "latencyGatewayThresholdMs" => {
                let threshold = as_i64(value, key)?;
                if threshold < 1 {
                    return Err("latencyGatewayThresholdMs debe ser al menos 1".to_string());
                }
                persist(conn, "latency_gateway_threshold_ms", &threshold, &now)?;
                settings.latency_gateway_threshold_ms = threshold;
            }
            "latencyWanThresholdMs" => {
                let threshold = as_i64(value, key)?;
                if threshold < 1 {
                    return Err("latencyWanThresholdMs debe ser al menos 1".to_string());
                }
                persist(conn, "latency_wan_threshold_ms", &threshold, &now)?;
                settings.latency_wan_threshold_ms = threshold;
            }
            "sidebarCollapsed" => {
                let collapsed = as_bool(value, key)?;
                persist(conn, "sidebar_collapsed", &collapsed, &now)?;
                settings.sidebar_collapsed = collapsed;
            }
            "sidebarWidth" => {
                let width = as_i64(value, key)?;
                if width < 1 {
                    return Err("sidebarWidth debe ser al menos 1".to_string());
                }
                persist(conn, "sidebar_width", &width, &now)?;
                settings.sidebar_width = width;
            }
            // Claves desconocidas se ignoran para mantener compatibilidad futura.
            _ => {}
        }
    }

    Ok(settings)
}

/// Lee la configuración persistida en SQLite.
///
/// Contrato IPC (`SPEC.md` §3.2): `get_settings() -> AppSettings`.
#[tauri::command]
pub fn get_settings(state: State<'_, Database>) -> Result<AppSettings, String> {
    let conn = state.lock();
    load_settings(&conn).map_err(|error| format!("no se pudo leer la configuración: {error}"))
}

/// Actualiza parcialmente la configuración persistida.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `update_settings({ patch: Partial<AppSettings> }) -> AppSettings`.
#[tauri::command]
pub fn update_settings(
    state: State<'_, Database>,
    patch: Value,
) -> Result<AppSettings, String> {
    let conn = state.lock();
    apply_settings_patch(&conn, &patch)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use serde_json::json;

    #[test]
    fn lee_defaults_y_persiste_patch_parcial() {
        let conn = open_in_memory().expect("db en memoria");

        let initial = load_settings(&conn).expect("settings iniciales");
        assert_eq!(initial, AppSettings::default());
        assert_eq!(initial.offline_grace_scans, 2);

        let updated = apply_settings_patch(
            &conn,
            &json!({
                "theme": "light",
                "offlineGraceScans": 4,
                "activeInterfaceId": "if-1",
                "autoScanEnabled": true
            }),
        )
        .expect("aplicar patch");
        assert_eq!(updated.theme, "light");
        assert_eq!(updated.offline_grace_scans, 4);
        assert_eq!(updated.active_interface_id.as_deref(), Some("if-1"));
        assert!(updated.auto_scan_enabled);
        // Campos no presentes conservan su valor.
        assert_eq!(updated.sidebar_width, 260);

        let reloaded = load_settings(&conn).expect("releer");
        assert_eq!(reloaded, updated);

        let cleared = apply_settings_patch(&conn, &json!({ "activeInterfaceId": null }))
            .expect("limpiar interfaz");
        assert!(cleared.active_interface_id.is_none());
    }

    #[test]
    fn rechaza_valores_invalidos() {
        let conn = open_in_memory().expect("db en memoria");
        assert!(apply_settings_patch(&conn, &json!({ "theme": "neon" })).is_err());
        assert!(apply_settings_patch(&conn, &json!({ "offlineGraceScans": 0 })).is_err());
        assert!(apply_settings_patch(&conn, &json!({ "autoScanEnabled": "yes" })).is_err());
        assert!(apply_settings_patch(&conn, &json!(["no-objeto"])).is_err());
    }
}
