//! Ping sweep concurrente sobre una subred IPv4 en Windows.
//!
//! Usa `IcmpSendEcho` de `IpHelper` (crate `windows`) sin invocar `ping.exe`,
//! sin crear ventanas de consola y sin privilegios de Administrador. La
//! concurrencia se acota con `tokio::sync::Semaphore` y el progreso se emite
//! de forma throttled mediante un callback.

use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::sync::{mpsc, Semaphore};

use crate::network::interface::{
    enumerate_hosts, subnet_size_warning, usable_host_count, MAX_DIRECT_SCAN_PREFIX_LENGTH,
};

/// Concurrencia por defecto del ping sweep (dentro del rango recomendado 48–64).
pub const DEFAULT_MAX_CONCURRENCY: usize = 64;

/// Tope máximo de sondas simultáneas permitido.
pub const MAX_ALLOWED_CONCURRENCY: usize = 64;

/// Timeout por host por defecto en milisegundos (rango recomendado 400–600 ms).
pub const DEFAULT_PING_TIMEOUT_MS: u32 = 500;

/// Timeout mínimo por host en milisegundos.
pub const MIN_PING_TIMEOUT_MS: u32 = 400;

/// Timeout máximo por host en milisegundos.
pub const MAX_PING_TIMEOUT_MS: u32 = 600;

/// Emitir progreso como máximo cada N hosts completados.
pub const PROGRESS_HOST_BATCH: usize = 16;

/// Emitir progreso como máximo cada este intervalo (además del lote de hosts).
pub const PROGRESS_INTERVAL_MS: u64 = 100;

/// Límite defensivo para confirmaciones explícitas de subredes muy grandes.
const MAX_CONFIRMED_HOSTS: u64 = 1_048_576;

/// Opciones de ejecución del ping sweep.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanOptions {
    /// Sondas ICMP simultáneas (se acota a `1..=MAX_ALLOWED_CONCURRENCY`).
    pub max_concurrency: usize,
    /// Timeout por sonda en milisegundos (se acota a 400–600 ms).
    pub timeout_ms: u32,
    /// Permite explícitamente escanear subredes mayores a `/22`.
    pub allow_large_subnet: bool,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            max_concurrency: DEFAULT_MAX_CONCURRENCY,
            timeout_ms: DEFAULT_PING_TIMEOUT_MS,
            allow_large_subnet: false,
        }
    }
}

impl ScanOptions {
    /// Opciones con los valores recomendados por defecto.
    pub fn new() -> Self {
        Self::default()
    }

    /// Concurrencia efectiva acotada al máximo permitido.
    pub fn effective_concurrency(&self) -> usize {
        self.max_concurrency.clamp(1, MAX_ALLOWED_CONCURRENCY)
    }

    /// Timeout efectivo acotado al rango 400–600 ms.
    pub fn effective_timeout_ms(&self) -> u32 {
        self.timeout_ms
            .clamp(MIN_PING_TIMEOUT_MS, MAX_PING_TIMEOUT_MS)
    }
}

/// Resultado individual de una sonda ICMP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub ip: String,
    pub alive: bool,
    pub rtt_ms: Option<u32>,
}

/// Evento de progreso entregado al callback throttled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scanned: usize,
    pub total: usize,
    pub ip: String,
    pub alive: bool,
    pub rtt_ms: Option<u32>,
}

/// Calcula los hosts a sondear respetando la salvaguarda de subredes `> /22`.
///
/// Para prefijos menores a `/22` (subredes más grandes) devuelve un error con
/// la advertencia correspondiente salvo que `allow_large_subnet` sea `true`.
pub fn scan_hosts(
    ip: Ipv4Addr,
    prefix_length: u8,
    allow_large_subnet: bool,
) -> Result<Vec<Ipv4Addr>, String> {
    if prefix_length > 32 {
        return Err(format!(
            "Prefijo IPv4 inválido: /{prefix_length} (máximo /32)."
        ));
    }

    let is_large_subnet = prefix_length < MAX_DIRECT_SCAN_PREFIX_LENGTH;
    if is_large_subnet && !allow_large_subnet {
        return Err(subnet_size_warning(prefix_length).unwrap_or_else(|| {
            format!("La subred /{prefix_length} es mayor a /22; se requiere confirmación explícita.")
        }));
    }

    if is_large_subnet && usable_host_count(prefix_length) > MAX_CONFIRMED_HOSTS {
        return Err(format!(
            "La subred /{prefix_length} contiene {} hosts; acote el escaneo (por ejemplo al /24 del gateway).",
            usable_host_count(prefix_length)
        ));
    }

    Ok(enumerate_hosts(ip, prefix_length))
}

/// Ejecuta una sonda ICMP (`IcmpSendEcho`) contra una IPv4.
///
/// Devuelve `alive = true` y el RTT en milisegundos cuando hay respuesta
/// `IP_SUCCESS`. En plataformas no Windows no hay implementación y devuelve
/// `alive = false`.
pub fn ping_host(ip: Ipv4Addr, timeout_ms: u32) -> PingResult {
    let rtt_ms = icmp_send_echo(ip, timeout_ms);
    PingResult {
        ip: ip.to_string(),
        alive: rtt_ms.is_some(),
        rtt_ms,
    }
}

#[cfg(windows)]
fn icmp_send_echo(ip: Ipv4Addr, timeout_ms: u32) -> Option<u32> {
    use core::ffi::c_void;

    use windows::Win32::NetworkManagement::IpHelper::{
        IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
    };

    const PAYLOAD: &[u8] = b"NetDock!";

    let handle = unsafe { IcmpCreateFile() }.ok()?;

    // Buffer alineado a 8 bytes con espacio suficiente para ICMP_ECHO_REPLY + payload.
    let mut reply_buffer = [0u64; 16];
    let reply_size = (reply_buffer.len() * std::mem::size_of::<u64>()) as u32;

    let replies = unsafe {
        IcmpSendEcho(
            handle,
            u32::from(ip),
            PAYLOAD.as_ptr() as *const c_void,
            PAYLOAD.len() as u16,
            None,
            reply_buffer.as_mut_ptr() as *mut c_void,
            reply_size,
            timeout_ms,
        )
    };

    let rtt_ms = if replies > 0 {
        let reply = unsafe { &*(reply_buffer.as_ptr() as *const ICMP_ECHO_REPLY) };
        if reply.Status == 0 {
            Some(reply.RoundTripTime)
        } else {
            None
        }
    } else {
        None
    };

    let _ = unsafe { IcmpCloseHandle(handle) };
    rtt_ms
}

#[cfg(not(windows))]
fn icmp_send_echo(_ip: Ipv4Addr, _timeout_ms: u32) -> Option<u32> {
    None
}

/// Realiza el ping sweep concurrente sobre la subred y devuelve un resultado
/// por host (ordenado por IP), incluyendo los hosts sin respuesta.
///
/// La concurrencia está acotada por `ScanOptions::effective_concurrency()` y el
/// callback `on_progress` se invoca de forma throttled (cada 16 hosts, cada
/// 100 ms y siempre al finalizar).
pub async fn scan_subnet<F>(
    local_ip: Ipv4Addr,
    prefix_length: u8,
    options: &ScanOptions,
    mut on_progress: F,
) -> Result<Vec<PingResult>, String>
where
    F: FnMut(&ScanProgress),
{
    let hosts = scan_hosts(local_ip, prefix_length, options.allow_large_subnet)?;
    let total = hosts.len();
    if total == 0 {
        return Ok(Vec::new());
    }

    let concurrency = options.effective_concurrency();
    let timeout_ms = options.effective_timeout_ms();
    let semaphore = Arc::new(Semaphore::new(concurrency));
    let (sender, mut receiver) = mpsc::unbounded_channel::<PingResult>();

    for host in hosts {
        let semaphore = Arc::clone(&semaphore);
        let sender = sender.clone();

        tokio::spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return;
            };

            let result = match tokio::task::spawn_blocking(move || ping_host(host, timeout_ms)).await
            {
                Ok(result) => result,
                Err(_) => PingResult {
                    ip: host.to_string(),
                    alive: false,
                    rtt_ms: None,
                },
            };

            let _ = sender.send(result);
        });
    }

    // Cierra el canal cuando todas las tareas hayan terminado.
    drop(sender);

    let mut results = Vec::with_capacity(total);
    let mut scanned = 0usize;
    let mut last_emitted = 0usize;
    let mut last_emit_at = Instant::now();

    while let Some(result) = receiver.recv().await {
        scanned += 1;
        let is_last = scanned == total;
        let batch_due = scanned - last_emitted >= PROGRESS_HOST_BATCH;
        let time_due = last_emit_at.elapsed() >= Duration::from_millis(PROGRESS_INTERVAL_MS);

        if is_last || batch_due || time_due {
            on_progress(&ScanProgress {
                scanned,
                total,
                ip: result.ip.clone(),
                alive: result.alive,
                rtt_ms: result.rtt_ms,
            });
            last_emitted = scanned;
            last_emit_at = Instant::now();
        }

        results.push(result);
    }

    results.sort_by_key(|result| {
        result
            .ip
            .parse::<Ipv4Addr>()
            .map(u32::from)
            .unwrap_or(u32::MAX)
    });

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_async<F: std::future::Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime tokio")
            .block_on(future)
    }

    #[test]
    fn opciones_por_defecto_respetan_rangos() {
        let options = ScanOptions::default();
        assert!((48..=64).contains(&options.max_concurrency));
        assert_eq!(options.effective_concurrency(), DEFAULT_MAX_CONCURRENCY);
        assert!((400..=600).contains(&options.timeout_ms));
        assert_eq!(options.effective_timeout_ms(), DEFAULT_PING_TIMEOUT_MS);
        assert!(!options.allow_large_subnet);

        let clamped = ScanOptions {
            max_concurrency: 500,
            timeout_ms: 50,
            allow_large_subnet: false,
        };
        assert_eq!(clamped.effective_concurrency(), MAX_ALLOWED_CONCURRENCY);
        assert_eq!(clamped.effective_timeout_ms(), MIN_PING_TIMEOUT_MS);
    }

    #[test]
    fn salvaguarda_rechaza_subredes_mayores_a_slash22() {
        let error = scan_hosts(Ipv4Addr::new(10, 0, 0, 1), 16, false)
            .expect_err("una /16 debe rechazarse sin confirmación");
        assert!(error.contains("1022"));

        let slash22 = scan_hosts(Ipv4Addr::new(10, 0, 0, 1), 22, false)
            .expect("una /22 está permitida");
        assert_eq!(slash22.len(), 1022);

        let slash24 = scan_hosts(Ipv4Addr::new(192, 168, 1, 10), 24, false)
            .expect("una /24 está permitida");
        assert_eq!(slash24.len(), 254);
        assert_eq!(slash24.first(), Some(&Ipv4Addr::new(192, 168, 1, 1)));
        assert_eq!(slash24.last(), Some(&Ipv4Addr::new(192, 168, 1, 254)));
    }

    #[test]
    fn confirmacion_explicita_permite_subred_mayor() {
        let hosts = scan_hosts(Ipv4Addr::new(10, 0, 0, 1), 23, true)
            .expect("una /23 confirmada debe permitirse");
        assert_eq!(hosts.len(), 510);
    }

    #[test]
    fn rechaza_prefijo_invalido() {
        assert!(scan_hosts(Ipv4Addr::new(192, 168, 1, 1), 33, true).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn ping_localhost_responde_con_icmp_send_echo() {
        let result = ping_host(Ipv4Addr::LOCALHOST, MIN_PING_TIMEOUT_MS);
        assert!(result.alive, "IcmpSendEcho debería responder en loopback");
        assert!(result.rtt_ms.is_some());
    }

    #[test]
    fn escaneo_slash32_emite_progreso_final() {
        let options = ScanOptions {
            timeout_ms: MIN_PING_TIMEOUT_MS,
            ..ScanOptions::default()
        };
        let mut eventos = Vec::new();

        let results = run_async(scan_subnet(
            Ipv4Addr::LOCALHOST,
            32,
            &options,
            |progress| eventos.push(progress.clone()),
        ))
        .expect("escaneo /32");

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].ip, "127.0.0.1");
        assert_eq!(eventos.len(), 1);
        assert_eq!(eventos[0].scanned, 1);
        assert_eq!(eventos[0].total, 1);
        assert_eq!(eventos[0].ip, "127.0.0.1");
    }

    #[test]
    fn escaneo_respeta_salvaguarda_antes_de_lanzar_tareas() {
        let mut llamadas = 0usize;
        let result = run_async(scan_subnet(
            Ipv4Addr::new(10, 0, 0, 1),
            16,
            &ScanOptions::default(),
            |_| llamadas += 1,
        ));
        assert!(result.is_err());
        assert_eq!(llamadas, 0);
    }
}
