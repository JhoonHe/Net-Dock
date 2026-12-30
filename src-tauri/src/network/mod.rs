//! Motores de red de NetDock (detección de interfaz, escaneo, ARP, OUI, etc.).

use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub mod arp;
pub mod interface;
pub mod latency;
pub mod oui;
pub mod scanner;
pub mod speedtest;

/// Intervalo mínimo configurable para el escaneo automático (en minutos).
pub const MIN_AUTO_SCAN_INTERVAL_MINUTES: i64 = 1;

/// Configuración mínima del planificador de auto-escaneo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AutoScanConfig {
    pub enabled: bool,
    pub interval_minutes: i64,
}

impl AutoScanConfig {
    pub fn new(enabled: bool, interval_minutes: i64) -> Self {
        Self {
            enabled,
            interval_minutes: interval_minutes.max(MIN_AUTO_SCAN_INTERVAL_MINUTES),
        }
    }

    /// Intervalo efectivo de espera entre escaneos.
    pub fn interval(&self) -> Duration {
        auto_scan_interval(self.interval_minutes)
    }
}

/// Convierte el intervalo en minutos a `Duration`, con un mínimo de 1 minuto.
pub fn auto_scan_interval(minutes: i64) -> Duration {
    let minutes = minutes.max(MIN_AUTO_SCAN_INTERVAL_MINUTES) as u64;
    Duration::from_secs(minutes.saturating_mul(60))
}

#[derive(Debug, Default)]
struct AutoScanSignalState {
    generation: u64,
}

/// Señal de despertar para el hilo de auto-escaneo.
///
/// `Condvar` permite dormir exactamente hasta el próximo vencimiento o
/// despertar de inmediato cuando cambian los ajustes en SQLite.
#[derive(Debug, Default)]
struct AutoScanSignal {
    state: Mutex<AutoScanSignalState>,
    condvar: Condvar,
}

impl AutoScanSignal {
    fn generation(&self) -> u64 {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .generation
    }

    fn notify(&self) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.generation = state.generation.wrapping_add(1);
        self.condvar.notify_all();
    }

    /// Espera hasta que cambie la generación o venza `timeout`.
    ///
    /// Devuelve `(generación_actual, hubo_cambio)`.
    fn wait_timeout(&self, seen_generation: u64, timeout: Duration) -> (u64, bool) {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (guard, _) = self
            .condvar
            .wait_timeout_while(guard, timeout, |state| {
                state.generation == seen_generation
            })
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        (
            guard.generation,
            guard.generation != seen_generation,
        )
    }

    /// Espera indefinidamente hasta que cambie la generación.
    fn wait_for_change(&self, seen_generation: u64) -> u64 {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let guard = self
            .condvar
            .wait_while(guard, |state| state.generation == seen_generation)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.generation
    }
}

static AUTO_SCAN_SIGNAL: OnceLock<Arc<AutoScanSignal>> = OnceLock::new();

fn auto_scan_signal() -> &'static Arc<AutoScanSignal> {
    AUTO_SCAN_SIGNAL.get_or_init(|| Arc::new(AutoScanSignal::default()))
}

/// Notifica al planificador que los ajustes de auto-escaneo cambiaron.
///
/// Se invoca tras `update_settings`; el hilo recarga la configuración y
/// reprograma o detiene el ciclo sin necesidad de reiniciar la aplicación.
pub fn notify_auto_scan_settings_changed() {
    auto_scan_signal().notify();
}

/// Lanza el hilo de fondo que ejecuta escaneos periódicos según `load_config`.
///
/// El bucle comprueba la configuración antes de cada espera y justo antes de
/// disparar un escaneo, de modo que deshabilitar el auto-escaneo detiene los
/// ciclos siguientes. `run_scan` debe respetar el lock de escaneo único (lo
/// hace `scan_network`); si ya hay un escaneo manual en curso, el intento
/// automático falla y se reintenta en el siguiente intervalo.
pub fn spawn_auto_scan_worker<F, S>(
    load_config: F,
    run_scan: S,
) -> std::thread::JoinHandle<()>
where
    F: FnMut() -> AutoScanConfig + Send + 'static,
    S: FnMut() + Send + 'static,
{
    let signal = auto_scan_signal().clone();
    std::thread::Builder::new()
        .name("netdock-auto-scan".to_string())
        .spawn(move || run_auto_scan_loop(load_config, run_scan, &signal, None))
        .expect("no se pudo iniciar el hilo de auto-escaneo")
}

fn run_auto_scan_loop<F, S>(
    mut load_config: F,
    mut run_scan: S,
    signal: &AutoScanSignal,
    interval_override: Option<Duration>,
) where
    F: FnMut() -> AutoScanConfig,
    S: FnMut(),
{
    let mut generation = signal.generation();
    let mut active_interval: Option<Duration> = None;
    let mut deadline: Option<Instant> = None;

    loop {
        let config = load_config();
        let desired_interval = if config.enabled {
            Some(interval_override.unwrap_or_else(|| config.interval()))
        } else {
            None
        };

        if desired_interval != active_interval {
            active_interval = desired_interval;
            deadline = desired_interval.map(|interval| Instant::now() + interval);
        }

        let Some(interval) = active_interval else {
            deadline = None;
            generation = signal.wait_for_change(generation);
            continue;
        };

        let target = match deadline {
            Some(value) => value,
            None => {
                let value = Instant::now() + interval;
                deadline = Some(value);
                value
            }
        };

        let now = Instant::now();
        if now >= target {
            // Revalidar justo antes de lanzar el escaneo por si los ajustes
            // cambiaron mientras el hilo estaba despierto.
            let latest = load_config();
            let latest_interval = if latest.enabled {
                Some(interval_override.unwrap_or_else(|| latest.interval()))
            } else {
                None
            };
            if latest_interval != active_interval {
                active_interval = latest_interval;
                deadline = latest_interval.map(|value| Instant::now() + value);
                continue;
            }

            run_scan();
            deadline = Some(Instant::now() + interval);
            continue;
        }

        let remaining = target.saturating_duration_since(now);
        let (new_generation, changed) = signal.wait_timeout(generation, remaining);
        if changed {
            generation = new_generation;
            active_interval = None;
            deadline = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    #[test]
    fn intervalo_se_normaliza_a_minimo_un_minuto() {
        assert_eq!(auto_scan_interval(0), Duration::from_secs(60));
        assert_eq!(auto_scan_interval(-5), Duration::from_secs(60));
        assert_eq!(auto_scan_interval(1), Duration::from_secs(60));
        assert_eq!(auto_scan_interval(5), Duration::from_secs(300));
        assert_eq!(AutoScanConfig::new(true, 0).interval_minutes, 1);
        assert!(!AutoScanConfig::new(false, 5).enabled);
    }

    #[test]
    fn auto_escaneo_respeta_intervalo_y_se_detiene_al_deshabilitar() {
        let config = Arc::new(Mutex::new(AutoScanConfig::new(true, 1)));
        let scans = Arc::new(AtomicUsize::new(0));
        let signal = Arc::new(AutoScanSignal::default());
        let stop = Arc::new(AtomicBool::new(false));

        let worker = {
            let config = config.clone();
            let scans = scans.clone();
            let signal = signal.clone();
            let stop = stop.clone();
            std::thread::spawn(move || {
                run_auto_scan_loop(
                    {
                        let config = config.clone();
                        move || *config.lock().unwrap()
                    },
                    {
                        let scans = scans.clone();
                        move || {
                            if !stop.load(Ordering::SeqCst) {
                                scans.fetch_add(1, Ordering::SeqCst);
                            }
                        }
                    },
                    &signal,
                    Some(Duration::from_millis(25)),
                )
            })
        };

        // Con el intervalo de prueba deben ejecutarse varios ciclos.
        std::thread::sleep(Duration::from_millis(110));
        let during_enabled = scans.load(Ordering::SeqCst);
        assert!(
            during_enabled >= 2,
            "se esperaban al menos 2 escaneos automáticos, hubo {during_enabled}"
        );

        // Deshabilitar debe detener los escaneos posteriores.
        {
            let mut current = config.lock().unwrap();
            current.enabled = false;
        }
        signal.notify();
        std::thread::sleep(Duration::from_millis(40));
        let after_disable = scans.load(Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(
            scans.load(Ordering::SeqCst),
            after_disable,
            "no deben ejecutarse escaneos mientras está deshabilitado"
        );

        // Rehabilitar reanuda los ciclos tras el intervalo.
        {
            let mut current = config.lock().unwrap();
            current.enabled = true;
        }
        signal.notify();
        std::thread::sleep(Duration::from_millis(90));
        assert!(
            scans.load(Ordering::SeqCst) > after_disable,
            "al rehabilitar debe reanudarse el auto-escaneo"
        );

        stop.store(true, Ordering::SeqCst);
        {
            let mut current = config.lock().unwrap();
            current.enabled = false;
        }
        signal.notify();
        drop(worker);
    }

    #[test]
    fn deshabilitado_inicialmente_no_ejecuta_escaneos() {
        let signal = AutoScanSignal::default();
        let scans = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));

        let scans_worker = scans.clone();
        let signal_worker = Arc::new(signal);
        let stop_worker = stop.clone();
        let worker = {
            let signal_worker = signal_worker.clone();
            std::thread::spawn(move || {
                run_auto_scan_loop(
                    || AutoScanConfig::new(false, 1),
                    move || {
                        if !stop_worker.load(Ordering::SeqCst) {
                            scans_worker.fetch_add(1, Ordering::SeqCst);
                        }
                    },
                    &signal_worker,
                    Some(Duration::from_millis(10)),
                )
            })
        };

        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(scans.load(Ordering::SeqCst), 0);

        stop.store(true, Ordering::SeqCst);
        signal_worker.notify();
        drop(worker);
    }
}
