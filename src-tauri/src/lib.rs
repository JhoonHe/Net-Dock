//! Bootstrap de NetDock: construye la aplicación Tauri v2 y su estado compartido.
//!
//! Los comandos IPC y motores de red/SQLite se incorporan en las fases 2–4.

pub mod commands;
pub mod network;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::network::list_interfaces,
            commands::network::scan_network
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar NetDock");
}
