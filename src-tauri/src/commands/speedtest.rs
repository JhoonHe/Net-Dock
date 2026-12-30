//! Comandos IPC del speedtest (`run_speedtest`, `cancel_speedtest` y
//! `get_speedtest_history`) conforme a SPEC.md §3.2 y §4.3.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;

use crate::db::repositories::speedtest as speedtest_repo;
use crate::db::repositories::speedtest::{NewSpeedtestResult, SpeedtestResult};
use crate::db::Database;
use crate::network::speedtest::{
    CloudflareProvider, SpeedtestError, SpeedtestProgress, SpeedtestProvider,
};

/// Payload de `speedtest:complete` (`SPEC.md` §3.2).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SpeedtestCompletePayload {
    result: SpeedtestResult,
}

struct ActiveSpeedtest {
    generation: u64,
    token: CancellationToken,
}

static ACTIVE_SPEEDTEST: OnceLock<Mutex<Option<ActiveSpeedtest>>> = OnceLock::new();
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

fn active_speedtest_slot() -> &'static Mutex<Option<ActiveSpeedtest>> {
    ACTIVE_SPEEDTEST.get_or_init(|| Mutex::new(None))
}

/// Guardia RAII que garantiza una única prueba simultánea y limpia el estado al salir.
struct SpeedtestGuard {
    generation: u64,
}

impl Drop for SpeedtestGuard {
    fn drop(&mut self) {
        let mut slot = active_speedtest_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if slot
            .as_ref()
            .is_some_and(|active| active.generation == self.generation)
        {
            *slot = None;
        }
    }
}

fn try_acquire_speedtest() -> Result<(SpeedtestGuard, CancellationToken), String> {
    let mut slot = active_speedtest_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if slot.is_some() {
        return Err("Ya hay una prueba de velocidad en curso.".to_string());
    }
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
    let token = CancellationToken::new();
    *slot = Some(ActiveSpeedtest {
        generation,
        token: token.clone(),
    });
    Ok((SpeedtestGuard { generation }, token))
}

fn cancel_active_speedtest() -> bool {
    let slot = active_speedtest_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(active) = slot.as_ref() {
        active.token.cancel();
        true
    } else {
        false
    }
}

/// Inicia una prueba de velocidad, emite progreso y persiste el resultado.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `run_speedtest({ provider?: string }) -> SpeedtestResult`.
#[tauri::command]
pub async fn run_speedtest(
    app: AppHandle,
    state: State<'_, Database>,
    provider: Option<String>,
) -> Result<SpeedtestResult, String> {
    let provider_name = provider
        .unwrap_or_else(|| "cloudflare".to_string())
        .trim()
        .to_lowercase();
    if provider_name != "cloudflare" {
        return Err(format!(
            "Proveedor de speedtest no soportado: {provider_name}"
        ));
    }

    let (_guard, token) = try_acquire_speedtest()?;
    let cloudflare = CloudflareProvider::with_default_config()
        .map_err(|error| format!("no se pudo inicializar el proveedor Cloudflare: {error}"))?;

    let app_for_progress = app.clone();
    let on_progress = move |progress: SpeedtestProgress| {
        let _ = app_for_progress.emit("speedtest:progress", progress);
    };

    let measurement = cloudflare.run(&token, &on_progress).await.map_err(|error| {
        match error {
            SpeedtestError::Cancelled => "Prueba de velocidad cancelada.".to_string(),
            other => format!("No se pudo completar la prueba de velocidad: {other}"),
        }
    })?;

    // Solo se persiste un resultado completo; una cancelación nunca llega aquí.
    let result = {
        let conn = state.lock();
        let created_at = speedtest_repo::utc_now(&conn)
            .map_err(|error| format!("no se pudo obtener la marca de tiempo: {error}"))?;
        let entry = NewSpeedtestResult {
            download_mbps: measurement.download_mbps,
            upload_mbps: measurement.upload_mbps,
            ping_ms: measurement.ping_ms,
            jitter_ms: measurement.jitter_ms,
            packet_loss_pct: measurement.packet_loss_pct,
            server_name: measurement.server_name,
            server_location: measurement.server_location,
            isp: measurement.isp,
            provider: measurement.provider,
            created_at,
        };
        speedtest_repo::insert(&conn, &entry)
            .map_err(|error| format!("no se pudo guardar el resultado del speedtest: {error}"))?
    };

    let _ = app.emit(
        "speedtest:complete",
        SpeedtestCompletePayload {
            result: result.clone(),
        },
    );
    Ok(result)
}

/// Solicita la cancelación cooperativa de la prueba de velocidad en curso.
///
/// Contrato IPC (`SPEC.md` §3.2): `cancel_speedtest() -> void`.
#[tauri::command]
pub fn cancel_speedtest() -> Result<(), String> {
    cancel_active_speedtest();
    Ok(())
}

/// Devuelve el historial de resultados para gráficas y tabla.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `get_speedtest_history({ range?: "7d" | "30d" | "all" }) -> SpeedtestResult[]`.
#[tauri::command]
pub fn get_speedtest_history(
    state: State<'_, Database>,
    range: Option<String>,
) -> Result<Vec<SpeedtestResult>, String> {
    let range = range.unwrap_or_else(|| "all".to_string());
    if !matches!(range.as_str(), "7d" | "30d" | "all") {
        return Err(format!("Rango de historial inválido: {range}"));
    }

    let conn = state.lock();
    speedtest_repo::list_by_range(&conn, &range)
        .map_err(|error| format!("no se pudo leer el historial de speedtest: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guardia_impide_pruebas_simultaneas_y_cancela_la_activa() {
        let (first_guard, first_token) = try_acquire_speedtest().expect("primera prueba");
        assert!(
            try_acquire_speedtest().is_err(),
            "no debe permitir una segunda prueba simultánea"
        );

        assert!(cancel_active_speedtest());
        assert!(first_token.is_cancelled());

        drop(first_guard);
        assert!(!cancel_active_speedtest());

        let (second_guard, second_token) = try_acquire_speedtest().expect("prueba tras liberar");
        assert!(!second_token.is_cancelled(), "el token nuevo no debe heredar cancelación");
        drop(second_guard);
    }
}
