//! Comandos IPC relacionados con la red local.

use std::collections::HashSet;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::commands::events::{notify_unknown_device, UnknownDeviceDetectedPayload};
use crate::db::repositories::{
    devices as devices_repo, events as events_repo, settings as settings_repo,
};
use crate::db::Database;
use crate::network::arp::{
    discover_arp_entries, normalize_mac, ArpEntry,
};
use crate::network::interface::{
    list_network_interfaces, NetworkInterface,
};
use crate::network::oui::lookup_vendor;
use crate::network::scanner::{
    scan_subnet, PingResult, ScanOptions, ScanProgress,
};

/// Evita lanzar dos escaneos simultáneos sobre la misma aplicación.
static SCAN_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

/// Libera el flag de concurrencia de escaneo al salir del ámbito (éxito o error).
struct ScanGuard<'a> {
    flag: &'a AtomicBool,
}

impl<'a> ScanGuard<'a> {
    fn try_acquire(flag: &'a AtomicBool) -> Result<Self, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self { flag })
            .map_err(|_| "Ya hay un escaneo de red en curso.".to_string())
    }
}

impl Drop for ScanGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

/// Dispositivo descubierto por el pipeline ping sweep → ARP → OUI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredDevice {
    pub ip: String,
    pub mac_address: String,
    pub vendor: Option<String>,
    pub is_gateway: bool,
    pub is_local: bool,
    pub is_static: bool,
}

/// Resumen serializable devuelto por `scan_network` (`ScanSummary`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub interface_id: String,
    pub cidr: String,
    pub total: usize,
    pub scanned: usize,
    pub online: usize,
    pub duration_ms: u64,
    pub devices: Vec<DiscoveredDevice>,
}

/// Payload de `scan:progress` (`SPEC.md` §3.2).
///
/// Los campos base son `scanned`, `total`, `ip` y `phase`. Durante la fase
/// `oui` se adjunta opcionalmente el dispositivo enriquecido para que la UI
/// pueda listarlo en vivo sin alterar el contrato base.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanProgressPayload {
    scanned: usize,
    total: usize,
    ip: String,
    phase: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    device: Option<DiscoveredDevice>,
}

/// Payload de `scan:complete` (`SPEC.md` §3.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanCompletePayload {
    summary: ScanSummary,
    devices_count: usize,
    duration_ms: u64,
}

/// Enriquce entradas ARP con fabricante OUI y normaliza la MAC.
///
/// La resolución se hace offline con `lookup_vendor` (O(1)); si ya venía un
/// fabricante en la entrada ARP se usa como respaldo.
fn enrich_arp_entries(entries: &[ArpEntry]) -> Vec<DiscoveredDevice> {
    entries
        .iter()
        .map(|entry| {
            let mac_address = normalize_mac(&entry.mac_address)
                .unwrap_or_else(|| entry.mac_address.clone());
            let vendor = lookup_vendor(&mac_address).or_else(|| entry.vendor.clone());
            DiscoveredDevice {
                ip: entry.ip.clone(),
                mac_address,
                vendor,
                is_gateway: entry.is_gateway,
                is_local: entry.is_local,
                is_static: entry.is_static,
            }
        })
        .collect()
}

/// Cuenta hosts activos de la unión entre respuestas ping y entradas ARP.
fn count_active_hosts(ping_results: &[PingResult], entries: &[ArpEntry]) -> usize {
    let mut active: HashSet<Ipv4Addr> = HashSet::new();

    for result in ping_results {
        if result.alive {
            if let Ok(ip) = result.ip.parse::<Ipv4Addr>() {
                active.insert(ip);
            }
        }
    }

    for entry in entries {
        if let Ok(ip) = entry.ip.parse::<Ipv4Addr>() {
            active.insert(ip);
        }
    }

    active.len()
}

/// Devuelve las MAC del escaneo que todavía no existen en SQLite.
fn pending_new_device_macs(
    conn: &rusqlite::Connection,
    devices: &[DiscoveredDevice],
) -> rusqlite::Result<Vec<String>> {
    let mut seen = HashSet::new();
    let mut pending = Vec::new();
    for device in devices {
        let mac = device.mac_address.trim().to_uppercase();
        if mac.is_empty() || !seen.insert(mac.clone()) {
            continue;
        }
        if devices_repo::get_by_mac(conn, &mac)?.is_none() {
            pending.push(mac);
        }
    }
    Ok(pending)
}

/// Registra `new_device` y devuelve los dispositivos desconocidos a notificar.
fn create_new_device_events(
    conn: &rusqlite::Connection,
    macs: &[String],
    now: &str,
) -> rusqlite::Result<Vec<(devices_repo::Device, i64)>> {
    let mut alerts = Vec::new();
    for mac in macs {
        let Some(device) = devices_repo::get_by_mac(conn, mac)? else {
            continue;
        };
        if device.is_trusted {
            continue;
        }
        let details = serde_json::json!({
            "ip": device.last_ip.clone(),
            "vendor": device.vendor.clone(),
            "isLocal": device.is_local,
            "isGateway": device.is_gateway,
        });
        let details_text = details.to_string();
        let event_id = events_repo::insert(conn, mac, "new_device", Some(&details_text), now)?;
        alerts.push((device, event_id));
    }
    Ok(alerts)
}

/// Construye el resumen final del escaneo a partir de los resultados parciales.
fn build_scan_summary(
    interface: &NetworkInterface,
    ping_results: &[PingResult],
    entries: &[ArpEntry],
    devices: Vec<DiscoveredDevice>,
    duration_ms: u64,
) -> ScanSummary {
    let active_hosts = count_active_hosts(ping_results, entries);
    ScanSummary {
        interface_id: interface.id.clone(),
        cidr: interface.cidr.clone(),
        total: ping_results.len(),
        scanned: active_hosts,
        online: active_hosts,
        duration_ms,
        devices,
    }
}

/// Elige la interfaz solicitada o, en su defecto, la mejor interfaz física activa.
fn select_interface(
    interfaces: Vec<NetworkInterface>,
    interface_id: Option<&str>,
) -> Result<NetworkInterface, String> {
    if let Some(requested) = interface_id.filter(|value| !value.trim().is_empty()) {
        return interfaces
            .into_iter()
            .find(|interface| interface.id == requested)
            .ok_or_else(|| format!("No se encontró la interfaz de red solicitada: {requested}"));
    }

    interfaces
        .iter()
        .find(|interface| !interface.is_virtual && interface.is_up && interface.gateway.is_some())
        .or_else(|| {
            interfaces
                .iter()
                .find(|interface| !interface.is_virtual && interface.is_up)
        })
        .or_else(|| interfaces.iter().find(|interface| interface.is_up))
        .or_else(|| interfaces.first())
        .cloned()
        .ok_or_else(|| "No se detectaron interfaces de red IPv4 disponibles.".to_string())
}

/// Lista los adaptadores de red detectados.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `list_interfaces({ includeVirtual?: boolean }) -> NetworkInterface[]`.
#[tauri::command]
pub fn list_interfaces(include_virtual: Option<bool>) -> Result<Vec<NetworkInterface>, String> {
    list_network_interfaces(include_virtual.unwrap_or(false))
}

/// Ejecuta el flujo ping sweep → ARP → OUI y emite `scan:progress` / `scan:complete`.
///
/// Contrato IPC (`SPEC.md` §3.2):
/// `scan_network({ interfaceId?: string }) -> ScanSummary`.
#[tauri::command]
pub async fn scan_network(
    app: AppHandle,
    state: State<'_, Database>,
    interface_id: Option<String>,
) -> Result<ScanSummary, String> {
    let _guard = ScanGuard::try_acquire(&SCAN_IN_PROGRESS)?;
    let started_at = Instant::now();

    let interfaces = list_network_interfaces(true)?;
    let interface = select_interface(interfaces, interface_id.as_deref())?;

    let local_ip: Ipv4Addr = interface
        .ipv4
        .parse()
        .map_err(|error| format!("IPv4 local inválida ({}): {error}", interface.ipv4))?;
    let gateway: Option<Ipv4Addr> = interface.gateway.as_deref().and_then(|value| value.parse().ok());
    let options = ScanOptions::default();

    let ping_results = {
        let app_for_progress = app.clone();
        scan_subnet(local_ip, interface.prefix_length, &options, move |progress: &ScanProgress| {
            let payload = ScanProgressPayload {
                scanned: progress.scanned,
                total: progress.total,
                ip: progress.ip.clone(),
                phase: "ping".to_string(),
                device: None,
            };
            let _ = app_for_progress.emit("scan:progress", payload);
        })
        .await?
    };

    let ping_total = ping_results.len();
    let _ = app.emit(
        "scan:progress",
        ScanProgressPayload {
            scanned: ping_total,
            total: ping_total,
            ip: interface.ipv4.clone(),
            phase: "arp".to_string(),
            device: None,
        },
    );

    // `scan_subnet` solo retorna cuando todas las tareas `IcmpSendEcho` han
    // terminado y cerrado el canal, por lo que la tabla ARP ya está poblada
    // antes de consultar únicamente la interfaz seleccionada (`arp -a -N`).
    let arp_entries = discover_arp_entries(
        local_ip,
        interface.prefix_length,
        interface.mac_address.as_deref(),
        gateway,
    )?;

    let devices = enrich_arp_entries(&arp_entries);
    let devices_total = devices.len();

    for (index, device) in devices.iter().enumerate() {
        let _ = app.emit(
            "scan:progress",
            ScanProgressPayload {
                scanned: index + 1,
                total: devices_total,
                ip: device.ip.clone(),
                phase: "oui".to_string(),
                device: Some(device.clone()),
            },
        );
    }

    let _ = app.emit(
        "scan:progress",
        ScanProgressPayload {
            scanned: devices_total,
            total: devices_total,
            ip: interface.ipv4.clone(),
            phase: "merge".to_string(),
            device: None,
        },
    );

    // Merge del escaneo con el inventario SQLite (PK = mac_address) e
    // histéresis offline configurable (`offline_grace_scans`, default 2).
    let new_device_alerts = {
        let conn = state.lock();
        let offline_grace_scans = settings_repo::get_offline_grace_scans(&conn, 2)
            .map_err(|error| format!("no se pudo leer offline_grace_scans: {error}"))?;
        let now = devices_repo::utc_now(&conn)
            .map_err(|error| format!("no se pudo obtener la marca de tiempo: {error}"))?;
        let pending_new_macs = pending_new_device_macs(&conn, &devices)
            .map_err(|error| format!("no se pudieron detectar dispositivos nuevos: {error}"))?;
        let scanned: Vec<devices_repo::ScanDevice> = devices
            .iter()
            .map(|device| devices_repo::ScanDevice {
                mac_address: device.mac_address.clone(),
                ip: device.ip.clone(),
                vendor: device.vendor.clone(),
                is_gateway: device.is_gateway,
                is_local: device.is_local,
            })
            .collect();
        devices_repo::merge_scan(&conn, &scanned, &now, offline_grace_scans)
            .map_err(|error| format!("no se pudo guardar el inventario de dispositivos: {error}"))?;
        create_new_device_events(&conn, &pending_new_macs, &now)
            .map_err(|error| format!("no se pudieron registrar las alertas de dispositivos nuevos: {error}"))?
    };

    for (device, event_id) in new_device_alerts {
        let payload = UnknownDeviceDetectedPayload {
            device: device.clone(),
            event_id,
        };
        let _ = app.emit("device:unknown_detected", payload);
        notify_unknown_device(&app, &device);
    }

    let duration_ms = u64::try_from(started_at.elapsed().as_millis()).unwrap_or(u64::MAX);
    let summary = build_scan_summary(
        &interface,
        &ping_results,
        &arp_entries,
        devices,
        duration_ms,
    );
    let complete = ScanCompletePayload {
        summary: summary.clone(),
        devices_count: summary.devices.len(),
        duration_ms,
    };
    let _ = app.emit("scan:complete", complete);

    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::arp::parse_arp_output;

    const ARP_FIXTURE: &str = "\
Interfaz: 192.168.1.10 --- 0xa
  Dirección Internet      Dirección física      Tipo
  192.168.1.1             a4-2b-8c-11-22-33     dinámico
  192.168.1.20            f4-f2-6d-11-22-33     dinámico
  192.168.1.30            02-00-00-00-00-01     estático
  192.168.1.255           ff-ff-ff-ff-ff-ff     estático
";

    fn sample_interface() -> NetworkInterface {
        NetworkInterface {
            id: "if-1".to_string(),
            name: "Wi-Fi".to_string(),
            description: None,
            mac_address: Some("AA:BB:CC:DD:EE:FF".to_string()),
            ipv4: "192.168.1.10".to_string(),
            prefix_length: 24,
            cidr: "192.168.1.0/24".to_string(),
            gateway: Some("192.168.1.1".to_string()),
            is_virtual: false,
            is_up: true,
        }
    }

    fn sample_ping(ip: &str, alive: bool) -> PingResult {
        PingResult {
            ip: ip.to_string(),
            alive,
            rtt_ms: if alive { Some(5) } else { None },
        }
    }

    #[test]
    fn enriquece_entradas_arp_con_oui_y_badges() {
        let entries = parse_arp_output(
            ARP_FIXTURE,
            Ipv4Addr::new(192, 168, 1, 10),
            24,
            Some("aa-bb-cc-dd-ee-ff"),
            Some(Ipv4Addr::new(192, 168, 1, 1)),
        );

        let devices = enrich_arp_entries(&entries);
        assert_eq!(devices.len(), 4);

        let gateway = devices.iter().find(|device| device.ip == "192.168.1.1").unwrap();
        assert!(gateway.is_gateway);
        assert!(!gateway.is_local);
        assert_eq!(gateway.mac_address, "A4:2B:8C:11:22:33");

        let tplink = devices.iter().find(|device| device.ip == "192.168.1.20").unwrap();
        assert_eq!(
            tplink.vendor.as_deref(),
            Some("TP-Link Technologies Co.,Ltd.")
        );
        assert!(!tplink.is_gateway);

        let local = devices.iter().find(|device| device.ip == "192.168.1.10").unwrap();
        assert!(local.is_local);
        assert_eq!(local.mac_address, "AA:BB:CC:DD:EE:FF");

        let private = devices.iter().find(|device| device.ip == "192.168.1.30").unwrap();
        assert_eq!(private.vendor.as_deref(), Some("MAC aleatoria / privada"));
        assert!(private.is_static);
    }

    #[test]
    fn resumen_combina_ping_y_arp_sin_duplicados() {
        let interface = sample_interface();
        let entries = parse_arp_output(
            ARP_FIXTURE,
            Ipv4Addr::new(192, 168, 1, 10),
            24,
            Some("aa-bb-cc-dd-ee-ff"),
            Some(Ipv4Addr::new(192, 168, 1, 1)),
        );
        let ping_results = vec![
            sample_ping("192.168.1.1", true),
            sample_ping("192.168.1.50", true),
            sample_ping("192.168.1.60", false),
        ];
        let devices = enrich_arp_entries(&entries);

        let summary = build_scan_summary(&interface, &ping_results, &entries, devices, 1234);

        assert_eq!(summary.interface_id, "if-1");
        assert_eq!(summary.cidr, "192.168.1.0/24");
        assert_eq!(summary.total, 3);
        // 192.168.1.1 (ping+ARP), .10 local, .20, .30, .50 alive => 5 únicos.
        assert_eq!(summary.scanned, 5);
        assert_eq!(summary.online, 5);
        assert_eq!(summary.devices.len(), 4);
        assert_eq!(summary.duration_ms, 1234);
    }

    #[test]
    fn resumen_mantiene_fabricante_respaldo_si_oui_no_resuelve() {
        let entry = ArpEntry {
            ip: "192.168.1.99".to_string(),
            mac_address: "fc:ff:ff:00:00:01".to_string(),
            vendor: Some("Fabricante de respaldo".to_string()),
            is_local: false,
            is_gateway: false,
            is_static: false,
        };
        let devices = enrich_arp_entries(&[entry]);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].mac_address, "FC:FF:FF:00:00:01");
        assert_eq!(devices[0].vendor.as_deref(), Some("Fabricante de respaldo"));
    }

    #[test]
    fn guardia_rechaza_escaneos_concurrentes_y_libera_al_salir() {
        let flag = AtomicBool::new(false);
        {
            let _first = ScanGuard::try_acquire(&flag).expect("primer escaneo permitido");
            assert!(ScanGuard::try_acquire(&flag).is_err());
        }
        assert!(flag.load(Ordering::SeqCst) == false);
        assert!(ScanGuard::try_acquire(&flag).is_ok());
    }

    #[test]
    fn detecta_y_registra_new_device_solo_para_macs_nuevas() {
        let conn = crate::db::open_in_memory().expect("db en memoria");
        let now = "2026-12-30T10:00:00Z";

        let first = vec![DiscoveredDevice {
            ip: "192.168.1.40".to_string(),
            mac_address: "AA:BB:CC:DD:EE:40".to_string(),
            vendor: None,
            is_gateway: false,
            is_local: false,
            is_static: false,
        }];
        let pending = pending_new_device_macs(&conn, &first).expect("macs nuevas");
        assert_eq!(pending, vec!["AA:BB:CC:DD:EE:40".to_string()]);
        let scanned: Vec<devices_repo::ScanDevice> = first
            .iter()
            .map(|device| devices_repo::ScanDevice {
                mac_address: device.mac_address.clone(),
                ip: device.ip.clone(),
                vendor: device.vendor.clone(),
                is_gateway: device.is_gateway,
                is_local: device.is_local,
            })
            .collect();
        devices_repo::merge_scan(&conn, &scanned, now, 2).expect("merge inicial");
        let alerts = create_new_device_events(&conn, &pending, now).expect("eventos nuevos");
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].0.mac_address, "AA:BB:CC:DD:EE:40");
        assert!(!alerts[0].0.is_trusted);

        let pending_events = events_repo::list_filtered(&conn, true, None).expect("pendientes");
        assert_eq!(pending_events.len(), 1);
        assert_eq!(pending_events[0].event_type, "new_device");
        assert!(!pending_events[0].acknowledged);

        // La misma MAC ya existe: no debe repetirse la notificación new_device.
        devices_repo::set_trusted(&conn, "AA:BB:CC:DD:EE:40", true).expect("lista blanca");
        let second = vec![
            first[0].clone(),
            DiscoveredDevice {
                ip: "192.168.1.41".to_string(),
                mac_address: "AA:BB:CC:DD:EE:41".to_string(),
                vendor: Some("Fabricante".to_string()),
                is_gateway: false,
                is_local: false,
                is_static: false,
            },
        ];
        let pending_second = pending_new_device_macs(&conn, &second).expect("macs nuevas 2");
        assert_eq!(pending_second, vec!["AA:BB:CC:DD:EE:41".to_string()]);
        let scanned_second: Vec<devices_repo::ScanDevice> = second
            .iter()
            .map(|device| devices_repo::ScanDevice {
                mac_address: device.mac_address.clone(),
                ip: device.ip.clone(),
                vendor: device.vendor.clone(),
                is_gateway: device.is_gateway,
                is_local: device.is_local,
            })
            .collect();
        devices_repo::merge_scan(&conn, &scanned_second, "2026-12-30T10:05:00Z", 2)
            .expect("merge segundo");
        let alerts_second =
            create_new_device_events(&conn, &pending_second, "2026-12-30T10:05:00Z")
                .expect("eventos nuevos 2");
        assert_eq!(alerts_second.len(), 1);
        assert_eq!(alerts_second[0].0.mac_address, "AA:BB:CC:DD:EE:41");

        let all = events_repo::list_filtered(&conn, false, None).expect("todos");
        assert_eq!(all.len(), 2, "solo un new_device por MAC nueva");
        assert_eq!(
            all.iter()
                .filter(|event| event.mac_address == "AA:BB:CC:DD:EE:40")
                .count(),
            1
        );

        // Una MAC ya en lista blanca nunca genera new_device.
        let repeated = create_new_device_events(
            &conn,
            &["AA:BB:CC:DD:EE:40".to_string()],
            "2026-12-30T10:10:00Z",
        )
        .expect("sin repeticiones");
        assert!(repeated.is_empty());
    }

    #[test]
    fn selecciona_interfaz_fisica_activa_o_la_solicitada() {
        let mut virtual_if = sample_interface();
        virtual_if.id = "virtual".to_string();
        virtual_if.is_virtual = true;
        virtual_if.name = "vEthernet (WSL)".to_string();

        let mut physical_if = sample_interface();
        physical_if.id = "physical".to_string();

        let selected = select_interface(
            vec![virtual_if.clone(), physical_if.clone()],
            None,
        )
        .expect("interfaz por defecto");
        assert_eq!(selected.id, "physical");

        let requested =
            select_interface(vec![virtual_if, physical_if], Some("virtual")).expect("interfaz pedida");
        assert_eq!(requested.id, "virtual");

        assert!(select_interface(Vec::new(), None).is_err());
    }
}
