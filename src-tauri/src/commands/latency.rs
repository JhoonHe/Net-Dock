//! Comandos IPC del monitor de latencia (`start_latency_monitor`,
//! `stop_latency_monitor` y `get_latency_history`) conforme a SPEC.md §3.2 y §4.4.

use std::net::Ipv4Addr;
use std::sync::{Arc, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;

use crate::commands::settings::{load_settings, AppSettings};
use crate::db::repositories::latency as latency_repo;
use crate::db::repositories::latency::{LatencySample, NewLatencySample};
use crate::db::Database;
use crate::network::latency::{
    clamp_retention_hours, detect_default_gateway, run_latency_loop, IcmpPinger, LatencyConfig,
    LatencyCycle, LatencyPinger, LatencyTickStats, DEFAULT_CONSECUTIVE_TIMEOUTS,
    DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_WAN_IP, DEFAULT_WINDOW_SIZE,
};

/// Payload de `latency:tick` (`SPEC.md` §3.2).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct LatencyTickPayload {
    gateway: LatencySample,
    wan: LatencySample,
    stats: LatencyTickStats,
}

struct ActiveLatencyMonitor {
    token: CancellationToken,
    handle: tokio::task::JoinHandle<()>,
}

static ACTIVE_LATENCY_MONITOR: OnceLock<AsyncMutex<Option<ActiveLatencyMonitor>>> = OnceLock::new();

fn monitor_slot() -> &'static AsyncMutex<Option<ActiveLatencyMonitor>> {
    ACTIVE_LATENCY_MONITOR.get_or_init(|| AsyncMutex::new(None))
}

fn build_config(
    interval_ms: Option<i64>,
    gateway_ip: Option<String>,
    settings: &AppSettings,
) -> Result<LatencyConfig, String> {
    let interval_ms = match interval_ms {
        Some(value) if value >= 1 => value as u64,
        Some(_) => return Err("intervalMs debe ser al menos 1".to_string()),
        None => settings.latency_interval_ms.max(1) as u64,
    };

    let gateway_ip = match gateway_ip
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    {
        Some(raw) => raw
            .parse::<Ipv4Addr>()
            .map_err(|_| format!("gatewayIp inválido: {raw}"))?,
        None => detect_default_gateway().ok_or_else(|| {
            "No se pudo detectar el gateway local; especifica gatewayIp.".to_string()
        })?,
    };

    let probe_timeout_ms = u32::try_from(interval_ms)
        .unwrap_or(u32::MAX)
        .clamp(100, DEFAULT_PROBE_TIMEOUT_MS);

    Ok(LatencyConfig {
        interval_ms,
        gateway_ip,
        wan_ip: DEFAULT_WAN_IP,
        gateway_threshold_ms: settings.latency_gateway_threshold_ms.max(1) as f64,
        wan_threshold_ms: settings.latency_wan_threshold_ms.max(1) as f64,
        retention_hours: clamp_retention_hours(settings.latency_retention_hours),
        window_size: DEFAULT_WINDOW_SIZE,
        probe_timeout_ms,
        consecutive_timeouts: DEFAULT_CONSECUTIVE_TIMEOUTS,
    })
}

fn persist_and_emit(
    app: &AppHandle,
    cycle: LatencyCycle,
    retention_hours: i64,
) -> Result<(), String> {
    let state = app.state::<Database>();
    let (gateway, wan) = {
        let conn = state.lock();
        let recorded_at = latency_repo::utc_now(&conn)
            .map_err(|error| format!("no se pudo obtener la marca de tiempo: {error}"))?;

        let gateway = latency_repo::insert(
            &conn,
            &NewLatencySample {
                target: cycle.gateway.target.as_str().to_string(),
                target_ip: cycle.gateway.target_ip.to_string(),
                rtt_ms: cycle.gateway.rtt_ms,
                success: cycle.gateway.success,
                recorded_at: recorded_at.clone(),
            },
        )
        .map_err(|error| format!("no se pudo guardar la muestra del gateway: {error}"))?;

        let wan = latency_repo::insert(
            &conn,
            &NewLatencySample {
                target: cycle.wan.target.as_str().to_string(),
                target_ip: cycle.wan.target_ip.to_string(),
                rtt_ms: cycle.wan.rtt_ms,
                success: cycle.wan.success,
                recorded_at,
            },
        )
        .map_err(|error| format!("no se pudo guardar la muestra WAN: {error}"))?;

        latency_repo::purge_older_than_hours(&conn, retention_hours)
            .map_err(|error| format!("no se pudo purgar el historial de latencia: {error}"))?;

        (gateway, wan)
    };

    let _ = app.emit(
        "latency:tick",
        LatencyTickPayload {
            gateway,
            wan,
            stats: cycle.stats,
        },
    );
    for alert in cycle.alerts {
        let _ = app.emit("latency:alert", alert);
    }

    Ok(())
}

/// Arranca (o reinicia limpiamente) el monitor paralelo gateway + WAN.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `start_latency_monitor({ intervalMs?: number, gatewayIp?: string }) -> void`.
#[tauri::command]
pub async fn start_latency_monitor(
    app: AppHandle,
    state: State<'_, Database>,
    interval_ms: Option<i64>,
    gateway_ip: Option<String>,
) -> Result<(), String> {
    let settings = {
        let conn = state.lock();
        load_settings(&conn)
            .map_err(|error| format!("no se pudo leer la configuración: {error}"))?
    };
    let config = build_config(interval_ms, gateway_ip, &settings)?;
    let retention_hours = config.effective_retention_hours();

    let mut slot = monitor_slot().lock().await;
    if let Some(active) = slot.take() {
        active.token.cancel();
        let _ = active.handle.await;
    }

    let token = CancellationToken::new();
    let worker_token = token.clone();
    let app_handle = app.clone();
    let pinger: Arc<dyn LatencyPinger> = Arc::new(IcmpPinger);
    let handle = tokio::spawn(async move {
        run_latency_loop(config, worker_token, pinger, move |cycle| {
            if let Err(error) = persist_and_emit(&app_handle, cycle, retention_hours) {
                eprintln!("[NetDock] ciclo de latencia no persistido: {error}");
            }
        })
        .await;
    });

    *slot = Some(ActiveLatencyMonitor { token, handle });
    Ok(())
}

/// Detiene el monitor de latencia y espera a que finalice su tarea.
///
/// Contrato IPC (`SPEC.md` §3.2): `stop_latency_monitor() -> void`.
#[tauri::command]
pub async fn stop_latency_monitor() -> Result<(), String> {
    let mut slot = monitor_slot().lock().await;
    if let Some(active) = slot.take() {
        active.token.cancel();
        let _ = active.handle.await;
    }
    Ok(())
}

/// Recupera muestras recientes de latencia desde SQLite.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `get_latency_history({ target?: "gateway" | "wan", windowMinutes?: number }) -> LatencySample[]`.
#[tauri::command]
pub fn get_latency_history(
    state: State<'_, Database>,
    target: Option<String>,
    window_minutes: Option<i64>,
) -> Result<Vec<LatencySample>, String> {
    if let Some(ref value) = target {
        if !matches!(value.as_str(), "gateway" | "wan") {
            return Err(format!("Objetivo de latencia inválido: {value}"));
        }
    }
    if let Some(minutes) = window_minutes {
        if minutes < 1 {
            return Err("windowMinutes debe ser al menos 1".to_string());
        }
    }

    let conn = state.lock();
    latency_repo::list_recent(&conn, target.as_deref(), window_minutes)
        .map_err(|error| format!("no se pudo leer el historial de latencia: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::latency::{
        DEFAULT_GATEWAY_THRESHOLD_MS, DEFAULT_RETENTION_HOURS, DEFAULT_WAN_THRESHOLD_MS,
    };

    #[test]
    fn construye_config_con_defaults_de_ajustes_y_gateway_manual() {
        let settings = AppSettings::default();
        let config = build_config(Some(500), Some(" 192.168.1.254 ".to_string()), &settings)
            .expect("config válida");
        assert_eq!(config.interval_ms, 500);
        assert_eq!(config.gateway_ip, Ipv4Addr::new(192, 168, 1, 254));
        assert_eq!(config.wan_ip, DEFAULT_WAN_IP);
        assert_eq!(config.gateway_threshold_ms, DEFAULT_GATEWAY_THRESHOLD_MS);
        assert_eq!(config.wan_threshold_ms, DEFAULT_WAN_THRESHOLD_MS);
        assert_eq!(config.retention_hours, DEFAULT_RETENTION_HOURS);
        assert_eq!(config.probe_timeout_ms, 500);

        let from_settings = build_config(None, Some("10.0.0.1".to_string()), &settings)
            .expect("config desde ajustes");
        assert_eq!(from_settings.interval_ms, 1000);
    }

    #[test]
    fn rechaza_intervalo_y_gateway_invalidos() {
        let settings = AppSettings::default();
        assert!(build_config(Some(0), Some("192.168.1.1".to_string()), &settings).is_err());
        assert!(build_config(Some(1000), Some("no-es-ip".to_string()), &settings).is_err());
    }

    #[test]
    fn acota_retencion_al_rango_configurado() {
        let mut settings = AppSettings::default();
        settings.latency_retention_hours = 2;
        let config =
            build_config(Some(1000), Some("192.168.1.1".to_string()), &settings).unwrap();
        assert_eq!(config.retention_hours, 24);

        settings.latency_retention_hours = 500;
        let config =
            build_config(Some(1000), Some("192.168.1.1".to_string()), &settings).unwrap();
        assert_eq!(config.retention_hours, 168);
        assert_eq!(config.effective_retention_hours(), 168);
    }
}
