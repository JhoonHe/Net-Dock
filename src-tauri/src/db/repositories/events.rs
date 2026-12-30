//! Repositorio SQLite de `device_events` (historial de eventos/alertas).

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

/// Evento persistido en la tabla `device_events` (SPEC.md §4.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEvent {
    pub id: i64,
    pub mac_address: String,
    pub event_type: String,
    pub details: Option<String>,
    pub acknowledged: bool,
    pub created_at: String,
}

const EVENT_COLUMNS: &str =
    "id, mac_address, event_type, details, acknowledged, created_at";

fn map_event(row: &Row<'_>) -> rusqlite::Result<DeviceEvent> {
    Ok(DeviceEvent {
        id: row.get("id")?,
        mac_address: row.get("mac_address")?,
        event_type: row.get("event_type")?,
        details: row.get("details")?,
        acknowledged: row.get("acknowledged")?,
        created_at: row.get("created_at")?,
    })
}

/// Inserta un evento no reconocido y devuelve su `id`.
pub fn insert(
    conn: &Connection,
    mac_address: &str,
    event_type: &str,
    details: Option<&str>,
    created_at: &str,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO device_events (mac_address, event_type, details, acknowledged, created_at)
         VALUES (?1, ?2, ?3, 0, ?4)",
        params![mac_address, event_type, details, created_at],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Busca un evento por su identificador.
pub fn get_by_id(conn: &Connection, id: i64) -> rusqlite::Result<Option<DeviceEvent>> {
    let sql = format!("SELECT {EVENT_COLUMNS} FROM device_events WHERE id = ?1");
    conn.query_row(&sql, params![id], map_event).optional()
}

/// Lista todos los eventos, más recientes primero.
pub fn list_all(conn: &Connection) -> rusqlite::Result<Vec<DeviceEvent>> {
    let sql = format!(
        "SELECT {EVENT_COLUMNS} FROM device_events ORDER BY created_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_event)?;
    rows.collect()
}

/// Marca un evento como reconocido (`acknowledged = 1`).
///
/// Devuelve `true` si se actualizó una fila.
pub fn acknowledge(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    let affected = conn.execute(
        "UPDATE device_events SET acknowledged = 1 WHERE id = ?1",
        params![id],
    )?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use crate::db::repositories::devices;

    fn seed_device(conn: &Connection, mac: &str) {
        let device = devices::Device {
            mac_address: mac.to_string(),
            custom_name: None,
            hostname: None,
            last_ip: "192.168.1.30".to_string(),
            vendor: None,
            device_type: "unknown".to_string(),
            status: "online".to_string(),
            is_gateway: false,
            is_local: false,
            is_trusted: false,
            missed_scans: 0,
            notes: None,
            first_seen: "2026-12-30T10:00:00Z".to_string(),
            last_seen: "2026-12-30T10:00:00Z".to_string(),
        };
        devices::insert(conn, &device).expect("insertar device semilla");
    }

    #[test]
    fn crud_basico_de_events_y_cascada() {
        let conn = open_in_memory().expect("db en memoria");
        let mac = "AA:BB:CC:DD:EE:10";
        seed_device(&conn, mac);

        let first_id = insert(
            &conn,
            mac,
            "new_device",
            Some("{\"ip\":\"192.168.1.30\"}"),
            "2026-12-30T10:00:01Z",
        )
        .expect("insertar evento 1");
        let second_id = insert(
            &conn,
            mac,
            "ip_changed",
            None,
            "2026-12-30T10:05:00Z",
        )
        .expect("insertar evento 2");

        assert!(first_id < second_id);
        let first = get_by_id(&conn, first_id).unwrap().expect("evento 1");
        assert_eq!(first.mac_address, mac);
        assert_eq!(first.event_type, "new_device");
        assert!(!first.acknowledged);

        let all = list_all(&conn).expect("listar eventos");
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].id, second_id, "más reciente primero");

        assert!(acknowledge(&conn, first_id).expect("reconocer"));
        assert!(get_by_id(&conn, first_id).unwrap().unwrap().acknowledged);
        assert!(!acknowledge(&conn, 9999).expect("reconocer inexistente"));

        // Borrar el dispositivo elimina sus eventos por ON DELETE CASCADE.
        assert!(devices::delete(&conn, mac).expect("eliminar device"));
        assert!(list_all(&conn).expect("listar tras cascada").is_empty());
    }

    #[test]
    fn insert_evento_para_mac_inexistente_falla_por_fk() {
        let conn = open_in_memory().expect("db en memoria");
        let result = insert(
            &conn,
            "FF:FF:FF:FF:FF:FF",
            "new_device",
            None,
            "2026-12-30T10:00:00Z",
        );
        assert!(result.is_err(), "FK debe rechazar MAC inexistente");
    }
}
