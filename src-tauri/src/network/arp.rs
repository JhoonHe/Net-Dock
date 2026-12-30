//! Ejecución de `arp -a` sin ventanas CMD y parser ES/EN de la tabla ARP.
//!
//! - Usa `CREATE_NO_WINDOW` (`0x0800_0000`) al invocar `arp.exe`.
//! - Reconoce tipos `dinámico`/`dynamic` y `estático`/`static` con o sin acentos.
//! - Normaliza MACs a `AA:BB:CC:DD:EE:FF` y descarta broadcast/multicast.
//! - Filtra a la subred seleccionada, incluye el host local y marca el gateway.

use std::collections::BTreeMap;
use std::net::Ipv4Addr;

use serde::Serialize;

use crate::network::interface::ipv4_network_address;
use crate::network::oui::lookup_vendor;

/// Flag de creación de proceso para evitar parpadeos de consola en Windows.
pub const CREATE_NO_WINDOW_FLAG: u32 = 0x0800_0000;

/// Entrada normalizada de la tabla ARP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArpEntry {
    pub ip: String,
    pub mac_address: String,
    pub vendor: Option<String>,
    pub is_local: bool,
    pub is_gateway: bool,
    pub is_static: bool,
}

/// Normaliza una dirección MAC a `AA:BB:CC:DD:EE:FF`.
///
/// Acepta separadores `:`, `-`, `.` y mayúsculas/minúsculas. Devuelve `None`
/// si no contiene exactamente 12 dígitos hexadecimales válidos.
pub fn normalize_mac(raw: &str) -> Option<String> {
    let mut hex = String::with_capacity(12);
    for character in raw.chars() {
        if character == ':' || character == '-' || character == '.' {
            continue;
        }
        if !character.is_ascii_hexdigit() {
            return None;
        }
        hex.push(character.to_ascii_uppercase());
    }

    if hex.len() != 12 {
        return None;
    }

    let bytes: Vec<String> = (0..12)
        .step_by(2)
        .map(|index| hex[index..index + 2].to_string())
        .collect();
    Some(bytes.join(":"))
}

/// Indica si una MAC debe descartarse por ser broadcast, multicast o inválida.
///
/// Cubre `FF:FF:FF:FF:FF:FF`, `00:00:00:00:00:00`, `01:00:5E:*`, `33:33:*` y
/// cualquier dirección con el bit I/G (multicast) activo en el primer octeto.
pub fn is_broadcast_or_multicast(mac: &str) -> bool {
    let Some(normalized) = normalize_mac(mac) else {
        return true;
    };
    let hex: String = normalized.chars().filter(|character| *character != ':').collect();
    if hex == "000000000000" || hex == "FFFFFFFFFFFF" {
        return true;
    }
    let first_octet = u8::from_str_radix(&hex[..2], 16).unwrap_or(0);
    first_octet & 0x01 != 0
}

/// Convierte a minúsculas y elimina acentos comunes del español.
fn strip_accents_lower(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .map(|character| match character {
            'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

/// Interpreta el tipo de entrada ARP: `Some(true)` estática, `Some(false)` dinámica.
fn parse_entry_type(token: &str) -> Option<bool> {
    let normalized = strip_accents_lower(token);

    if normalized.starts_with("dynamic") || normalized.starts_with("dinam") {
        Some(false)
    } else if normalized.starts_with("static")
        || normalized.starts_with("estat")
        || normalized.starts_with("est")
    {
        // La rama `est` tolera el carácter de reemplazo cuando `arp.exe` emite
        // la salida en la página de códigos OEM/ANSI de Windows.
        Some(true)
    } else {
        None
    }
}

fn parse_arp_line(line: &str) -> Option<(Ipv4Addr, String, bool)> {
    let mut parts = line.split_whitespace();
    let ip_token = parts.next()?;
    let mac_token = parts.next()?;
    let type_token = parts.next()?;

    let ip: Ipv4Addr = ip_token.parse().ok()?;
    let mac = normalize_mac(mac_token)?;
    let is_static = parse_entry_type(type_token)?;

    Some((ip, mac, is_static))
}

fn is_in_subnet(ip: Ipv4Addr, local_ip: Ipv4Addr, prefix_length: u8) -> bool {
    let prefix = prefix_length.min(32);
    if ipv4_network_address(ip, prefix) != ipv4_network_address(local_ip, prefix) {
        return false;
    }

    if prefix <= 30 {
        let mask = if prefix == 0 {
            0
        } else {
            u32::MAX << (32 - prefix)
        };
        let network = u32::from(local_ip) & mask;
        let broadcast = network | !mask;
        let ip_value = u32::from(ip);
        if ip_value == network || ip_value == broadcast {
            return false;
        }
    }

    true
}

/// Parsea la salida de `arp -a` filtrando a la subred seleccionada.
///
/// - `local_ip` y `prefix_length` definen la subred de la interfaz elegida.
/// - `local_mac` permite incorporar el host local (`is_local = true`), ya que
///   no suele aparecer en su propia tabla ARP.
/// - `gateway` marca la entrada correspondiente con `is_gateway = true`.
pub fn parse_arp_output(
    output: &str,
    local_ip: Ipv4Addr,
    prefix_length: u8,
    local_mac: Option<&str>,
    gateway: Option<Ipv4Addr>,
) -> Vec<ArpEntry> {
    let mut entries: BTreeMap<Ipv4Addr, ArpEntry> = BTreeMap::new();

    for line in output.lines() {
        let Some((ip, mac, is_static)) = parse_arp_line(line) else {
            continue;
        };

        if ip == local_ip {
            continue;
        }
        if !is_in_subnet(ip, local_ip, prefix_length) {
            continue;
        }
        if is_broadcast_or_multicast(&mac) {
            continue;
        }

        entries.entry(ip).or_insert_with(|| ArpEntry {
            ip: ip.to_string(),
            vendor: lookup_vendor(&mac),
            mac_address: mac,
            is_local: false,
            is_gateway: gateway == Some(ip),
            is_static,
        });
    }

    if let Some(mac) = local_mac.and_then(normalize_mac) {
        if !is_broadcast_or_multicast(&mac) {
            entries.insert(
                local_ip,
                ArpEntry {
                    ip: local_ip.to_string(),
                    vendor: lookup_vendor(&mac),
                    mac_address: mac,
                    is_local: true,
                    is_gateway: gateway == Some(local_ip),
                    is_static: false,
                },
            );
        }
    }

    entries.into_values().collect()
}

/// Ejecuta `arp -a` ocultando la consola en Windows y devuelve su salida.
pub fn read_arp_table() -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        let output = Command::new("arp")
            .arg("-a")
            .creation_flags(CREATE_NO_WINDOW_FLAG)
            .output()
            .map_err(|error| format!("No se pudo ejecutar `arp -a`: {error}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!(
                "`arp -a` finalizó con código {}: {}",
                output.status,
                stderr.trim()
            ));
        }

        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        Ok(stdout)
    }

    #[cfg(not(windows))]
    {
        Err("La lectura de la tabla ARP solo está implementada para Windows.".to_string())
    }
}

/// Ejecuta `arp -a` y devuelve las entradas normalizadas y filtradas.
pub fn discover_arp_entries(
    local_ip: Ipv4Addr,
    prefix_length: u8,
    local_mac: Option<&str>,
    gateway: Option<Ipv4Addr>,
) -> Result<Vec<ArpEntry>, String> {
    let output = read_arp_table()?;
    Ok(parse_arp_output(
        &output,
        local_ip,
        prefix_length,
        local_mac,
        gateway,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPANISH_FIXTURE: &str = "\
Interfaz: 192.168.1.10 --- 0xa
  Dirección Internet      Dirección física      Tipo
  192.168.1.1             a4-2b-8c-11-22-33     dinámico
  192.168.1.20            f4-f2-6d-11-22-33     dinámico
  192.168.1.30            02-00-00-00-00-01     estático
  192.168.1.255           ff-ff-ff-ff-ff-ff     estático
  224.0.0.22              01-00-5e-00-00-16     estático
  224.0.0.251             01-00-5e-00-00-fb     estático
  239.255.255.250         01-00-5e-7f-ff-fa     estático
  255.255.255.255         ff-ff-ff-ff-ff-ff     estático
  192.168.1.40            33-33-00-00-00-01     estático
  192.168.1.41            00-00-00-00-00-00     dinámico
  10.0.0.5                aa-bb-cc-dd-ee-01     dinámico
Interfaz: 10.0.0.2 --- 0x5
  Dirección Internet      Dirección física      Tipo
  10.0.0.1                11-22-33-44-55-66     dinámico
";

    const ENGLISH_FIXTURE: &str = "\
Interface: 192.168.0.5 --- 0x7
  Internet Address      Physical Address      Type
  192.168.0.1           00-1a-2b-3c-4d-5e     dynamic
  192.168.0.8           00-1a-2b-3c-4d-61     static
  192.168.0.255         ff-ff-ff-ff-ff-ff     static
  224.0.0.22            01-00-5e-00-00-16     static
  239.255.255.250       01-00-5e-7f-ff-fa     static
  172.16.0.9            aa-bb-cc-dd-ee-02     dynamic
";

    const SPANISH_NO_ACCENTS_FIXTURE: &str = "\
Interfaz: 192.168.1.10 --- 0x6
  Direccion Internet      Direccion fisica      Tipo
  192.168.1.1             a4-2b-8c-11-22-33     dinamico
  192.168.1.60            00-11-22-33-44-55     estatico
";

    #[test]
    fn normaliza_macs_a_formato_canonico() {
        assert_eq!(
            normalize_mac("a4-2b-8c-11-22-33"),
            Some("A4:2B:8C:11:22:33".to_string())
        );
        assert_eq!(
            normalize_mac("A4:2B:8C:11:22:33"),
            Some("A4:2B:8C:11:22:33".to_string())
        );
        assert_eq!(
            normalize_mac("a42b.8c11.2233"),
            Some("A4:2B:8C:11:22:33".to_string())
        );
        assert_eq!(normalize_mac("a4-2b-8c-11-22"), None);
        assert_eq!(normalize_mac("zz-2b-8c-11-22-33"), None);
        assert_eq!(normalize_mac(""), None);
    }

    #[test]
    fn descarta_broadcast_multicast_y_direccion_nula() {
        assert!(is_broadcast_or_multicast("ff-ff-ff-ff-ff-ff"));
        assert!(is_broadcast_or_multicast("FF:FF:FF:FF:FF:FF"));
        assert!(is_broadcast_or_multicast("01-00-5e-00-00-16"));
        assert!(is_broadcast_or_multicast("01:00:5E:7F:FF:FA"));
        assert!(is_broadcast_or_multicast("33-33-00-00-00-01"));
        assert!(is_broadcast_or_multicast("00-00-00-00-00-00"));
        assert!(is_broadcast_or_multicast("invalida"));

        assert!(!is_broadcast_or_multicast("a4-2b-8c-11-22-33"));
        assert!(!is_broadcast_or_multicast("02-00-00-00-00-01"));
    }

    #[test]
    fn parsea_fixture_espanol_con_acentos() {
        let entries = parse_arp_output(
            SPANISH_FIXTURE,
            Ipv4Addr::new(192, 168, 1, 10),
            24,
            Some("aa-bb-cc-dd-ee-ff"),
            Some(Ipv4Addr::new(192, 168, 1, 1)),
        );

        let ips: Vec<&str> = entries.iter().map(|entry| entry.ip.as_str()).collect();
        assert_eq!(ips, vec!["192.168.1.1", "192.168.1.10", "192.168.1.20", "192.168.1.30"]);

        let gateway = entries.iter().find(|entry| entry.ip == "192.168.1.1").unwrap();
        assert!(gateway.is_gateway);
        assert!(!gateway.is_local);
        assert!(!gateway.is_static);
        assert_eq!(gateway.mac_address, "A4:2B:8C:11:22:33");

        let local = entries.iter().find(|entry| entry.ip == "192.168.1.10").unwrap();
        assert!(local.is_local);
        assert!(!local.is_gateway);
        assert_eq!(local.mac_address, "AA:BB:CC:DD:EE:FF");

        let dynamic = entries.iter().find(|entry| entry.ip == "192.168.1.20").unwrap();
        assert!(!dynamic.is_static);
        assert_eq!(dynamic.mac_address, "F4:F2:6D:11:22:33");
        assert_eq!(dynamic.vendor.as_deref(), Some("TP-Link Technologies Co.,Ltd."));

        let static_entry = entries.iter().find(|entry| entry.ip == "192.168.1.30").unwrap();
        assert!(static_entry.is_static);
        assert_eq!(static_entry.mac_address, "02:00:00:00:00:01");
    }

    #[test]
    fn parsea_fixture_ingles() {
        let entries = parse_arp_output(
            ENGLISH_FIXTURE,
            Ipv4Addr::new(192, 168, 0, 5),
            24,
            Some("AA:BB:CC:DD:EE:FF"),
            Some(Ipv4Addr::new(192, 168, 0, 1)),
        );

        let ips: Vec<&str> = entries.iter().map(|entry| entry.ip.as_str()).collect();
        assert_eq!(ips, vec!["192.168.0.1", "192.168.0.5", "192.168.0.8"]);

        let gateway = entries.iter().find(|entry| entry.ip == "192.168.0.1").unwrap();
        assert!(gateway.is_gateway);
        assert_eq!(gateway.mac_address, "00:1A:2B:3C:4D:5E");

        let local = entries.iter().find(|entry| entry.ip == "192.168.0.5").unwrap();
        assert!(local.is_local);

        let static_entry = entries.iter().find(|entry| entry.ip == "192.168.0.8").unwrap();
        assert!(static_entry.is_static);
    }

    #[test]
    fn parsea_espanol_sin_acentos() {
        let entries = parse_arp_output(
            SPANISH_NO_ACCENTS_FIXTURE,
            Ipv4Addr::new(192, 168, 1, 10),
            24,
            Some("aa-bb-cc-dd-ee-ff"),
            Some(Ipv4Addr::new(192, 168, 1, 1)),
        );

        assert_eq!(entries.len(), 3);
        let gateway = entries.iter().find(|entry| entry.ip == "192.168.1.1").unwrap();
        assert!(!gateway.is_static);
        let static_entry = entries.iter().find(|entry| entry.ip == "192.168.1.60").unwrap();
        assert!(static_entry.is_static);
        assert_eq!(static_entry.mac_address, "00:11:22:33:44:55");
    }

    #[test]
    fn sobrescribe_entrada_local_con_mac_propia() {
        let fixture = "\
Interfaz: 192.168.1.10 --- 0xa
  Dirección Internet      Dirección física      Tipo
  192.168.1.10            11-22-33-44-55-66     dinámico
";
        let entries = parse_arp_output(
            fixture,
            Ipv4Addr::new(192, 168, 1, 10),
            24,
            Some("aa-bb-cc-dd-ee-ff"),
            None,
        );

        assert_eq!(entries.len(), 1);
        assert!(entries[0].is_local);
        assert_eq!(entries[0].mac_address, "AA:BB:CC:DD:EE:FF");
    }
}
