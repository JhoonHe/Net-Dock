//! Repositorio SQLite de `devices` (inventario por MAC).

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

/// Dispositivo persistido en la tabla `devices` (SPEC.md §4.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub mac_address: String,
    pub custom_name: Option<String>,
    pub hostname: Option<String>,
    pub last_ip: String,
    pub vendor: Option<String>,
    pub device_type: String,
    pub status: String,
    pub is_gateway: bool,
    pub is_local: bool,
    pub is_trusted: bool,
    pub missed_scans: i64,
    pub notes: Option<String>,
    pub first_seen: String,
    pub last_seen: String,
}

const DEVICE_COLUMNS: &str = "mac_address, custom_name, hostname, last_ip, vendor, \
    device_type, status, is_gateway, is_local, is_trusted, missed_scans, notes, \
    first_seen, last_seen";

fn map_device(row: &Row<'_>) -> rusqlite::Result<Device> {
    Ok(Device {
        mac_address: row.get("mac_address")?,
        custom_name: row.get("custom_name")?,
        hostname: row.get("hostname")?,
        last_ip: row.get("last_ip")?,
        vendor: row.get("vendor")?,
        device_type: row.get("device_type")?,
        status: row.get("status")?,
        is_gateway: row.get("is_gateway")?,
        is_local: row.get("is_local")?,
        is_trusted: row.get("is_trusted")?,
        missed_scans: row.get("missed_scans")?,
        notes: row.get("notes")?,
        first_seen: row.get("first_seen")?,
        last_seen: row.get("last_seen")?,
    })
}

/// Inserta un dispositivo nuevo identificado por su MAC.
pub fn insert(conn: &Connection, device: &Device) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO devices (
            mac_address, custom_name, hostname, last_ip, vendor, device_type, status,
            is_gateway, is_local, is_trusted, missed_scans, notes, first_seen, last_seen
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            device.mac_address,
            device.custom_name,
            device.hostname,
            device.last_ip,
            device.vendor,
            device.device_type,
            device.status,
            device.is_gateway,
            device.is_local,
            device.is_trusted,
            device.missed_scans,
            device.notes,
            device.first_seen,
            device.last_seen,
        ],
    )?;
    Ok(())
}

/// Busca un dispositivo por su dirección MAC canónica.
pub fn get_by_mac(conn: &Connection, mac_address: &str) -> rusqlite::Result<Option<Device>> {
    let sql = format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE mac_address = ?1");
    conn.query_row(&sql, params![mac_address], map_device)
        .optional()
}

/// Lista todos los dispositivos ordenados por última observación descendente.
pub fn list_all(conn: &Connection) -> rusqlite::Result<Vec<Device>> {
    let sql = format!("SELECT {DEVICE_COLUMNS} FROM devices ORDER BY last_seen DESC, mac_address ASC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_device)?;
    rows.collect()
}

/// Actualiza todos los campos mutables de un dispositivo existente por MAC.
///
/// Devuelve `true` si se actualizó una fila.
pub fn update(conn: &Connection, device: &Device) -> rusqlite::Result<bool> {
    let affected = conn.execute(
        "UPDATE devices SET
            custom_name = ?2,
            hostname = ?3,
            last_ip = ?4,
            vendor = ?5,
            device_type = ?6,
            status = ?7,
            is_gateway = ?8,
            is_local = ?9,
            is_trusted = ?10,
            missed_scans = ?11,
            notes = ?12,
            first_seen = ?13,
            last_seen = ?14
         WHERE mac_address = ?1",
        params![
            device.mac_address,
            device.custom_name,
            device.hostname,
            device.last_ip,
            device.vendor,
            device.device_type,
            device.status,
            device.is_gateway,
            device.is_local,
            device.is_trusted,
            device.missed_scans,
            device.notes,
            device.first_seen,
            device.last_seen,
        ],
    )?;
    Ok(affected > 0)
}

/// Elimina un dispositivo por MAC (los eventos asociados caen por FK CASCADE).
///
/// Devuelve `true` si se eliminó una fila.
pub fn delete(conn: &Connection, mac_address: &str) -> rusqlite::Result<bool> {
    let affected = conn.execute(
        "DELETE FROM devices WHERE mac_address = ?1",
        params![mac_address],
    )?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn sample_device(mac: &str) -> Device {
        Device {
            mac_address: mac.to_string(),
            custom_name: Some("PC de prueba".to_string()),
            hostname: Some("pc-prueba".to_string()),
            last_ip: "192.168.1.20".to_string(),
            vendor: Some("Fabricante".to_string()),
            device_type: "pc".to_string(),
            status: "online".to_string(),
            is_gateway: false,
            is_local: false,
            is_trusted: true,
            missed_scans: 0,
            notes: Some("nota inicial".to_string()),
            first_seen: "2026-12-30T10:00:00Z".to_string(),
            last_seen: "2026-12-30T10:00:00Z".to_string(),
        }
    }

    #[test]
    fn crud_basico_de_devices_por_mac() {
        let conn = open_in_memory().expect("db en memoria");
        let mut device = sample_device("AA:BB:CC:DD:EE:01");

        insert(&conn, &device).expect("insertar");
        assert_eq!(get_by_mac(&conn, &device.mac_address).unwrap(), Some(device.clone()));
        assert!(get_by_mac(&conn, "00:00:00:00:00:00").unwrap().is_none());

        device.custom_name = Some("Alias editado".to_string());
        device.device_type = "laptop".to_string();
        device.is_trusted = false;
        device.notes = None;
        device.status = "offline".to_string();
        device.missed_scans = 2;
        device.last_seen = "2026-12-30T10:05:00Z".to_string();

        assert!(update(&conn, &device).expect("actualizar"));
        assert_eq!(get_by_mac(&conn, &device.mac_address).unwrap(), Some(device.clone()));

        let other = sample_device("AA:BB:CC:DD:EE:02");
        insert(&conn, &other).expect("insertar segundo");
        let all = list_all(&conn).expect("listar");
        assert_eq!(all.len(), 2);

        assert!(delete(&conn, &device.mac_address).expect("eliminar"));
        assert!(get_by_mac(&conn, &device.mac_address).unwrap().is_none());
        assert!(!delete(&conn, &device.mac_address).expect("eliminar inexistente"));
        assert_eq!(list_all(&conn).expect("listar restantes").len(), 1);
    }

    #[test]
    fn insert_duplicado_por_mac_falla() {
        let conn = open_in_memory().expect("db en memoria");
        let device = sample_device("AA:BB:CC:DD:EE:03");
        insert(&conn, &device).expect("primer insert");
        assert!(insert(&conn, &device).is_err(), "MAC duplicada debe fallar");
    }
}
