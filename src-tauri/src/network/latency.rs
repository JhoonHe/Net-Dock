//! Monitor continuo de latencia en paralelo hacia gateway local y WAN.
//!
//! Implementa SPEC.md §3.2 y §4.4:
//! - Loop asíncrono cancelable con `CancellationToken` e intervalo configurable
//!   (1000 ms por defecto).
//! - Dos sondas ICMP `IcmpSendEcho` en paralelo por ciclo (gateway y WAN, por
//!   defecto `1.1.1.1`), sin subprocesos `ping.exe` ni ventanas CMD.
//! - Estadísticas en ventana móvil: RTT actual, media, mínimo, máximo, jitter y
//!   porcentaje de pérdida de paquetes.
//! - Detección de picos por umbral (25 ms gateway / 100 ms WAN por defecto) y
//!   alertas por timeouts consecutivos.

use std::collections::VecDeque;
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::network::interface::list_network_interfaces;
use crate::network::scanner::ping_host;

/// Intervalo por defecto entre ciclos de sondeo (milisegundos).
pub const DEFAULT_INTERVAL_MS: u64 = 1000;

/// Destino WAN público por defecto.
pub const DEFAULT_WAN_IP: Ipv4Addr = Ipv4Addr::new(1, 1, 1, 1);

/// Umbral de pico por defecto para el gateway local (milisegundos).
pub const DEFAULT_GATEWAY_THRESHOLD_MS: f64 = 25.0;

/// Umbral de pico por defecto para WAN (milisegundos).
pub const DEFAULT_WAN_THRESHOLD_MS: f64 = 100.0;

/// Retención por defecto de muestras en SQLite (horas).
pub const DEFAULT_RETENTION_HOURS: i64 = 48;

/// Retención mínima permitida (horas).
pub const MIN_RETENTION_HOURS: i64 = 24;

/// Retención máxima permitida (horas).
pub const MAX_RETENTION_HOURS: i64 = 168;

/// Número de puntos de la ventana móvil por defecto.
pub const DEFAULT_WINDOW_SIZE: usize = 60;

/// Timeout por sonda ICMP por defecto (milisegundos).
pub const DEFAULT_PROBE_TIMEOUT_MS: u32 = 1000;

/// Timeouts consecutivos necesarios para emitir una alerta por defecto.
pub const DEFAULT_CONSECUTIVE_TIMEOUTS: usize = 3;

/// Objetivo monitoreado (`gateway` o `wan`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LatencyTarget {
    Gateway,
    Wan,
}

impl LatencyTarget {
    /// Identificador persistido en `latency_samples.target`.
    pub const fn as_str(self) -> &'static str {
        match self {
            LatencyTarget::Gateway => "gateway",
            LatencyTarget::Wan => "wan",
        }
    }

    /// Convierte el identificador textual del contrato IPC.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "gateway" => Some(LatencyTarget::Gateway),
            "wan" => Some(LatencyTarget::Wan),
            _ => None,
        }
    }

    fn label(self) -> &'static str {
        match self {
            LatencyTarget::Gateway => "gateway local",
            LatencyTarget::Wan => "WAN",
        }
    }
}

/// Tipo de alerta de latencia (`latency:alert.kind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LatencyAlertKind {
    Spike,
    PacketLoss,
    Timeout,
}

/// Estadísticas de latencia en ventana móvil.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LatencyStats {
    pub current_ms: Option<f64>,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub packet_loss_pct: f64,
}

/// Estadísticas de ambos objetivos dentro de un ciclo (`latency:tick.stats`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencyTickStats {
    pub gateway: LatencyStats,
    pub wan: LatencyStats,
}

/// Alerta emitida por pico de latencia o timeouts consecutivos.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencyAlert {
    pub target: LatencyTarget,
    pub kind: LatencyAlertKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_ms: Option<f64>,
    pub message: String,
}

/// Resultado individual de una sonda dentro de un ciclo.
#[derive(Debug, Clone, PartialEq)]
pub struct LatencyReading {
    pub target: LatencyTarget,
    pub target_ip: Ipv4Addr,
    pub rtt_ms: Option<f64>,
    pub success: bool,
}

/// Resultado completo de un ciclo de monitoreo.
#[derive(Debug, Clone, PartialEq)]
pub struct LatencyCycle {
    pub gateway: LatencyReading,
    pub wan: LatencyReading,
    pub stats: LatencyTickStats,
    pub alerts: Vec<LatencyAlert>,
}

/// Configuración del motor de latencia.
#[derive(Debug, Clone)]
pub struct LatencyConfig {
    pub interval_ms: u64,
    pub gateway_ip: Ipv4Addr,
    pub wan_ip: Ipv4Addr,
    pub gateway_threshold_ms: f64,
    pub wan_threshold_ms: f64,
    pub retention_hours: i64,
    pub window_size: usize,
    pub probe_timeout_ms: u32,
    pub consecutive_timeouts: usize,
}

impl Default for LatencyConfig {
    fn default() -> Self {
        Self {
            interval_ms: DEFAULT_INTERVAL_MS,
            gateway_ip: Ipv4Addr::new(192, 168, 1, 1),
            wan_ip: DEFAULT_WAN_IP,
            gateway_threshold_ms: DEFAULT_GATEWAY_THRESHOLD_MS,
            wan_threshold_ms: DEFAULT_WAN_THRESHOLD_MS,
            retention_hours: DEFAULT_RETENTION_HOURS,
            window_size: DEFAULT_WINDOW_SIZE,
            probe_timeout_ms: DEFAULT_PROBE_TIMEOUT_MS,
            consecutive_timeouts: DEFAULT_CONSECUTIVE_TIMEOUTS,
        }
    }
}

impl LatencyConfig {
    /// Intervalo efectivo entre ciclos (nunca cero).
    pub fn interval(&self) -> Duration {
        Duration::from_millis(self.interval_ms.max(1))
    }

    /// Horas de retención efectivas acotadas al rango `24h–168h`.
    pub fn effective_retention_hours(&self) -> i64 {
        clamp_retention_hours(self.retention_hours)
    }
}

/// Acota las horas de retención al rango permitido por SPEC.md §4.2.
pub fn clamp_retention_hours(hours: i64) -> i64 {
    hours.clamp(MIN_RETENTION_HOURS, MAX_RETENTION_HOURS)
}

/// Ventana móvil de muestras RTT (`None` representa timeout).
#[derive(Debug, Clone)]
pub struct LatencyWindow {
    capacity: usize,
    samples: VecDeque<Option<f64>>,
}

impl LatencyWindow {
    /// Crea una ventana con capacidad máxima `capacity` (mínimo 1).
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            samples: VecDeque::new(),
        }
    }

    /// Agrega una muestra desplazando la más antigua si se alcanza el tope.
    pub fn push(&mut self, rtt_ms: Option<f64>) {
        while self.samples.len() >= self.capacity {
            self.samples.pop_front();
        }
        self.samples.push_back(rtt_ms);
    }

    /// Cantidad de muestras actuales en la ventana.
    pub fn len(&self) -> usize {
        self.samples.len()
    }

    /// `true` si la ventana no contiene muestras.
    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    /// Calcula las métricas móviles sobre las muestras actuales.
    pub fn stats(&self) -> LatencyStats {
        let total = self.samples.len();
        if total == 0 {
            return LatencyStats::default();
        }

        let current_ms = *self.samples.back().unwrap_or(&None);
        let successes: Vec<f64> = self.samples.iter().filter_map(|sample| *sample).collect();
        if successes.is_empty() {
            return LatencyStats {
                current_ms: None,
                avg_ms: None,
                min_ms: None,
                max_ms: None,
                jitter_ms: None,
                packet_loss_pct: 100.0,
            };
        }

        let average = successes.iter().sum::<f64>() / successes.len() as f64;
        let minimum = successes
            .iter()
            .copied()
            .fold(f64::INFINITY, f64::min);
        let maximum = successes
            .iter()
            .copied()
            .fold(f64::NEG_INFINITY, f64::max);
        let jitter = if successes.len() < 2 {
            0.0
        } else {
            successes
                .windows(2)
                .map(|pair| (pair[1] - pair[0]).abs())
                .sum::<f64>()
                / (successes.len() - 1) as f64
        };
        let failures = total - successes.len();
        let packet_loss_pct = failures as f64 / total as f64 * 100.0;

        LatencyStats {
            current_ms,
            avg_ms: Some(average),
            min_ms: Some(minimum),
            max_ms: Some(maximum),
            jitter_ms: Some(jitter),
            packet_loss_pct,
        }
    }
}

/// Detector stateful de picos y timeouts consecutivos para un objetivo.
#[derive(Debug, Clone)]
pub struct LatencyAlertDetector {
    threshold_ms: f64,
    consecutive_timeout_limit: usize,
    consecutive_timeouts: usize,
}

impl LatencyAlertDetector {
    /// Crea el detector con su umbral de pico y límite de timeouts seguidos.
    pub fn new(threshold_ms: f64, consecutive_timeout_limit: usize) -> Self {
        Self {
            threshold_ms: threshold_ms.max(0.0),
            consecutive_timeout_limit: consecutive_timeout_limit.max(1),
            consecutive_timeouts: 0,
        }
    }

    /// Observa un RTT (`None` = timeout) y devuelve una alerta si corresponde.
    pub fn observe(&mut self, target: LatencyTarget, rtt_ms: Option<f64>) -> Option<LatencyAlert> {
        match rtt_ms {
            Some(value) => {
                self.consecutive_timeouts = 0;
                if value > self.threshold_ms {
                    Some(LatencyAlert {
                        target,
                        kind: LatencyAlertKind::Spike,
                        value_ms: Some(value),
                        message: format!(
                            "Pico de latencia en {}: {:.1} ms (umbral {:.1} ms)",
                            target.label(),
                            value,
                            self.threshold_ms
                        ),
                    })
                } else {
                    None
                }
            }
            None => {
                self.consecutive_timeouts += 1;
                if self.consecutive_timeouts == self.consecutive_timeout_limit {
                    Some(LatencyAlert {
                        target,
                        kind: LatencyAlertKind::Timeout,
                        value_ms: None,
                        message: format!(
                            "{} timeouts consecutivos en {}",
                            self.consecutive_timeouts,
                            target.label()
                        ),
                    })
                } else {
                    None
                }
            }
        }
    }
}

/// Estado del monitor: ventanas móviles y detectores de ambos objetivos.
#[derive(Debug, Clone)]
pub struct LatencyMonitor {
    config: LatencyConfig,
    gateway_window: LatencyWindow,
    wan_window: LatencyWindow,
    gateway_detector: LatencyAlertDetector,
    wan_detector: LatencyAlertDetector,
}

impl LatencyMonitor {
    /// Construye el monitor a partir de la configuración indicada.
    pub fn new(config: LatencyConfig) -> Self {
        let window_size = config.window_size.max(1);
        let gateway_detector = LatencyAlertDetector::new(
            config.gateway_threshold_ms,
            config.consecutive_timeouts,
        );
        let wan_detector =
            LatencyAlertDetector::new(config.wan_threshold_ms, config.consecutive_timeouts);
        Self {
            config,
            gateway_window: LatencyWindow::new(window_size),
            wan_window: LatencyWindow::new(window_size),
            gateway_detector,
            wan_detector,
        }
    }

    /// Procesa un ciclo completo con los RTT medidos en paralelo.
    pub fn observe_cycle(
        &mut self,
        gateway_rtt: Option<f64>,
        wan_rtt: Option<f64>,
    ) -> LatencyCycle {
        let gateway_rtt = sanitize_rtt(gateway_rtt);
        let wan_rtt = sanitize_rtt(wan_rtt);

        self.gateway_window.push(gateway_rtt);
        self.wan_window.push(wan_rtt);

        let mut alerts = Vec::new();
        if let Some(alert) = self
            .gateway_detector
            .observe(LatencyTarget::Gateway, gateway_rtt)
        {
            alerts.push(alert);
        }
        if let Some(alert) = self.wan_detector.observe(LatencyTarget::Wan, wan_rtt) {
            alerts.push(alert);
        }

        let gateway = LatencyReading {
            target: LatencyTarget::Gateway,
            target_ip: self.config.gateway_ip,
            rtt_ms: gateway_rtt,
            success: gateway_rtt.is_some(),
        };
        let wan = LatencyReading {
            target: LatencyTarget::Wan,
            target_ip: self.config.wan_ip,
            rtt_ms: wan_rtt,
            success: wan_rtt.is_some(),
        };

        LatencyCycle {
            gateway,
            wan,
            stats: LatencyTickStats {
                gateway: self.gateway_window.stats(),
                wan: self.wan_window.stats(),
            },
            alerts,
        }
    }
}

fn sanitize_rtt(rtt_ms: Option<f64>) -> Option<f64> {
    rtt_ms.filter(|value| value.is_finite() && *value >= 0.0)
}

/// Sonda ICMP inyectable (en producción usa `IcmpSendEcho` vía `scanner`).
pub trait LatencyPinger: Send + Sync {
    fn ping(&self, ip: Ipv4Addr, timeout_ms: u32) -> Option<f64>;
}

/// Implementación real basada en `IcmpSendEcho` de Win32 `IpHelper`.
#[derive(Debug, Clone, Copy, Default)]
pub struct IcmpPinger;

impl LatencyPinger for IcmpPinger {
    fn ping(&self, ip: Ipv4Addr, timeout_ms: u32) -> Option<f64> {
        ping_host(ip, timeout_ms).rtt_ms.map(f64::from)
    }
}

/// Auto-detecta el gateway IPv4 de la interfaz física activa (T-005).
pub fn detect_default_gateway() -> Option<Ipv4Addr> {
    let interfaces = list_network_interfaces(false).ok()?;
    interfaces
        .into_iter()
        .filter(|interface| interface.is_up)
        .find_map(|interface| {
            interface
                .gateway
                .and_then(|gateway| gateway.parse::<Ipv4Addr>().ok())
        })
}

/// Ejecuta el loop asíncrono del monitor hasta que se cancele el token.
///
/// Cada ciclo lanza las dos sondas en `spawn_blocking` en paralelo y espera a
/// que ambas terminen antes de continuar, de modo que no quedan tareas zombies
/// al detener o reiniciar el monitor.
pub async fn run_latency_loop<F>(
    config: LatencyConfig,
    cancel: CancellationToken,
    pinger: Arc<dyn LatencyPinger>,
    mut on_cycle: F,
) where
    F: FnMut(LatencyCycle) + Send,
{
    let interval = config.interval();
    let mut monitor = LatencyMonitor::new(config.clone());

    loop {
        if cancel.is_cancelled() {
            break;
        }

        let started = Instant::now();
        let gateway_ip = config.gateway_ip;
        let wan_ip = config.wan_ip;
        let timeout_ms = config.probe_timeout_ms.max(1);

        let gateway_pinger = Arc::clone(&pinger);
        let gateway_task =
            tokio::task::spawn_blocking(move || gateway_pinger.ping(gateway_ip, timeout_ms));
        let wan_pinger = Arc::clone(&pinger);
        let wan_task = tokio::task::spawn_blocking(move || wan_pinger.ping(wan_ip, timeout_ms));

        // Se esperan ambas sondas aunque llegue la cancelación: el timeout ICMP
        // acota la espera y así se evita dejar hilos/tareas huérfanas.
        let (gateway_outcome, wan_outcome) = tokio::join!(gateway_task, wan_task);
        if cancel.is_cancelled() {
            break;
        }

        let cycle = monitor.observe_cycle(
            gateway_outcome.ok().flatten(),
            wan_outcome.ok().flatten(),
        );
        on_cycle(cycle);

        if let Some(remaining) = interval.checked_sub(started.elapsed()) {
            if !remaining.is_zero() {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = tokio::time::sleep(remaining) => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn metricas_moviles_calculan_promedio_min_max_jitter_y_perdida() {
        let mut window = LatencyWindow::new(4);
        assert_eq!(window.stats(), LatencyStats::default());

        for sample in [Some(10.0), None, Some(20.0), Some(30.0)] {
            window.push(sample);
        }
        let stats = window.stats();
        assert_eq!(window.len(), 4);
        assert_eq!(stats.current_ms, Some(30.0));
        assert_eq!(stats.min_ms, Some(10.0));
        assert_eq!(stats.max_ms, Some(30.0));
        assert!((stats.avg_ms.unwrap() - 20.0).abs() < 1e-9);
        // |20-10| + |30-20| = 20; /2 con dos transiciones entre éxitos.
        assert!((stats.jitter_ms.unwrap() - 10.0).abs() < 1e-9);
        assert!((stats.packet_loss_pct - 25.0).abs() < 1e-9);

        // Al superar la capacidad se descarta la muestra más antigua (10.0),
        // pero el timeout sigue dentro de la ventana de 4 puntos.
        window.push(Some(40.0));
        let stats = window.stats();
        assert_eq!(window.len(), 4);
        assert_eq!(stats.min_ms, Some(20.0));
        assert!((stats.avg_ms.unwrap() - 30.0).abs() < 1e-9);
        assert!((stats.packet_loss_pct - 25.0).abs() < 1e-9);
        assert!((stats.jitter_ms.unwrap() - 10.0).abs() < 1e-9);

        // Un nuevo éxito expulsa el timeout: pérdida 0% y promedio 35 ms.
        window.push(Some(50.0));
        let stats = window.stats();
        assert_eq!(stats.min_ms, Some(20.0));
        assert_eq!(stats.max_ms, Some(50.0));
        assert!((stats.avg_ms.unwrap() - 35.0).abs() < 1e-9);
        assert_eq!(stats.packet_loss_pct, 0.0);

        // Timeout actual: current_ms queda en None pero el resto se conserva.
        window.push(None);
        let stats = window.stats();
        assert_eq!(stats.current_ms, None);
        assert_eq!(stats.min_ms, Some(30.0));
        assert!((stats.packet_loss_pct - 25.0).abs() < 1e-9);

        // Ventana con solo timeouts: pérdida 100% y métricas nulas.
        let mut failed = LatencyWindow::new(2);
        failed.push(None);
        failed.push(None);
        let stats = failed.stats();
        assert_eq!(stats.current_ms, None);
        assert_eq!(stats.avg_ms, None);
        assert_eq!(stats.min_ms, None);
        assert_eq!(stats.max_ms, None);
        assert_eq!(stats.jitter_ms, None);
        assert_eq!(stats.packet_loss_pct, 100.0);
    }

    #[test]
    fn detecta_picos_por_umbral_estricto_y_timeouts_consecutivos() {
        let mut detector = LatencyAlertDetector::new(25.0, 3);

        assert!(detector.observe(LatencyTarget::Gateway, Some(25.0)).is_none());
        let spike = detector
            .observe(LatencyTarget::Gateway, Some(25.1))
            .expect("pico sobre el umbral");
        assert_eq!(spike.target, LatencyTarget::Gateway);
        assert_eq!(spike.kind, LatencyAlertKind::Spike);
        assert_eq!(spike.value_ms, Some(25.1));

        // Un éxito intermedio reinicia el contador de timeouts.
        assert!(detector.observe(LatencyTarget::Gateway, None).is_none());
        assert!(detector.observe(LatencyTarget::Gateway, None).is_none());
        assert!(detector.observe(LatencyTarget::Gateway, Some(10.0)).is_none());
        assert!(detector.observe(LatencyTarget::Gateway, None).is_none());
        assert!(detector.observe(LatencyTarget::Gateway, None).is_none());

        let timeout = detector
            .observe(LatencyTarget::Gateway, None)
            .expect("tercer timeout consecutivo");
        assert_eq!(timeout.kind, LatencyAlertKind::Timeout);
        assert_eq!(timeout.value_ms, None);

        // No se repite la alerta en cada timeout posterior.
        assert!(detector.observe(LatencyTarget::Gateway, None).is_none());
    }

    #[test]
    fn monitor_procesa_gateway_y_wan_en_paralelo_con_umbrales_independientes() {
        let config = LatencyConfig {
            gateway_ip: Ipv4Addr::new(192, 168, 1, 1),
            gateway_threshold_ms: 25.0,
            wan_threshold_ms: 100.0,
            window_size: 3,
            consecutive_timeouts: 2,
            ..LatencyConfig::default()
        };
        let mut monitor = LatencyMonitor::new(config);

        let first = monitor.observe_cycle(Some(12.0), Some(120.0));
        assert!(first.gateway.success);
        assert!(first.wan.success);
        assert_eq!(first.stats.gateway.current_ms, Some(12.0));
        assert_eq!(first.stats.wan.current_ms, Some(120.0));
        assert_eq!(first.alerts.len(), 1);
        assert_eq!(first.alerts[0].target, LatencyTarget::Wan);
        assert_eq!(first.alerts[0].kind, LatencyAlertKind::Spike);
        assert_eq!(first.alerts[0].value_ms, Some(120.0));

        let second = monitor.observe_cycle(None, Some(40.0));
        assert!(!second.gateway.success);
        assert_eq!(second.gateway.rtt_ms, None);
        assert!(second.alerts.is_empty());

        let third = monitor.observe_cycle(None, None);
        assert_eq!(third.alerts.len(), 1);
        assert_eq!(third.alerts[0].target, LatencyTarget::Gateway);
        assert_eq!(third.alerts[0].kind, LatencyAlertKind::Timeout);

        let stats = third.stats.gateway;
        assert_eq!(stats.current_ms, None);
        assert_eq!(stats.min_ms, Some(12.0));
        assert!((stats.packet_loss_pct - (200.0 / 3.0)).abs() < 1e-9);
        assert_eq!(third.wan.target_ip, DEFAULT_WAN_IP);
    }

    #[test]
    fn serializa_estadisticas_y_alertas_segun_contrato_ipc() {
        let alert = LatencyAlert {
            target: LatencyTarget::Gateway,
            kind: LatencyAlertKind::Spike,
            value_ms: Some(42.5),
            message: "pico".to_string(),
        };
        let value = serde_json::to_value(&alert).expect("serializar alerta");
        assert_eq!(value["target"], "gateway");
        assert_eq!(value["kind"], "spike");
        assert_eq!(value["valueMs"], 42.5);
        assert_eq!(value["message"], "pico");

        let timeout = LatencyAlert {
            target: LatencyTarget::Wan,
            kind: LatencyAlertKind::Timeout,
            value_ms: None,
            message: "timeout".to_string(),
        };
        let value = serde_json::to_value(&timeout).expect("serializar timeout");
        assert_eq!(value["target"], "wan");
        assert_eq!(value["kind"], "timeout");
        assert!(value.get("valueMs").is_none());

        let stats = LatencyTickStats {
            gateway: LatencyStats {
                current_ms: Some(10.0),
                avg_ms: Some(12.5),
                min_ms: Some(8.0),
                max_ms: Some(30.0),
                jitter_ms: Some(2.0),
                packet_loss_pct: 0.0,
            },
            wan: LatencyStats::default(),
        };
        let value = serde_json::to_value(&stats).expect("serializar stats");
        assert_eq!(value["gateway"]["currentMs"], 10.0);
        assert_eq!(value["gateway"]["packetLossPct"], 0.0);
        assert!(value["wan"]["currentMs"].is_null());
    }

    #[test]
    fn retencion_se_acota_al_rango_permitido() {
        assert_eq!(clamp_retention_hours(1), MIN_RETENTION_HOURS);
        assert_eq!(clamp_retention_hours(48), 48);
        assert_eq!(clamp_retention_hours(999), MAX_RETENTION_HOURS);
        let config = LatencyConfig {
            retention_hours: 5,
            ..LatencyConfig::default()
        };
        assert_eq!(config.effective_retention_hours(), 24);
    }

    struct FixedPinger {
        gateway_rtt: Option<f64>,
        wan_rtt: Option<f64>,
    }

    impl LatencyPinger for FixedPinger {
        fn ping(&self, ip: Ipv4Addr, _timeout_ms: u32) -> Option<f64> {
            if ip == DEFAULT_WAN_IP {
                self.wan_rtt
            } else {
                self.gateway_rtt
            }
        }
    }

    #[tokio::test]
    async fn loop_emite_ticks_al_intervalo_y_termina_limpio_al_cancelar() {
        let config = LatencyConfig {
            interval_ms: 20,
            probe_timeout_ms: 100,
            window_size: 4,
            ..LatencyConfig::default()
        };
        let cancel = CancellationToken::new();
        let worker_cancel = cancel.clone();
        let ticks = Arc::new(Mutex::new(Vec::new()));
        let ticks_worker = Arc::clone(&ticks);
        let pinger = Arc::new(FixedPinger {
            gateway_rtt: Some(8.0),
            wan_rtt: Some(24.0),
        });

        let handle = tokio::spawn(async move {
            run_latency_loop(config, worker_cancel, pinger, move |cycle| {
                ticks_worker
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(cycle);
            })
            .await;
        });

        tokio::time::sleep(Duration::from_millis(75)).await;
        cancel.cancel();

        tokio::time::timeout(Duration::from_millis(500), handle)
            .await
            .expect("el loop debe terminar al cancelar")
            .expect("join del loop");

        let collected = ticks
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        assert!(
            collected.len() >= 2,
            "se esperaban al menos 2 ticks, hubo {}",
            collected.len()
        );
        let last = collected.last().expect("último tick");
        assert_eq!(last.gateway.rtt_ms, Some(8.0));
        assert_eq!(last.wan.rtt_ms, Some(24.0));
        assert_eq!(last.stats.gateway.current_ms, Some(8.0));
        assert_eq!(last.stats.wan.current_ms, Some(24.0));

        // Tras cancelar y hacer join no deben llegar más ticks.
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert_eq!(
            ticks
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .len(),
            collected.len()
        );
    }

    #[tokio::test]
    async fn token_cancelado_no_ejecuta_ningun_ciclo() {
        let cancel = CancellationToken::new();
        cancel.cancel();
        let ticks = Arc::new(Mutex::new(0_usize));
        let ticks_worker = Arc::clone(&ticks);
        let pinger = Arc::new(FixedPinger {
            gateway_rtt: Some(1.0),
            wan_rtt: Some(2.0),
        });

        run_latency_loop(
            LatencyConfig::default(),
            cancel,
            pinger,
            move |_cycle| {
                *ticks_worker
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner()) += 1;
            },
        )
        .await;

        assert_eq!(
            *ticks
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            0
        );
    }
}
