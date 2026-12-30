//! Bootstrap de NetDock: construye la aplicación Tauri v2 y su estado compartido.
//!
//! Los comandos IPC y motores de red se incorporan en las fases 2–4.

use tauri::Manager;

pub mod commands {
    pub mod devices;
    pub mod events;
    pub mod latency;
    pub mod network;
    pub mod settings;
    pub mod speedtest;
}
pub mod db;
pub mod network;

/// Inicia el hilo de fondo del auto-escaneo periódico.
///
/// El hilo lee `app_settings` desde SQLite en cada ciclo, respeta el lock
/// único de escaneo de `scan_network` y se reprograma cuando `update_settings`
/// notifica un cambio de ajustes.
fn start_auto_scan_worker(app: tauri::AppHandle) {
    let app_for_config = app.clone();
    let load_config = move || {
        let state = app_for_config.state::<db::Database>();
        let conn = state.lock();
        let settings = commands::settings::load_settings(&conn).unwrap_or_default();
        network::AutoScanConfig::new(
            settings.auto_scan_enabled,
            settings.auto_scan_interval_minutes,
        )
    };

    let run_scan = move || {
        let app_handle = app.clone();
        tauri::async_runtime::block_on(async move {
            let state = app_handle.state::<db::Database>();
            let interface_id = {
                let conn = state.lock();
                commands::settings::load_settings(&conn)
                    .ok()
                    .and_then(|settings| settings.active_interface_id)
            };
            if let Err(error) =
                commands::network::scan_network(app_handle.clone(), state, interface_id).await
            {
                eprintln!("[NetDock] auto-escaneo omitido: {error}");
            }
        });
    };

    network::spawn_auto_scan_worker(load_config, run_scan);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir().map_err(|error| {
                format!("no se pudo resolver app_data_dir para NetDock: {error}")
            })?;
            let database = db::init_database(&app_data_dir).map_err(|error| {
                format!("no se pudo inicializar netdock.db: {error}")
            })?;
            app.manage(database);
            start_auto_scan_worker(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::network::list_interfaces,
            commands::network::scan_network,
            commands::devices::get_devices,
            commands::devices::update_device,
            commands::devices::set_device_trusted,
            commands::devices::delete_device,
            commands::events::get_device_events,
            commands::events::acknowledge_alerts,
            commands::settings::get_settings,
            commands::settings::update_settings,
            commands::speedtest::run_speedtest,
            commands::speedtest::cancel_speedtest,
            commands::speedtest::get_speedtest_history,
            commands::latency::start_latency_monitor,
            commands::latency::stop_latency_monitor,
            commands::latency::get_latency_history
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar NetDock");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repositories::{
        devices as devices_repo, events as events_repo, settings as settings_repo,
    };
    use crate::db::open_in_memory;
    use serde_json::json;

    #[test]
    fn sqlite_en_memoria_migraciones_idempotentes_y_crud_de_ajustes() {
        let conn = open_in_memory().expect("db en memoria");
        db::apply_migrations(&conn).expect("migraciones repetidas");

        for table in [
            "devices",
            "device_events",
            "speedtest_results",
            "latency_samples",
            "app_settings",
        ] {
            let count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [table],
                    |row| row.get(0),
                )
                .expect("consultar sqlite_master");
            assert_eq!(count, 1, "falta tabla {table}");
        }

        let updated = commands::settings::apply_settings_patch(
            &conn,
            &json!({
                "theme": "light",
                "offlineGraceScans": 4,
                "autoScanEnabled": true,
                "autoScanIntervalMinutes": 15,
                "includeVirtualAdapters": true
            }),
        )
        .expect("aplicar ajustes");
        assert_eq!(updated.theme, "light");
        assert_eq!(updated.offline_grace_scans, 4);
        assert!(updated.auto_scan_enabled);
        assert_eq!(updated.auto_scan_interval_minutes, 15);
        assert!(updated.include_virtual_adapters);

        let reloaded = commands::settings::load_settings(&conn).expect("releer ajustes");
        assert_eq!(reloaded, updated);
        assert_eq!(
            settings_repo::get_json::<String>(&conn, "theme").expect("leer theme"),
            Some("light".to_string())
        );
    }

    #[test]
    fn sqlite_en_memoria_crud_merge_histeresis_y_eventos() {
        let conn = open_in_memory().expect("db en memoria");
        let mac = "AA:BB:CC:DD:EE:50";

        // Alta inicial mediante merge: nuevo equipo no confiable.
        let first_scan = vec![devices_repo::ScanDevice {
            mac_address: mac.to_string(),
            ip: "192.168.1.50".to_string(),
            vendor: Some("TP-Link".to_string()),
            is_gateway: false,
            is_local: false,
        }];
        let stats = devices_repo::merge_scan(
            &conn,
            &first_scan,
            "2026-12-30T10:00:00Z",
            2,
        )
        .expect("merge inicial");
        assert_eq!(stats.inserted, 1);

        let created = devices_repo::get_by_mac(&conn, mac)
            .expect("leer device")
            .expect("device creado");
        assert_eq!(created.status, "online");
        assert!(!created.is_trusted);
        assert_eq!(created.missed_scans, 0);

        // CRUD: metadatos editables y lista blanca.
        let mut edited = created.clone();
        edited.custom_name = Some("Equipo de prueba".to_string());
        edited.device_type = "laptop".to_string();
        edited.notes = Some("nota".to_string());
        assert!(devices_repo::update(&conn, &edited).expect("actualizar device"));
        assert!(devices_repo::set_trusted(&conn, mac, true)
            .expect("marcar confiable")
            .expect("device existente")
            .is_trusted);
        assert_eq!(
            devices_repo::list_filtered(&conn, Some("online"), Some(true), Some("prueba"))
                .expect("filtrar devices")
                .len(),
            1
        );

        // Evento new_device + reconocimiento de alertas.
        let event_id = events_repo::insert(
            &conn,
            mac,
            "new_device",
            Some("{\"ip\":\"192.168.1.50\"}"),
            "2026-12-30T10:00:01Z",
        )
        .expect("registrar new_device");
        assert_eq!(events_repo::count_unacknowledged(&conn).unwrap(), 1);
        assert_eq!(events_repo::acknowledge_ids(&conn, &[event_id]).unwrap(), 1);
        assert_eq!(events_repo::count_unacknowledged(&conn).unwrap(), 0);

        // Segundo escaneo con nueva IP: registra ip_changed y preserva metadatos.
        let second_scan = vec![devices_repo::ScanDevice {
            mac_address: mac.to_string(),
            ip: "192.168.1.99".to_string(),
            vendor: Some("Otro".to_string()),
            is_gateway: false,
            is_local: false,
        }];
        devices_repo::merge_scan(&conn, &second_scan, "2026-12-30T10:05:00Z", 2)
            .expect("merge con cambio de IP");
        let after_ip_change = devices_repo::get_by_mac(&conn, mac).unwrap().unwrap();
        assert_eq!(after_ip_change.last_ip, "192.168.1.99");
        assert_eq!(after_ip_change.custom_name.as_deref(), Some("Equipo de prueba"));
        assert_eq!(after_ip_change.device_type, "laptop");
        assert_eq!(after_ip_change.notes.as_deref(), Some("nota"));
        assert!(after_ip_change.is_trusted);

        // Histéresis: primera ausencia sigue online; segunda pasa a offline.
        devices_repo::merge_scan(&conn, &[], "2026-12-30T10:10:00Z", 2)
            .expect("primera ausencia");
        let after_first_miss = devices_repo::get_by_mac(&conn, mac).unwrap().unwrap();
        assert_eq!(after_first_miss.status, "online");
        assert_eq!(after_first_miss.missed_scans, 1);

        devices_repo::merge_scan(&conn, &[], "2026-12-30T10:15:00Z", 2)
            .expect("segunda ausencia");
        let after_second_miss = devices_repo::get_by_mac(&conn, mac).unwrap().unwrap();
        assert_eq!(after_second_miss.status, "offline");
        assert_eq!(after_second_miss.missed_scans, 2);

        // Vuelve a aparecer: came_online y missed_scans a cero.
        devices_repo::merge_scan(&conn, &second_scan, "2026-12-30T10:20:00Z", 2)
            .expect("reaparición");
        let back_online = devices_repo::get_by_mac(&conn, mac).unwrap().unwrap();
        assert_eq!(back_online.status, "online");
        assert_eq!(back_online.missed_scans, 0);

        let event_types: Vec<String> = events_repo::list_all(&conn)
            .expect("listar eventos")
            .into_iter()
            .map(|event| event.event_type)
            .collect();
        for expected in ["new_device", "ip_changed", "went_offline", "came_online"] {
            assert!(
                event_types.iter().any(|kind| kind == expected),
                "falta evento {expected} en {event_types:?}"
            );
        }

        // Eliminar el dispositivo borra en cascada sus eventos.
        assert!(devices_repo::delete(&conn, mac).expect("eliminar device"));
        assert!(events_repo::list_all(&conn).expect("eventos").is_empty());
    }
}
