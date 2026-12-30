//! Auto-detección del adaptador de red activo, subred CIDR y gateway en Windows.
//!
//! Usa la API nativa `GetAdaptersAddresses` / `GetBestRoute` de `IpHelper`
//! (sin subprocesos, sin consolas CMD y sin privilegios de Administrador).

use std::net::Ipv4Addr;

use serde::Serialize;

#[cfg(windows)]
use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
#[cfg(windows)]
use windows::Win32::NetworkManagement::IpHelper::{
    GetAdaptersAddresses, GetBestRoute, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST,
    GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, IF_TYPE_PPP, IF_TYPE_TUNNEL,
    IP_ADAPTER_ADDRESSES_LH, MIB_IPFORWARDROW,
};
#[cfg(windows)]
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
#[cfg(windows)]
use windows::Win32::Networking::WinSock::{
    SOCKADDR_IN, SOCKET_ADDRESS, AF_INET,
};

/// Prefijo mínimo admitido para un escaneo directo sin advertencia.
///
/// `/22` equivale a 1022 hosts utilizables; prefijos menores (subredes más
/// grandes, p. ej. `/16`) deben advertir al usuario antes de escanear.
pub const MAX_DIRECT_SCAN_PREFIX_LENGTH: u8 = 22;

/// Número de hosts utilizables (excluye red y broadcast) para un prefijo IPv4.
pub fn usable_host_count(prefix_length: u8) -> u64 {
    match prefix_length.min(32) {
        32 => 1,
        31 => 2,
        prefix => (1u64 << (32 - prefix)) - 2,
    }
}

/// Devuelve una advertencia cuando la subred es mayor a `/22`.
pub fn subnet_size_warning(prefix_length: u8) -> Option<String> {
    let prefix = prefix_length.min(32);
    if prefix < MAX_DIRECT_SCAN_PREFIX_LENGTH {
        Some(format!(
            "La subred /{} contiene {} hosts utilizables (más de 1022). \
             Se recomienda acotar el escaneo al rango /24 del gateway o confirmar explícitamente.",
            prefix,
            usable_host_count(prefix)
        ))
    } else {
        None
    }
}

fn prefix_mask(prefix_length: u8) -> u32 {
    let prefix = prefix_length.min(32);
    if prefix == 0 {
        0
    } else {
        u32::MAX << (32 - prefix)
    }
}

/// Dirección de red IPv4 calculada a partir de una IP y su prefijo CIDR.
pub fn ipv4_network_address(ip: Ipv4Addr, prefix_length: u8) -> Ipv4Addr {
    Ipv4Addr::from(u32::from(ip) & prefix_mask(prefix_length))
}

/// Cadena CIDR normalizada, por ejemplo `192.168.1.0/24`.
pub fn cidr_string(ip: Ipv4Addr, prefix_length: u8) -> String {
    let prefix = prefix_length.min(32);
    format!("{}/{}", ipv4_network_address(ip, prefix), prefix)
}

/// Enumera las IPs utilizables de la subred (excluye red y broadcast).
///
/// Para prefijos `/31` y `/32` se sigue la convención de enlaces punto a punto:
/// `/31` devuelve sus 2 direcciones y `/32` devuelve la dirección indicada.
pub fn enumerate_hosts(ip: Ipv4Addr, prefix_length: u8) -> Vec<Ipv4Addr> {
    let prefix = prefix_length.min(32);
    let ip_u32 = u32::from(ip);
    let mask = prefix_mask(prefix);
    let network = ip_u32 & mask;
    let broadcast = network | !mask;

    match prefix {
        32 => vec![Ipv4Addr::from(ip_u32)],
        31 => vec![Ipv4Addr::from(network), Ipv4Addr::from(broadcast)],
        _ => {
            let count = broadcast.saturating_sub(network).saturating_sub(1);
            (1..=count)
                .map(|offset| Ipv4Addr::from(network + offset))
                .collect()
        }
    }
}

/// Estructura pública serializable consumida por el frontend (`NetworkInterface`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInterface {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub mac_address: Option<String>,
    pub ipv4: String,
    pub prefix_length: u8,
    pub cidr: String,
    pub gateway: Option<String>,
    pub is_virtual: bool,
    pub is_up: bool,
}

/// Normaliza bytes de MAC a `AA:BB:CC:DD:EE:FF`.
pub fn format_mac(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() || bytes.iter().all(|byte| *byte == 0) {
        return None;
    }
    Some(
        bytes
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<Vec<_>>()
            .join(":"),
    )
}

/// Detecta adaptadores virtuales comunes por nombre/descripción del adaptador.
pub fn is_virtual_adapter(name: &str, description: &str) -> bool {
    const MARKERS: &[&str] = &[
        "wsl", "hyper-v", "vethernet", "docker", "vmware", "virtualbox", "tap", "vpn", "tunnel",
        "loopback", "npcap", "wireguard", "openvpn", "tailscale", "zerotier",
    ];

    let haystack = format!("{name} {description}").to_lowercase();
    MARKERS.iter().any(|marker| haystack.contains(marker))
}

/// Aplica el filtro de adaptadores virtuales respetando `include_virtual`.
fn filter_interfaces(
    interfaces: Vec<NetworkInterface>,
    include_virtual: bool,
) -> Vec<NetworkInterface> {
    if include_virtual {
        interfaces
    } else {
        interfaces
            .into_iter()
            .filter(|interface| !interface.is_virtual)
            .collect()
    }
}

/// Lista los adaptadores de red IPv4 detectados en el equipo.
///
/// Con `include_virtual = false` se ocultan los adaptadores virtuales comunes;
/// con `true` se incluyen etiquetados con `is_virtual = true`.
pub fn list_network_interfaces(include_virtual: bool) -> Result<Vec<NetworkInterface>, String> {
    #[cfg(windows)]
    {
        let adapters = enumerate_windows_adapters()?;
        Ok(filter_interfaces(adapters, include_virtual))
    }

    #[cfg(not(windows))]
    {
        let _ = include_virtual;
        Err("La detección de interfaces solo está implementada para Windows.".to_string())
    }
}

#[cfg(windows)]
fn sockaddr_ipv4(socket_address: SOCKET_ADDRESS) -> Option<Ipv4Addr> {
    if socket_address.lpSockaddr.is_null() {
        return None;
    }
    unsafe {
        if (*socket_address.lpSockaddr).sa_family != AF_INET {
            return None;
        }
        let sin = &*(socket_address.lpSockaddr as *const SOCKADDR_IN);
        let octets = sin.sin_addr.S_un.S_un_b;
        Some(Ipv4Addr::new(octets.s_b1, octets.s_b2, octets.s_b3, octets.s_b4))
    }
}

#[cfg(windows)]
fn wide_to_string(value: windows::core::PWSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    unsafe { value.to_string().unwrap_or_default() }
}

#[cfg(windows)]
fn narrow_to_string(value: windows::core::PSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    unsafe { value.to_string().unwrap_or_default() }
}

#[cfg(windows)]
fn find_ipv4_unicast(adapter: &IP_ADAPTER_ADDRESSES_LH) -> Option<(Ipv4Addr, u8)> {
    let mut fallback = None;
    let mut current = adapter.FirstUnicastAddress;

    while !current.is_null() {
        let unicast = unsafe { &*current };
        if let Some(ip) = sockaddr_ipv4(unicast.Address) {
            if !ip.is_loopback() && !ip.is_unspecified() {
                let prefix = unicast.OnLinkPrefixLength.min(32);
                if !ip.is_link_local() {
                    return Some((ip, prefix));
                }
                if fallback.is_none() {
                    fallback = Some((ip, prefix));
                }
            }
        }
        current = unicast.Next;
    }

    fallback
}

#[cfg(windows)]
fn find_ipv4_gateway(adapter: &IP_ADAPTER_ADDRESSES_LH) -> Option<Ipv4Addr> {
    let mut current = adapter.FirstGatewayAddress;

    while !current.is_null() {
        let gateway = unsafe { &*current };
        if let Some(ip) = sockaddr_ipv4(gateway.Address) {
            if !ip.is_unspecified() && !ip.is_loopback() {
                return Some(ip);
            }
        }
        current = gateway.Next;
    }

    None
}

#[cfg(windows)]
fn best_default_route() -> Option<(u32, Ipv4Addr)> {
    let mut row = MIB_IPFORWARDROW::default();
    let result = unsafe { GetBestRoute(0, None, &mut row) };
    if result != 0 || row.dwForwardNextHop == 0 {
        return None;
    }
    let gateway = Ipv4Addr::from(row.dwForwardNextHop.to_ne_bytes());
    if gateway.is_unspecified() {
        None
    } else {
        Some((row.dwForwardIfIndex, gateway))
    }
}

#[cfg(windows)]
fn enumerate_windows_adapters() -> Result<Vec<NetworkInterface>, String> {
    let flags = GAA_FLAG_INCLUDE_GATEWAYS
        | GAA_FLAG_SKIP_ANYCAST
        | GAA_FLAG_SKIP_MULTICAST
        | GAA_FLAG_SKIP_DNS_SERVER;

    let mut size: u32 = 16 * 1024;
    let buffer: Vec<u64>;

    loop {
        // Vec<u64> garantiza alineación suficiente para las estructuras Win32.
        let mut candidate = vec![
            0u64;
            (size as usize + std::mem::size_of::<u64>() - 1) / std::mem::size_of::<u64>()
        ];
        let mut requested_size = (candidate.len() * std::mem::size_of::<u64>()) as u32;
        let result = unsafe {
            GetAdaptersAddresses(
                AF_INET.0 as u32,
                flags,
                None,
                Some(candidate.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH),
                &mut requested_size,
            )
        };

        if result == 0 {
            buffer = candidate;
            break;
        }
        if result == ERROR_BUFFER_OVERFLOW.0 {
            size = requested_size.max(size);
            continue;
        }
        // ERROR_NO_DATA (232): no hay adaptadores IPv4 disponibles.
        if result == 232 {
            return Ok(Vec::new());
        }
        return Err(format!(
            "GetAdaptersAddresses falló con código de error {result}."
        ));
    }

    let best_route = best_default_route();
    let mut indexed_interfaces: Vec<(u32, u32, NetworkInterface)> = Vec::new();
    let mut current = buffer.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;

    while !current.is_null() {
        let adapter = unsafe { &*current };

        let if_index = unsafe { adapter.Anonymous1.Anonymous.IfIndex };
        let friendly_name = wide_to_string(adapter.FriendlyName);
        let description = wide_to_string(adapter.Description);
        let adapter_name = narrow_to_string(adapter.AdapterName);

        if let Some((ipv4, prefix_length)) = find_ipv4_unicast(adapter) {
            let name = if friendly_name.is_empty() {
                if description.is_empty() {
                    format!("Interfaz {if_index}")
                } else {
                    description.clone()
                }
            } else {
                friendly_name
            };
            let id = if adapter_name.is_empty() {
                name.clone()
            } else {
                adapter_name
            };

            let mac_len = (adapter.PhysicalAddressLength as usize).min(adapter.PhysicalAddress.len());
            let mac_address = format_mac(&adapter.PhysicalAddress[..mac_len]);

            let is_up = adapter.OperStatus == IfOperStatusUp;
            let is_virtual = is_virtual_adapter(&name, &description)
                || adapter.IfType == IF_TYPE_TUNNEL
                || adapter.IfType == IF_TYPE_PPP
                || adapter.IfType == 24; // IF_TYPE_SOFTWARE_LOOPBACK

            let gateway = find_ipv4_gateway(adapter).or_else(|| {
                best_route
                    .filter(|(route_index, _)| *route_index == if_index)
                    .map(|(_, gateway)| gateway)
            });

            let network_interface = NetworkInterface {
                id,
                name,
                description: if description.is_empty() {
                    None
                } else {
                    Some(description)
                },
                mac_address,
                ipv4: ipv4.to_string(),
                prefix_length,
                cidr: cidr_string(ipv4, prefix_length),
                gateway: gateway.map(|gateway| gateway.to_string()),
                is_virtual,
                is_up,
            };

            let rank = if best_route.map(|(index, _)| index) == Some(if_index) {
                0
            } else if is_up && network_interface.gateway.is_some() {
                1
            } else if is_up {
                2
            } else {
                3
            };
            indexed_interfaces.push((rank, if_index, network_interface));
        }

        current = adapter.Next;
    }

    indexed_interfaces.sort_by_key(|(rank, if_index, interface)| {
        (
            *rank,
            interface.is_virtual,
            *if_index,
        )
    });

    Ok(indexed_interfaces
        .into_iter()
        .map(|(_, _, interface)| interface)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_interface(id: &str, name: &str, is_virtual: bool) -> NetworkInterface {
        NetworkInterface {
            id: id.to_string(),
            name: name.to_string(),
            description: None,
            mac_address: Some("AA:BB:CC:DD:EE:FF".to_string()),
            ipv4: "192.168.1.10".to_string(),
            prefix_length: 24,
            cidr: "192.168.1.0/24".to_string(),
            gateway: Some("192.168.1.1".to_string()),
            is_virtual,
            is_up: true,
        }
    }

    #[test]
    fn cidr_calcula_direccion_de_red() {
        let ip = Ipv4Addr::new(192, 168, 1, 37);
        assert_eq!(cidr_string(ip, 24), "192.168.1.0/24");
        assert_eq!(cidr_string(Ipv4Addr::new(10, 0, 15, 200), 28), "10.0.15.192/28");
        assert_eq!(ipv4_network_address(Ipv4Addr::new(172, 16, 5, 9), 16), Ipv4Addr::new(172, 16, 0, 0));
    }

    #[test]
    fn enumera_hosts_para_slash24() {
        let hosts = enumerate_hosts(Ipv4Addr::new(192, 168, 1, 42), 24);
        assert_eq!(hosts.len(), 254);
        assert_eq!(hosts.first(), Some(&Ipv4Addr::new(192, 168, 1, 1)));
        assert_eq!(hosts.last(), Some(&Ipv4Addr::new(192, 168, 1, 254)));
        assert!(!hosts.contains(&Ipv4Addr::new(192, 168, 1, 0)));
        assert!(!hosts.contains(&Ipv4Addr::new(192, 168, 1, 255)));
    }

    #[test]
    fn enumera_hosts_para_slash28() {
        let hosts = enumerate_hosts(Ipv4Addr::new(192, 168, 1, 130), 28);
        assert_eq!(hosts.len(), 14);
        assert_eq!(hosts.first(), Some(&Ipv4Addr::new(192, 168, 1, 129)));
        assert_eq!(hosts.last(), Some(&Ipv4Addr::new(192, 168, 1, 142)));
    }

    #[test]
    fn advierte_subredes_mayores_a_slash22() {
        assert!(subnet_size_warning(16).is_some());
        assert!(subnet_size_warning(8).unwrap().contains("1022"));
        assert!(subnet_size_warning(22).is_none());
        assert!(subnet_size_warning(24).is_none());
        assert!(subnet_size_warning(28).is_none());
        assert_eq!(usable_host_count(22), 1022);
        assert_eq!(usable_host_count(24), 254);
        assert_eq!(usable_host_count(28), 14);
    }

    #[test]
    fn detecta_adaptadores_virtuales_comunes() {
        assert!(is_virtual_adapter("vEthernet (WSL)", "Hyper-V Virtual Ethernet Adapter"));
        assert!(is_virtual_adapter("vEthernet (Default Switch)", "Hyper-V Virtual Ethernet Adapter"));
        assert!(is_virtual_adapter("Docker Desktop", "Docker NAT"));
        assert!(is_virtual_adapter("VMware Network Adapter VMnet8", "VMware Virtual Ethernet Adapter"));
        assert!(is_virtual_adapter("VirtualBox Host-Only Network", "VirtualBox Host-Only Ethernet Adapter"));
        assert!(is_virtual_adapter("TAP-Windows Adapter V9", "TAP-Windows Adapter V9"));
        assert!(is_virtual_adapter("VPN", "WireGuard Tunnel"));

        assert!(!is_virtual_adapter("Wi-Fi", "Intel(R) Wi-Fi 6 AX200 160MHz"));
        assert!(!is_virtual_adapter("Ethernet", "Realtek PCIe GbE Family Controller"));
        assert!(!is_virtual_adapter("Ethernet 2", "Intel(R) Ethernet Connection I219-V"));
    }

    #[test]
    fn filtro_oculta_o_incluye_virtuales() {
        let interfaces = vec![
            sample_interface("physical", "Wi-Fi", false),
            sample_interface("virtual", "vEthernet (WSL)", true),
        ];

        let without_virtual = filter_interfaces(interfaces.clone(), false);
        assert_eq!(without_virtual.len(), 1);
        assert_eq!(without_virtual[0].id, "physical");

        let with_virtual = filter_interfaces(interfaces, true);
        assert_eq!(with_virtual.len(), 2);
        assert!(with_virtual.iter().any(|interface| interface.is_virtual));
    }

    #[test]
    fn normaliza_direccion_mac() {
        assert_eq!(
            format_mac(&[0xaa, 0xbb, 0x0c, 0xdd, 0xee, 0xff]),
            Some("AA:BB:0C:DD:EE:FF".to_string())
        );
        assert_eq!(format_mac(&[0, 0, 0, 0, 0, 0]), None);
        assert_eq!(format_mac(&[]), None);
    }
}
