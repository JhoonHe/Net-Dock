//! Repositorio SQLite de `devices` (inventario por MAC).

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

use crate::db::repositories::events;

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

/// Lista dispositivos aplicando filtros opcionales de estado, confianza y búsqueda.
pub fn list_filtered(
    conn: &Connection,
    status: Option<&str>,
    is_trusted: Option<bool>,
    search: Option<&str>,
) -> rusqlite::Result<Vec<Device>> {
    let search_pattern = search
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{}%", value.to_lowercase()));
    let trusted = is_trusted.map(|value| if value { 1_i64 } else { 0_i64 });

    let sql = format!(
        "SELECT {DEVICE_COLUMNS} FROM devices
         WHERE (?1 IS NULL OR status = ?1)
           AND (?2 IS NULL OR is_trusted = ?2)
           AND (
                ?3 IS NULL
                OR lower(mac_address) LIKE ?3
                OR lower(COALESCE(custom_name, '')) LIKE ?3
                OR lower(COALESCE(hostname, '')) LIKE ?3
                OR lower(last_ip) LIKE ?3
                OR lower(COALESCE(vendor, '')) LIKE ?3
           )
         ORDER BY last_seen DESC, mac_address ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        params![status, trusted, search_pattern],
        map_device,
    )?;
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

/// Marca o desmarca un dispositivo como confiable por MAC.
///
/// Devuelve el dispositivo actualizado o `None` si la MAC no existe.
pub fn set_trusted(
    conn: &Connection,
    mac_address: &str,
    is_trusted: bool,
) -> rusqlite::Result<Option<Device>> {
    let Some(mut device) = get_by_mac(conn, mac_address)? else {
        return Ok(None);
    };
    device.is_trusted = is_trusted;
    update(conn, &device)?;
    Ok(Some(device))
}

/// Devuelve la marca de tiempo UTC actual en formato ISO-8601.
pub fn utc_now(conn: &Connection) -> rusqlite::Result<String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", [], |row| {
        row.get(0)
    })
}

/// Dispositivo observado en un escaneo de red, listo para el merge por MAC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanDevice {
    pub mac_address: String,
    pub ip: String,
    pub vendor: Option<String>,
    pub is_gateway: bool,
    pub is_local: bool,
}

/// Resultado del merge de un escaneo sobre el inventario existente.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MergeStats {
    pub inserted: usize,
    pub updated: usize,
    pub events_recorded: usize,
    pub offline_marked: usize,
}

/// Aplica el merge de un escaneo sobre `devices` respetando la histéresis offline.
///
/// - Los equipos presentes pasan a `online`, `missed_scans = 0`, actualizan
///   `last_seen`, `last_ip`, `vendor` (solo si antes era nulo) y registran
///   `came_online` / `ip_changed` cuando corresponde.
/// - Los equipos ausentes incrementan `missed_scans` y solo pasan a `offline`
///   (con evento `went_offline`) al alcanzar `offline_grace_scans`.
/// - Los equipos nuevos se insertan con `is_trusted = 0`.
/// - `custom_name`, `device_type`, `notes` e `is_trusted` siempre se preservan.
pub fn merge_scan(
    conn: &Connection,
    scanned: &[ScanDevice],
    now: &str,
    offline_grace_scans: i64,
) -> rusqlite::Result<MergeStats> {
    let tx = conn.unchecked_transaction()?;
    let grace = if offline_grace_scans >= 1 {
        offline_grace_scans
    } else {
        2
    };
    let mut stats = MergeStats::default();
    let mut seen_macs: HashSet<String> = HashSet::new();

    for item in scanned {
        let mac = item.mac_address.trim().to_uppercase();
        if mac.is_empty() || !seen_macs.insert(mac.clone()) {
            continue;
        }

        if let Some(mut device) = get_by_mac(&tx, &mac)? {
            let was_offline = device.status == "offline";
            let previous_ip = device.last_ip.clone();
            let ip_changed = previous_ip != item.ip;

            device.last_ip = item.ip.clone();
            if device.vendor.is_none() {
                device.vendor = item.vendor.clone();
            }
            device.is_gateway = item.is_gateway;
            device.is_local = item.is_local;
            device.status = "online".to_string();
            device.missed_scans = 0;
            device.last_seen = now.to_string();
            // custom_name, device_type, notes, is_trusted, hostname y first_seen
            // se conservan tal cual en `device`.
            update(&tx, &device)?;
            stats.updated += 1;

            if was_offline {
                let details = format!("{{\"ip\":\"{}\"}}", item.ip);
                events::insert(&tx, &mac, "came_online", Some(&details), now)?;
                stats.events_recorded += 1;
            }
            if ip_changed {
                let details = format!(
                    "{{\"from\":\"{}\",\"to\":\"{}\"}}",
                    previous_ip, item.ip
                );
                events::insert(&tx, &mac, "ip_changed", Some(&details), now)?;
                stats.events_recorded += 1;
            }
        } else {
            let device = Device {
                mac_address: mac,
                custom_name: None,
                hostname: None,
                last_ip: item.ip.clone(),
                vendor: item.vendor.clone(),
                device_type: "unknown".to_string(),
                status: "online".to_string(),
                is_gateway: item.is_gateway,
                is_local: item.is_local,
                is_trusted: false,
                missed_scans: 0,
                notes: None,
                first_seen: now.to_string(),
                last_seen: now.to_string(),
            };
            insert(&tx, &device)?;
            stats.inserted += 1;
        }
    }

    for mut device in list_all(&tx)? {
        if seen_macs.contains(&device.mac_address) {
            continue;
        }
        device.missed_scans += 1;
        if device.status == "online" && device.missed_scans >= grace {
            device.status = "offline".to_string();
            let details = format!("{{\"missedScans\":{}}}", device.missed_scans);
            events::insert(
                &tx,
                &device.mac_address,
                "went_offline",
                Some(&details),
                now,
            )?;
            stats.events_recorded += 1;
            stats.offline_marked += 1;
        }
        update(&tx, &device)?;
    }

    tx.commit()?;
    Ok(stats)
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

    fn scan_device(mac: &str, ip: &str, vendor: Option<&str>) -> ScanDevice {
        ScanDevice {
            mac_address: mac.to_string(),
            ip: ip.to_string(),
            vendor: vendor.map(str::to_string),
            is_gateway: false,
            is_local: false,
        }
    }

    fn event_types(conn: &Connection, mac: &str) -> Vec<String> {
        events::list_all(conn)
            .expect("listar eventos")
            .into_iter()
            .filter(|event| event.mac_address == mac)
            .map(|event| event.event_type)
            .collect()
    }

    #[test]
    fn merge_inserta_nuevos_con_is_trusted_falso() {
        let conn = open_in_memory().expect("db en memoria");
        let scanned = vec![scan_device("AA:BB:CC:DD:EE:20", "192.168.1.20", Some("TP-Link"))];

        let stats = merge_scan(&conn, &scanned, "2026-12-30T10:00:00Z", 2).expect("merge");
        assert_eq!(stats.inserted, 1);
        assert_eq!(stats.updated, 0);

        let device = get_by_mac(&conn, "AA:BB:CC:DD:EE:20").unwrap().unwrap();
        assert_eq!(device.status, "online");
        assert_eq!(device.missed_scans, 0);
        assert!(!device.is_trusted);
        assert_eq!(device.device_type, "unknown");
        assert_eq!(device.first_seen, "2026-12-30T10:00:00Z");
        assert_eq!(device.last_seen, "2026-12-30T10:00:00Z");
        assert_eq!(device.vendor.as_deref(), Some("TP-Link"));
        assert!(event_types(&conn, "AA:BB:CC:DD:EE:20").is_empty());
    }

    #[test]
    fn merge_registra_ip_changed_y_preserva_metadatos() {
        let conn = open_in_memory().expect("db en memoria");
        let mut device = sample_device("AA:BB:CC:DD:EE:21");
        device.vendor = None;
        device.status = "online".to_string();
        insert(&conn, &device).expect("insertar semilla");

        let scanned = vec![scan_device(
            "AA:BB:CC:DD:EE:21",
            "192.168.1.99",
            Some("Fabricante nuevo"),
        )];
        let stats = merge_scan(&conn, &scanned, "2026-12-30T10:05:00Z", 2).expect("merge");
        assert_eq!(stats.updated, 1);

        let updated = get_by_mac(&conn, "AA:BB:CC:DD:EE:21").unwrap().unwrap();
        assert_eq!(updated.last_ip, "192.168.1.99");
        assert_eq!(updated.last_seen, "2026-12-30T10:05:00Z");
        assert_eq!(updated.vendor.as_deref(), Some("Fabricante nuevo"));
        // Metadatos del usuario intactos.
        assert_eq!(updated.custom_name.as_deref(), Some("PC de prueba"));
        assert_eq!(updated.device_type, "pc");
        assert_eq!(updated.notes.as_deref(), Some("nota inicial"));
        assert!(updated.is_trusted);
        assert_eq!(updated.first_seen, device.first_seen);

        let types = event_types(&conn, "AA:BB:CC:DD:EE:21");
        assert_eq!(types, vec!["ip_changed".to_string()]);

        // Un segundo escaneo con la misma IP no debe duplicar ip_changed.
        merge_scan(&conn, &scanned, "2026-12-30T10:06:00Z", 2).expect("segundo merge");
        assert_eq!(
            event_types(&conn, "AA:BB:CC:DD:EE:21"),
            vec!["ip_changed".to_string()]
        );
    }

    #[test]
    fn merge_registra_came_online_al_volver_de_offline() {
        let conn = open_in_memory().expect("db en memoria");
        let mut device = sample_device("AA:BB:CC:DD:EE:22");
        device.status = "offline".to_string();
        device.missed_scans = 2;
        insert(&conn, &device).expect("insertar offline");

        let scanned = vec![scan_device(
            "AA:BB:CC:DD:EE:22",
            device.last_ip.as_str(),
            None,
        )];
        let stats = merge_scan(&conn, &scanned, "2026-12-30T10:10:00Z", 2).expect("merge");
        assert_eq!(stats.updated, 1);

        let updated = get_by_mac(&conn, "AA:BB:CC:DD:EE:22").unwrap().unwrap();
        assert_eq!(updated.status, "online");
        assert_eq!(updated.missed_scans, 0);
        assert_eq!(updated.vendor.as_deref(), Some("Fabricante"));
        assert_eq!(
            event_types(&conn, "AA:BB:CC:DD:EE:22"),
            vec!["came_online".to_string()]
        );
    }

    #[test]
    fn merge_aplica_histeresis_offline_y_registra_went_offline_una_vez() {
        let conn = open_in_memory().expect("db en memoria");
        let mut device = sample_device("AA:BB:CC:DD:EE:23");
        device.status = "online".to_string();
        insert(&conn, &device).expect("insertar semilla");

        // Ausencia 1: permanece online con missed_scans = 1.
        let stats = merge_scan(&conn, &[], "2026-12-30T10:20:00Z", 2).expect("ausencia 1");
        assert_eq!(stats.offline_marked, 0);
        let after_first = get_by_mac(&conn, "AA:BB:CC:DD:EE:23").unwrap().unwrap();
        assert_eq!(after_first.status, "online");
        assert_eq!(after_first.missed_scans, 1);
        assert!(event_types(&conn, "AA:BB:CC:DD:EE:23").is_empty());

        // Ausencia 2: alcanza el umbral y pasa a offline.
        let stats = merge_scan(&conn, &[], "2026-12-30T10:25:00Z", 2).expect("ausencia 2");
        assert_eq!(stats.offline_marked, 1);
        let after_second = get_by_mac(&conn, "AA:BB:CC:DD:EE:23").unwrap().unwrap();
        assert_eq!(after_second.status, "offline");
        assert_eq!(after_second.missed_scans, 2);
        assert_eq!(
            event_types(&conn, "AA:BB:CC:DD:EE:23"),
            vec!["went_offline".to_string()]
        );
        // Metadatos preservados tras pasar a offline.
        assert_eq!(after_second.custom_name, device.custom_name);
        assert_eq!(after_second.device_type, device.device_type);
        assert_eq!(after_second.notes, device.notes);
        assert_eq!(after_second.is_trusted, device.is_trusted);

        // Ausencia 3: sigue offline y no repite el evento.
        let stats = merge_scan(&conn, &[], "2026-12-30T10:30:00Z", 2).expect("ausencia 3");
        assert_eq!(stats.offline_marked, 0);
        assert_eq!(
            event_types(&conn, "AA:BB:CC:DD:EE:23"),
            vec!["went_offline".to_string()]
        );
    }

    #[test]
    fn list_filtered_filtra_por_estado_confianza_y_busqueda() {
        let conn = open_in_memory().expect("db en memoria");
        let mut trusted = sample_device("AA:BB:CC:DD:EE:30");
        trusted.is_trusted = true;
        trusted.status = "online".to_string();
        trusted.custom_name = Some("Mi Laptop".to_string());
        insert(&conn, &trusted).unwrap();

        let mut unknown = sample_device("AA:BB:CC:DD:EE:31");
        unknown.is_trusted = false;
        unknown.status = "offline".to_string();
        unknown.custom_name = None;
        insert(&conn, &unknown).unwrap();

        assert_eq!(list_filtered(&conn, Some("online"), None, None).unwrap().len(), 1);
        assert_eq!(list_filtered(&conn, Some("offline"), None, None).unwrap().len(), 1);
        assert_eq!(list_filtered(&conn, None, Some(true), None).unwrap().len(), 1);
        assert_eq!(list_filtered(&conn, None, Some(false), None).unwrap().len(), 1);
        assert_eq!(list_filtered(&conn, None, None, Some("laptop")).unwrap().len(), 1);
        assert_eq!(list_filtered(&conn, None, None, Some("ee:31")).unwrap().len(), 1);
        assert_eq!(
            list_filtered(&conn, Some("online"), Some(false), None).unwrap().len(),
            0
        );
    }

    #[test]
    fn set_trusted_actualiza_solo_confianza() {
        let conn = open_in_memory().expect("db en memoria");
        let mut device = sample_device("AA:BB:CC:DD:EE:32");
        device.is_trusted = false;
        insert(&conn, &device).unwrap();

        let updated = set_trusted(&conn, &device.mac_address, true)
            .unwrap()
            .expect("dispositivo existente");
        assert!(updated.is_trusted);
        assert_eq!(updated.custom_name, device.custom_name);
        assert!(set_trusted(&conn, "FF:FF:FF:FF:FF:FF", true).unwrap().is_none());
    }
}
