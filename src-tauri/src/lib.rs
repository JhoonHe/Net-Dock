//! Bootstrap de NetDock: construye la aplicación Tauri v2 y su estado compartido.
//!
//! Los comandos IPC y motores de red se incorporan en las fases 2–4.

use tauri::Manager;

pub mod commands {
    pub mod devices;
    pub mod events;
    pub mod network;
    pub mod settings;
}
pub mod db;
pub mod network;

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
            commands::settings::update_settings
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar NetDock");
}
