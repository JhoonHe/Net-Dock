//! Motor de speedtest con trait `SpeedtestProvider` e implementación Cloudflare.
//!
//! El proveedor `cloudflare` usa `speed.cloudflare.com/__down` y
//! `speed.cloudflare.com/__up` vía `reqwest` + `rustls` (SPEC.md §4.3):
//! 1. Ping/jitter con solicitudes ligeras secuenciales.
//! 2. Descarga con flujos paralelos y tamaños escalonados.
//! 3. Subida con flujos paralelos y payloads aleatorios no comprimibles.
//! 4. Cancelación cooperativa con `tokio_util::sync::CancellationToken`.

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

/// Endpoints públicos de Cloudflare usados por el proveedor.
pub const CLOUDFLARE_DOWN_URL: &str = "https://speed.cloudflare.com/__down";
pub const CLOUDFLARE_UP_URL: &str = "https://speed.cloudflare.com/__up";
pub const CLOUDFLARE_META_URL: &str = "https://speed.cloudflare.com/meta";

/// Tamaños escalonados por flujo de descarga (bytes por solicitud).
const DOWNLOAD_STREAM_SIZES: [u64; 4] = [2_000_000, 5_000_000, 10_000_000, 25_000_000];

/// Tamaños escalonados por flujo de subida (payload no comprimible).
const UPLOAD_STREAM_SIZES: [usize; 4] = [64 * 1024, 128 * 1024, 256 * 1024, 512 * 1024];

const PING_PROGRESS_END: f64 = 15.0;
const DOWNLOAD_PROGRESS_END: f64 = 60.0;
const UPLOAD_PROGRESS_END: f64 = 100.0;

/// Configuración de una prueba de velocidad.
#[derive(Debug, Clone)]
pub struct SpeedtestConfig {
    pub ping_requests: usize,
    pub phase_duration: Duration,
    pub progress_interval: Duration,
    pub parallel_streams: usize,
    pub request_timeout: Duration,
    pub ping_timeout: Duration,
}

impl Default for SpeedtestConfig {
    fn default() -> Self {
        Self {
            ping_requests: 10,
            phase_duration: Duration::from_secs(7),
            progress_interval: Duration::from_millis(150),
            parallel_streams: 4,
            request_timeout: Duration::from_secs(15),
            ping_timeout: Duration::from_secs(5),
        }
    }
}

/// Etapa activa del speedtest (contrato `speedtest:progress`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SpeedtestStage {
    Ping,
    Download,
    Upload,
}

/// Progreso emitido durante la prueba (`speedtest:progress`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedtestProgress {
    pub stage: SpeedtestStage,
    pub progress_pct: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_mbps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ping_ms: Option<f64>,
}

/// Resultado completo de la medición (sin `id` ni persistencia).
#[derive(Debug, Clone, PartialEq)]
pub struct SpeedtestMeasurement {
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub packet_loss_pct: f64,
    pub server_name: Option<String>,
    pub server_location: Option<String>,
    pub isp: Option<String>,
    pub provider: String,
}

/// Errores del motor de speedtest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SpeedtestError {
    Cancelled,
    Network(String),
    InvalidData(String),
}

impl std::fmt::Display for SpeedtestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SpeedtestError::Cancelled => write!(f, "prueba de velocidad cancelada"),
            SpeedtestError::Network(message) => write!(f, "error de red: {message}"),
            SpeedtestError::InvalidData(message) => write!(f, "datos inválidos: {message}"),
        }
    }
}

impl std::error::Error for SpeedtestError {}

/// Abstracción intercambiable de proveedores de speedtest (SPEC.md §4.3).
pub trait SpeedtestProvider: Send + Sync {
    /// Identificador corto del proveedor (p. ej. `"cloudflare"`).
    fn name(&self) -> &str;

    /// Ejecuta la medición completa de forma cancelable.
    fn run<'a>(
        &'a self,
        cancel: &'a CancellationToken,
        on_progress: &'a (dyn Fn(SpeedtestProgress) + Send + Sync),
    ) -> Pin<
        Box<dyn Future<Output = Result<SpeedtestMeasurement, SpeedtestError>> + Send + 'a>,
    >;
}

/// Convierte bytes transferidos en Mbps.
pub fn bytes_to_mbps(bytes: u64, elapsed: Duration) -> f64 {
    let seconds = elapsed.as_secs_f64();
    if bytes == 0 || seconds <= 0.0 {
        return 0.0;
    }
    bytes as f64 * 8.0 / seconds / 1_000_000.0
}

/// Calcula RTT promedio y jitter (media de diferencias absolutas consecutivas).
pub fn compute_ping_stats(samples_ms: &[f64]) -> (f64, f64) {
    if samples_ms.is_empty() {
        return (0.0, 0.0);
    }
    let average = samples_ms.iter().sum::<f64>() / samples_ms.len() as f64;
    let jitter = if samples_ms.len() < 2 {
        0.0
    } else {
        samples_ms
            .windows(2)
            .map(|pair| (pair[1] - pair[0]).abs())
            .sum::<f64>()
            / (samples_ms.len() - 1) as f64
    };
    (average, jitter)
}

/// Genera un payload pseudoaleatorio no comprimible del tamaño pedido.
pub fn generate_incompressible_payload(size: usize, seed: u64) -> Vec<u8> {
    let mut state = if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed };
    let mut output = Vec::with_capacity(size);
    while output.len() < size {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        let bytes = state.to_le_bytes();
        let remaining = size - output.len();
        let take = remaining.min(bytes.len());
        output.extend_from_slice(&bytes[..take]);
    }
    output
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

async fn cancellable_sleep(
    cancel: &CancellationToken,
    duration: Duration,
) -> Result<(), SpeedtestError> {
    if cancel.is_cancelled() {
        return Err(SpeedtestError::Cancelled);
    }
    tokio::select! {
        _ = cancel.cancelled() => Err(SpeedtestError::Cancelled),
        _ = tokio::time::sleep(duration) => Ok(()),
    }
}

#[derive(Debug, Default)]
struct CloudflareMeta {
    server_location: Option<String>,
    isp: Option<String>,
}

/// Proveedor principal respaldado por los endpoints públicos de Cloudflare.
pub struct CloudflareProvider {
    client: reqwest::Client,
    config: SpeedtestConfig,
}

impl CloudflareProvider {
    /// Construye el proveedor con la configuración indicada.
    pub fn new(config: SpeedtestConfig) -> Result<Self, SpeedtestError> {
        let client = reqwest::Client::builder()
            .timeout(config.request_timeout)
            .connect_timeout(Duration::from_secs(5))
            .user_agent("NetDock/0.1 speedtest")
            .build()
            .map_err(|error| SpeedtestError::Network(error.to_string()))?;
        Ok(Self { client, config })
    }

    /// Construye el proveedor con los valores por defecto de SPEC.md §4.3.
    pub fn with_default_config() -> Result<Self, SpeedtestError> {
        Self::new(SpeedtestConfig::default())
    }

    async fn fetch_meta(&self, cancel: &CancellationToken) -> Option<CloudflareMeta> {
        if cancel.is_cancelled() {
            return None;
        }
        let request = self
            .client
            .get(CLOUDFLARE_META_URL)
            .timeout(Duration::from_secs(2))
            .send();
        let response = tokio::select! {
            _ = cancel.cancelled() => return None,
            result = request => result.ok()?,
        };
        if !response.status().is_success() {
            return None;
        }
        let text = tokio::select! {
            _ = cancel.cancelled() => return None,
            result = response.text() => result.ok()?,
        };
        let value: serde_json::Value = serde_json::from_str(&text).ok()?;

        let city = value.get("city").and_then(|item| item.as_str());
        let country = value.get("country").and_then(|item| item.as_str());
        let colo = value.get("colo").and_then(|item| item.as_str());
        let server_location = match (city, country) {
            (Some(city), Some(country)) if !city.is_empty() && !country.is_empty() => {
                Some(format!("{city}, {country}"))
            }
            (Some(city), _) if !city.is_empty() => Some(city.to_string()),
            (_, Some(country)) if !country.is_empty() => Some(country.to_string()),
            _ => colo
                .filter(|value| !value.is_empty())
                .map(|value| format!("Cloudflare {value}")),
        };
        let isp = value
            .get("asOrganization")
            .and_then(|item| item.as_str())
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        Some(CloudflareMeta {
            server_location,
            isp,
        })
    }

    async fn run_ping(
        &self,
        cancel: &CancellationToken,
        on_progress: &(dyn Fn(SpeedtestProgress) + Send + Sync),
    ) -> Result<(f64, f64, f64), SpeedtestError> {
        let total = self.config.ping_requests.max(1);
        let url = format!("{CLOUDFLARE_DOWN_URL}?bytes=1");
        let mut samples_ms = Vec::with_capacity(total);
        let mut failures = 0_usize;

        for index in 0..total {
            if cancel.is_cancelled() {
                return Err(SpeedtestError::Cancelled);
            }
            let started = Instant::now();
            let attempt = async {
                let response = self.client.get(&url).send().await?;
                let _ = response.bytes().await?;
                Ok::<(), reqwest::Error>(())
            };
            let outcome = tokio::select! {
                _ = cancel.cancelled() => return Err(SpeedtestError::Cancelled),
                result = tokio::time::timeout(self.config.ping_timeout, attempt) => result,
            };
            match outcome {
                Ok(Ok(())) => {
                    samples_ms.push(started.elapsed().as_secs_f64() * 1000.0);
                }
                _ => failures += 1,
            }

            let progress_pct =
                (index + 1) as f64 / total as f64 * PING_PROGRESS_END;
            let current_ping = if samples_ms.is_empty() {
                None
            } else {
                Some(round2(compute_ping_stats(&samples_ms).0))
            };
            on_progress(SpeedtestProgress {
                stage: SpeedtestStage::Ping,
                progress_pct: round2(progress_pct),
                current_mbps: None,
                ping_ms: current_ping,
            });
        }

        if samples_ms.is_empty() {
            return Err(SpeedtestError::Network(
                "no se pudo completar ninguna solicitud de ping".to_string(),
            ));
        }

        let (ping_ms, jitter_ms) = compute_ping_stats(&samples_ms);
        let packet_loss_pct = failures as f64 / total as f64 * 100.0;
        Ok((ping_ms, jitter_ms, packet_loss_pct))
    }

    async fn run_download(
        &self,
        cancel: &CancellationToken,
        on_progress: &(dyn Fn(SpeedtestProgress) + Send + Sync),
    ) -> Result<(u64, Duration), SpeedtestError> {
        if cancel.is_cancelled() {
            return Err(SpeedtestError::Cancelled);
        }
        let phase_start = Instant::now();
        let deadline = phase_start + self.config.phase_duration;
        let total_bytes = Arc::new(AtomicU64::new(0));
        let mut tasks = JoinSet::new();

        let streams = self.config.parallel_streams.max(1);
        for index in 0..streams {
            let client = self.client.clone();
            let token = cancel.clone();
            let bytes = total_bytes.clone();
            let size = DOWNLOAD_STREAM_SIZES[index % DOWNLOAD_STREAM_SIZES.len()];
            tasks.spawn(async move {
                download_worker(client, token, bytes, size, deadline).await
            });
        }

        let mut last_sample_time = phase_start;
        let mut last_sample_bytes = 0_u64;

        loop {
            if cancel.is_cancelled() {
                tasks.abort_all();
                while tasks.join_next().await.is_some() {}
                return Err(SpeedtestError::Cancelled);
            }
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            let tick = self
                .config
                .progress_interval
                .min(deadline.saturating_duration_since(now));

            tokio::select! {
                _ = cancel.cancelled() => {
                    tasks.abort_all();
                    while tasks.join_next().await.is_some() {}
                    return Err(SpeedtestError::Cancelled);
                }
                joined = tasks.join_next() => {
                    match joined {
                        Some(Ok(Err(SpeedtestError::Cancelled))) => {
                            tasks.abort_all();
                            while tasks.join_next().await.is_some() {}
                            return Err(SpeedtestError::Cancelled);
                        }
                        Some(_) => {
                            if Instant::now() >= deadline {
                                break;
                            }
                            continue;
                        }
                        None => break,
                    }
                }
                _ = tokio::time::sleep(tick) => {}
            }

            let now = Instant::now();
            let bytes = total_bytes.load(Ordering::Relaxed);
            let delta = bytes.saturating_sub(last_sample_bytes);
            let mbps = bytes_to_mbps(delta, now.saturating_duration_since(last_sample_time));
            let elapsed_ratio = (now.saturating_duration_since(phase_start).as_secs_f64()
                / self.config.phase_duration.as_secs_f64().max(f64::EPSILON))
            .min(1.0);
            let progress_pct =
                PING_PROGRESS_END + elapsed_ratio * (DOWNLOAD_PROGRESS_END - PING_PROGRESS_END);
            on_progress(SpeedtestProgress {
                stage: SpeedtestStage::Download,
                progress_pct: round2(progress_pct),
                current_mbps: Some(round2(mbps)),
                ping_ms: None,
            });
            last_sample_bytes = bytes;
            last_sample_time = now;
        }

        tasks.abort_all();
        while tasks.join_next().await.is_some() {}

        let elapsed = phase_start.elapsed();
        let bytes = total_bytes.load(Ordering::Relaxed);
        if bytes == 0 {
            return Err(SpeedtestError::Network(
                "no se recibieron datos durante la fase de descarga".to_string(),
            ));
        }
        let average_mbps = bytes_to_mbps(bytes, elapsed);
        on_progress(SpeedtestProgress {
            stage: SpeedtestStage::Download,
            progress_pct: DOWNLOAD_PROGRESS_END,
            current_mbps: Some(round2(average_mbps)),
            ping_ms: None,
        });
        Ok((bytes, elapsed))
    }

    async fn run_upload(
        &self,
        cancel: &CancellationToken,
        on_progress: &(dyn Fn(SpeedtestProgress) + Send + Sync),
    ) -> Result<(u64, Duration), SpeedtestError> {
        if cancel.is_cancelled() {
            return Err(SpeedtestError::Cancelled);
        }
        let phase_start = Instant::now();
        let deadline = phase_start + self.config.phase_duration;
        let total_bytes = Arc::new(AtomicU64::new(0));
        let mut tasks = JoinSet::new();

        let streams = self.config.parallel_streams.max(1);
        for index in 0..streams {
            let client = self.client.clone();
            let token = cancel.clone();
            let bytes = total_bytes.clone();
            let size = UPLOAD_STREAM_SIZES[index % UPLOAD_STREAM_SIZES.len()];
            let payload = generate_incompressible_payload(
                size,
                0xA5A5_5A5A_0000_0001_u64.wrapping_add(index as u64),
            );
            tasks.spawn(async move {
                upload_worker(client, token, bytes, payload, deadline).await
            });
        }

        let mut last_sample_time = phase_start;
        let mut last_sample_bytes = 0_u64;

        loop {
            if cancel.is_cancelled() {
                tasks.abort_all();
                while tasks.join_next().await.is_some() {}
                return Err(SpeedtestError::Cancelled);
            }
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            let tick = self
                .config
                .progress_interval
                .min(deadline.saturating_duration_since(now));

            tokio::select! {
                _ = cancel.cancelled() => {
                    tasks.abort_all();
                    while tasks.join_next().await.is_some() {}
                    return Err(SpeedtestError::Cancelled);
                }
                joined = tasks.join_next() => {
                    match joined {
                        Some(Ok(Err(SpeedtestError::Cancelled))) => {
                            tasks.abort_all();
                            while tasks.join_next().await.is_some() {}
                            return Err(SpeedtestError::Cancelled);
                        }
                        Some(_) => {
                            if Instant::now() >= deadline {
                                break;
                            }
                            continue;
                        }
                        None => break,
                    }
                }
                _ = tokio::time::sleep(tick) => {}
            }

            let now = Instant::now();
            let bytes = total_bytes.load(Ordering::Relaxed);
            let delta = bytes.saturating_sub(last_sample_bytes);
            let mbps = bytes_to_mbps(delta, now.saturating_duration_since(last_sample_time));
            let elapsed_ratio = (now.saturating_duration_since(phase_start).as_secs_f64()
                / self.config.phase_duration.as_secs_f64().max(f64::EPSILON))
            .min(1.0);
            let progress_pct = DOWNLOAD_PROGRESS_END
                + elapsed_ratio * (UPLOAD_PROGRESS_END - DOWNLOAD_PROGRESS_END);
            on_progress(SpeedtestProgress {
                stage: SpeedtestStage::Upload,
                progress_pct: round2(progress_pct),
                current_mbps: Some(round2(mbps)),
                ping_ms: None,
            });
            last_sample_bytes = bytes;
            last_sample_time = now;
        }

        tasks.abort_all();
        while tasks.join_next().await.is_some() {}

        let elapsed = phase_start.elapsed();
        let bytes = total_bytes.load(Ordering::Relaxed);
        if bytes == 0 {
            return Err(SpeedtestError::Network(
                "no se enviaron datos durante la fase de subida".to_string(),
            ));
        }
        let average_mbps = bytes_to_mbps(bytes, elapsed);
        on_progress(SpeedtestProgress {
            stage: SpeedtestStage::Upload,
            progress_pct: UPLOAD_PROGRESS_END,
            current_mbps: Some(round2(average_mbps)),
            ping_ms: None,
        });
        Ok((bytes, elapsed))
    }
}

impl SpeedtestProvider for CloudflareProvider {
    fn name(&self) -> &str {
        "cloudflare"
    }

    fn run<'a>(
        &'a self,
        cancel: &'a CancellationToken,
        on_progress: &'a (dyn Fn(SpeedtestProgress) + Send + Sync),
    ) -> Pin<
        Box<dyn Future<Output = Result<SpeedtestMeasurement, SpeedtestError>> + Send + 'a>,
    > {
        Box::pin(async move {
            if cancel.is_cancelled() {
                return Err(SpeedtestError::Cancelled);
            }

            let (ping_ms, jitter_ms, packet_loss_pct) =
                self.run_ping(cancel, on_progress).await?;
            let meta = self.fetch_meta(cancel).await.unwrap_or_default();
            let (download_bytes, download_elapsed) =
                self.run_download(cancel, on_progress).await?;
            let (upload_bytes, upload_elapsed) = self.run_upload(cancel, on_progress).await?;

            Ok(SpeedtestMeasurement {
                download_mbps: round2(bytes_to_mbps(download_bytes, download_elapsed)),
                upload_mbps: round2(bytes_to_mbps(upload_bytes, upload_elapsed)),
                ping_ms: round2(ping_ms),
                jitter_ms: round2(jitter_ms),
                packet_loss_pct: round2(packet_loss_pct),
                server_name: Some("Cloudflare".to_string()),
                server_location: meta.server_location,
                isp: meta.isp,
                provider: self.name().to_string(),
            })
        })
    }
}

async fn download_worker(
    client: reqwest::Client,
    cancel: CancellationToken,
    total_bytes: Arc<AtomicU64>,
    size: u64,
    deadline: Instant,
) -> Result<(), SpeedtestError> {
    let url = format!("{CLOUDFLARE_DOWN_URL}?bytes={size}");
    loop {
        if cancel.is_cancelled() {
            return Err(SpeedtestError::Cancelled);
        }
        let now = Instant::now();
        if now >= deadline {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(now);
        let request = client
            .get(&url)
            .header(reqwest::header::ACCEPT_ENCODING, "identity")
            .send();
        let response = tokio::select! {
            _ = cancel.cancelled() => return Err(SpeedtestError::Cancelled),
            _ = tokio::time::sleep(remaining) => return Ok(()),
            result = request => result,
        };

        match response {
            Ok(mut response) if response.status().is_success() => loop {
                if cancel.is_cancelled() {
                    return Err(SpeedtestError::Cancelled);
                }
                let now = Instant::now();
                if now >= deadline {
                    return Ok(());
                }
                let remaining = deadline.saturating_duration_since(now);
                let next = tokio::select! {
                    _ = cancel.cancelled() => return Err(SpeedtestError::Cancelled),
                    _ = tokio::time::sleep(remaining) => return Ok(()),
                    chunk = response.chunk() => chunk,
                };
                match next {
                    Ok(Some(chunk)) => {
                        total_bytes.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                        if Instant::now() >= deadline {
                            return Ok(());
                        }
                    }
                    Ok(None) => break,
                    Err(_) => break,
                }
            },
            _ => {
                cancellable_sleep(&cancel, Duration::from_millis(150)).await?;
            }
        }
    }
}

async fn upload_worker(
    client: reqwest::Client,
    cancel: CancellationToken,
    total_bytes: Arc<AtomicU64>,
    payload: Vec<u8>,
    deadline: Instant,
) -> Result<(), SpeedtestError> {
    loop {
        if cancel.is_cancelled() {
            return Err(SpeedtestError::Cancelled);
        }
        let now = Instant::now();
        if now >= deadline {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(now);
        let request = client
            .post(CLOUDFLARE_UP_URL)
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .header(reqwest::header::ACCEPT_ENCODING, "identity")
            .body(payload.clone())
            .send();
        let response = tokio::select! {
            _ = cancel.cancelled() => return Err(SpeedtestError::Cancelled),
            _ = tokio::time::sleep(remaining) => return Ok(()),
            result = request => result,
        };
        match response {
            Ok(response) if response.status().is_success() => {
                total_bytes.fetch_add(payload.len() as u64, Ordering::Relaxed);
            }
            _ => {
                cancellable_sleep(&cancel, Duration::from_millis(150)).await?;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn calcula_ping_promedio_y_jitter_con_diferencias_absolutas() {
        let (average, jitter) = compute_ping_stats(&[10.0, 12.0, 11.0, 16.0]);
        assert!((average - 12.25).abs() < 1e-9);
        // |12-10| + |11-12| + |16-11| = 2 + 1 + 5 = 8; /3 = 2.666...
        assert!((jitter - (8.0 / 3.0)).abs() < 1e-9);

        assert_eq!(compute_ping_stats(&[]), (0.0, 0.0));
        assert_eq!(compute_ping_stats(&[25.0]), (25.0, 0.0));
    }

    #[test]
    fn convierte_bytes_y_duracion_a_mbps() {
        assert!((bytes_to_mbps(1_000_000, Duration::from_secs(8)) - 1.0).abs() < 1e-9);
        assert!((bytes_to_mbps(12_500_000, Duration::from_secs(10)) - 10.0).abs() < 1e-9);
        assert_eq!(bytes_to_mbps(0, Duration::from_secs(1)), 0.0);
        assert_eq!(bytes_to_mbps(1_000, Duration::ZERO), 0.0);
    }

    #[test]
    fn genera_payload_no_comprimible_con_tamano_exacto() {
        let first = generate_incompressible_payload(1024, 7);
        let second = generate_incompressible_payload(1024, 8);
        assert_eq!(first.len(), 1024);
        assert_eq!(second.len(), 1024);
        assert_ne!(first, second);
        assert!(first.iter().any(|byte| *byte != 0));
        assert!(first.windows(16).any(|window| window.iter().any(|b| *b != window[0])));
    }

    #[test]
    fn serializa_progreso_segun_contrato_ipc() {
        let payload = SpeedtestProgress {
            stage: SpeedtestStage::Download,
            progress_pct: 42.5,
            current_mbps: Some(87.25),
            ping_ms: None,
        };
        let value = serde_json::to_value(&payload).expect("serializar progreso");
        assert_eq!(value["stage"], "download");
        assert_eq!(value["progressPct"], 42.5);
        assert_eq!(value["currentMbps"], 87.25);
        assert!(value.get("pingMs").is_none());
    }

    #[tokio::test]
    async fn cancelacion_cooperativa_aborta_espera_en_curso() {
        let token = CancellationToken::new();
        let worker_token = token.clone();
        let handle = tokio::spawn(async move {
            cancellable_sleep(&worker_token, Duration::from_secs(5)).await
        });

        tokio::time::sleep(Duration::from_millis(20)).await;
        token.cancel();

        let outcome = tokio::time::timeout(Duration::from_secs(1), handle)
            .await
            .expect("la cancelación no debe colgar")
            .expect("join del worker");
        assert_eq!(outcome, Err(SpeedtestError::Cancelled));
    }

    #[tokio::test]
    async fn token_cancelado_no_inicia_solicitudes_de_red() {
        let provider = CloudflareProvider::with_default_config().expect("crear proveedor");
        let token = CancellationToken::new();
        token.cancel();
        let called = AtomicBool::new(false);
        let on_progress = |_progress: SpeedtestProgress| {
            called.store(true, Ordering::SeqCst);
        };

        let result = provider.run(&token, &on_progress).await;
        assert_eq!(result, Err(SpeedtestError::Cancelled));
        assert!(
            !called.load(Ordering::SeqCst),
            "no debe emitir progreso si ya está cancelado"
        );
    }
}
