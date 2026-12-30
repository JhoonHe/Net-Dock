import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getLatencyHistory,
  getSettings,
  netdockEvents,
  startLatencyMonitor,
  stopLatencyMonitor,
} from "../../lib/tauri";
import type { AppSettings, LatencySample, LatencyStats, LatencyTarget } from "../../types/netdock";
import { LatencyChart, type LatencyChartPoint } from "./LatencyChart";

type WindowMinutes = 1 | 5 | 15 | 60;

const WINDOW_OPTIONS: readonly { value: WindowMinutes; label: string }[] = [
  { value: 1, label: "1m" },
  { value: 5, label: "5m" },
  { value: 15, label: "15m" },
  { value: 60, label: "60m" },
];

const DEFAULT_GATEWAY_THRESHOLD_MS = 25;
const DEFAULT_WAN_THRESHOLD_MS = 100;
const MAX_RETENTION_WINDOW_MINUTES = 65;

const EMPTY_STATS: LatencyStats = {
  currentMs: null,
  avgMs: null,
  minMs: null,
  maxMs: null,
  jitterMs: null,
  packetLossPct: 0,
};

interface LatencyPoint {
  key: string;
  timestamp: number;
  recordedAt: string;
  gateway: LatencySample | null;
  wan: LatencySample | null;
}

interface StatsPanelProps {
  title: string;
  ip: string | null;
  accent: string;
  stats: LatencyStats;
  currentLost: boolean;
  windowMinutes: WindowMinutes;
}

function formatError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function parseTimestamp(recordedAt: string): number {
  const time = new Date(recordedAt).getTime();
  return Number.isFinite(time) ? time : Date.now();
}

function mergeLatencySamples(
  previous: readonly LatencyPoint[],
  samples: readonly LatencySample[],
): LatencyPoint[] {
  if (samples.length === 0) return [...previous];
  const map = new Map<string, LatencyPoint>();
  for (const point of previous) {
    map.set(point.key, point);
  }

  for (const sample of samples) {
    const key = sample.recordedAt;
    const existing = map.get(key);
    if (existing) {
      map.set(
        key,
        sample.target === "gateway"
          ? { ...existing, gateway: sample }
          : { ...existing, wan: sample },
      );
    } else {
      const point: LatencyPoint = {
        key,
        timestamp: parseTimestamp(key),
        recordedAt: key,
        gateway: sample.target === "gateway" ? sample : null,
        wan: sample.target === "wan" ? sample : null,
      };
      map.set(key, point);
    }
  }

  const sorted = [...map.values()].sort(
    (a, b) => a.timestamp - b.timestamp || a.key.localeCompare(b.key),
  );
  const newest = sorted[sorted.length - 1]?.timestamp ?? 0;
  const cutoff = newest - MAX_RETENTION_WINDOW_MINUTES * 60 * 1000;
  return sorted.filter((point) => point.timestamp >= cutoff);
}

function isValidRtt(sample: LatencySample | null): sample is LatencySample & { rttMs: number } {
  return (
    sample !== null &&
    sample.success &&
    sample.rttMs !== null &&
    Number.isFinite(sample.rttMs)
  );
}

function computeStats(points: readonly LatencyPoint[], target: LatencyTarget): LatencyStats {
  const samples = points
    .map((point) => (target === "gateway" ? point.gateway : point.wan))
    .filter((sample): sample is LatencySample => sample !== null);
  if (samples.length === 0) return EMPTY_STATS;

  const total = samples.length;
  const successes = samples
    .filter((sample) => isValidRtt(sample))
    .map((sample) => sample.rttMs);
  const last = samples[samples.length - 1];
  const currentMs = isValidRtt(last) ? last.rttMs : null;

  if (successes.length === 0) {
    return {
      currentMs: null,
      avgMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      packetLossPct: 100,
    };
  }

  const average = successes.reduce((sum, value) => sum + value, 0) / successes.length;
  const minimum = Math.min(...successes);
  const maximum = Math.max(...successes);
  let jitter = 0;
  if (successes.length >= 2) {
    let totalDiff = 0;
    for (let index = 1; index < successes.length; index += 1) {
      totalDiff += Math.abs(successes[index] - successes[index - 1]);
    }
    jitter = totalDiff / (successes.length - 1);
  }
  const failures = total - successes.length;

  return {
    currentMs,
    avgMs: average,
    minMs: minimum,
    maxMs: maximum,
    jitterMs: jitter,
    packetLossPct: (failures / total) * 100,
  };
}

function lastSampleFor(
  points: readonly LatencyPoint[],
  target: LatencyTarget,
): LatencySample | null {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const sample = target === "gateway" ? points[index].gateway : points[index].wan;
    if (sample) return sample;
  }
  return null;
}

function formatMs(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("es-ES", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function StatsPanel({
  title,
  ip,
  accent,
  stats,
  currentLost,
  windowMinutes,
}: StatsPanelProps) {
  const lossActive = stats.packetLossPct > 0;
  const items: readonly { label: string; value: string; className: string }[] = [
    {
      label: "RTT actual",
      value: currentLost ? "Timeout" : `${formatMs(stats.currentMs)} ms`,
      className: currentLost ? "text-nd-status-danger" : "text-nd-text-primary",
    },
    {
      label: "Media",
      value: `${formatMs(stats.avgMs)} ms`,
      className: "text-nd-text-primary",
    },
    {
      label: "Mín.",
      value: `${formatMs(stats.minMs)} ms`,
      className: "text-nd-text-primary",
    },
    {
      label: "Máx.",
      value: `${formatMs(stats.maxMs)} ms`,
      className: "text-nd-text-primary",
    },
    {
      label: "Jitter",
      value: `${formatMs(stats.jitterMs)} ms`,
      className: "text-nd-text-primary",
    },
    {
      label: "Pérdida",
      value: `${formatMs(stats.packetLossPct)} %`,
      className: lossActive ? "text-nd-status-danger" : "text-nd-status-online",
    },
  ];

  return (
    <section className="rounded-lg border border-nd-border bg-nd-bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: accent }}
          />
          <h3 className="text-sm font-semibold text-nd-text-primary">{title}</h3>
          {ip && <span className="font-mono text-[10px] text-nd-text-muted">{ip}</span>}
        </div>
        <span className="text-[10px] text-nd-text-muted">Ventana {windowMinutes} min</span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {items.map((item) => (
          <div
            key={item.label}
            className="rounded-md border border-nd-border bg-nd-bg-elevated px-2.5 py-2"
          >
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-nd-text-muted">
              {item.label}
            </dt>
            <dd className={`mt-0.5 text-sm font-semibold tabular-nums ${item.className}`}>
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function LatencyView() {
  const [windowMinutes, setWindowMinutes] = useState<WindowMinutes>(5);
  const [points, setPoints] = useState<LatencyPoint[]>([]);
  const [now, setNow] = useState<number>(() => Date.now());
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [busy, setBusy] = useState<"start" | "stop" | null>(null);

  const mountedRef = useRef(true);
  const acceptingTicksRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getSettings()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch(() => {
        // Sin backend disponible se usan los umbrales por defecto.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getLatencyHistory({ windowMinutes })
      .then((samples) => {
        if (cancelled || !mountedRef.current) return;
        setPoints((previous) => mergeLatencySamples(previous, samples));
        setError(null);
      })
      .catch((loadError) => {
        if (cancelled || !mountedRef.current) return;
        setError(formatError(loadError));
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [windowMinutes]);

  useEffect(() => {
    const unlisteners = [
      netdockEvents.latencyTick((payload) => {
        if (!acceptingTicksRef.current) return;
        setNow(Date.now());
        setPoints((previous) =>
          mergeLatencySamples(previous, [payload.gateway, payload.wan]),
        );
        setIsRunning(true);
      }),
    ];

    return () => {
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, []);

  const handleStart = useCallback(async () => {
    if (busy) return;
    setBusy("start");
    setError(null);
    setNotice(null);
    acceptingTicksRef.current = true;
    try {
      await startLatencyMonitor(
        settings ? { intervalMs: settings.latencyIntervalMs } : {},
      );
      if (!mountedRef.current) return;
      setIsRunning(true);
    } catch (startError) {
      if (mountedRef.current) setError(formatError(startError));
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }, [busy, settings]);

  const handlePause = useCallback(async () => {
    if (busy) return;
    setBusy("stop");
    setError(null);
    setNotice(null);
    acceptingTicksRef.current = false;
    try {
      await stopLatencyMonitor();
      if (!mountedRef.current) return;
      setIsRunning(false);
      setNotice("Monitor pausado. Puedes reanudarlo con Iniciar.");
    } catch (stopError) {
      acceptingTicksRef.current = true;
      if (mountedRef.current) setError(formatError(stopError));
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }, [busy]);

  const handleClearWindow = useCallback(() => {
    setPoints([]);
    setError(null);
    setNotice("Ventana limpia. Las nuevas muestras se agregarán a partir de ahora.");
  }, []);

  const visiblePoints = useMemo(() => {
    const latest = points.length > 0 ? points[points.length - 1].timestamp : 0;
    const end = Math.max(now, latest);
    const start = end - windowMinutes * 60 * 1000;
    return points.filter((point) => point.timestamp >= start && point.timestamp <= end);
  }, [points, windowMinutes, now]);

  const chartPoints = useMemo<LatencyChartPoint[]>(
    () =>
      visiblePoints.map((point) => {
        const gatewayLost =
          point.gateway !== null &&
          (!point.gateway.success ||
            point.gateway.rttMs === null ||
            !Number.isFinite(point.gateway.rttMs));
        const wanLost =
          point.wan !== null &&
          (!point.wan.success ||
            point.wan.rttMs === null ||
            !Number.isFinite(point.wan.rttMs));
        return {
          timestamp: point.timestamp,
          recordedAt: point.recordedAt,
          gatewayRttMs: gatewayLost ? null : (point.gateway?.rttMs ?? null),
          gatewayLost,
          wanRttMs: wanLost ? null : (point.wan?.rttMs ?? null),
          wanLost,
        };
      }),
    [visiblePoints],
  );

  const gatewayStats = useMemo(() => computeStats(visiblePoints, "gateway"), [visiblePoints]);
  const wanStats = useMemo(() => computeStats(visiblePoints, "wan"), [visiblePoints]);

  const lastGatewaySample = useMemo(
    () => lastSampleFor(visiblePoints, "gateway"),
    [visiblePoints],
  );
  const lastWanSample = useMemo(() => lastSampleFor(visiblePoints, "wan"), [visiblePoints]);

  const gatewayCurrentLost =
    lastGatewaySample !== null && !isValidRtt(lastGatewaySample);
  const wanCurrentLost = lastWanSample !== null && !isValidRtt(lastWanSample);

  const gatewayThreshold =
    settings?.latencyGatewayThresholdMs ?? DEFAULT_GATEWAY_THRESHOLD_MS;
  const wanThreshold = settings?.latencyWanThresholdMs ?? DEFAULT_WAN_THRESHOLD_MS;

  const gatewayHasData = lastGatewaySample !== null;
  const wanHasData = lastWanSample !== null;

  const diagnosis = useMemo(() => {
    if (!gatewayHasData && !wanHasData) {
      return {
        badge: "Sin datos",
        badgeClass: "border-nd-border bg-nd-bg-elevated text-nd-text-muted",
        message:
          "Inicia el monitor para recolectar muestras y diferenciar entre afectaciones de la LAN/Wi-Fi y del ISP Claro.",
      };
    }

    const gatewaySpike =
      gatewayStats.maxMs !== null && gatewayStats.maxMs > gatewayThreshold;
    const wanSpike = wanStats.maxMs !== null && wanStats.maxMs > wanThreshold;
    const gatewayAffected =
      gatewayHasData && (gatewaySpike || gatewayStats.packetLossPct > 0);
    const wanAffected = wanHasData && (wanSpike || wanStats.packetLossPct > 0);

    if (gatewayAffected) {
      return {
        badge: "Posible problema local",
        badgeClass:
          "border-nd-status-danger/50 bg-nd-status-danger/10 text-nd-status-danger",
        message: wanAffected
          ? "Gateway y 1.1.1.1 presentan picos o pérdida: probable congestión Wi-Fi, interferencia o carga excesiva en el router local."
          : "Gateway con picos o pérdida mientras 1.1.1.1 permanece estable: probable congestión Wi-Fi, interferencia o carga excesiva en el router local.",
      };
    }

    if (wanAffected) {
      return {
        badge: "Posible ISP (Claro)",
        badgeClass:
          "border-nd-status-warning/50 bg-nd-status-warning/10 text-nd-status-warning",
        message:
          "Gateway saludable y 1.1.1.1 con picos o pérdida: probable saturación o incidencia externa del ISP (Claro).",
      };
    }

    return {
      badge: "Estable",
      badgeClass:
        "border-nd-status-online/50 bg-nd-status-online/10 text-nd-status-online",
      message: "Gateway y 1.1.1.1 sin picos ni pérdida de paquetes en la ventana visible.",
    };
  }, [
    gatewayHasData,
    gatewayStats.maxMs,
    gatewayStats.packetLossPct,
    gatewayThreshold,
    wanHasData,
    wanStats.maxMs,
    wanStats.packetLossPct,
    wanThreshold,
  ]);

  return (
    <section aria-labelledby="latency-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
            Diagnóstico en vivo
          </p>
          <h1 id="latency-view-title" className="text-xl font-semibold text-nd-text-primary">
            Monitor de Latencia
          </h1>
          <p className="text-sm text-nd-text-secondary">
            Serie dual Gateway vs 1.1.1.1 con detección de picos, timeouts y diagnóstico LAN/Wi-Fi
            frente al ISP Claro.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
              isRunning
                ? "border-nd-status-online/50 bg-nd-status-online/10 text-nd-status-online"
                : "border-nd-border bg-nd-bg-elevated text-nd-text-muted"
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                isRunning ? "bg-nd-status-online" : "bg-nd-status-offline"
              }`}
            />
            {isRunning ? "En vivo" : "Pausado"}
          </span>
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy !== null || isRunning}
            className="rounded-md border border-nd-accent-primary/50 bg-nd-accent-primary/15 px-3 py-1.5 text-xs font-semibold text-nd-accent-primary transition-colors hover:bg-nd-accent-primary/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "start" ? "Iniciando…" : "Iniciar"}
          </button>
          <button
            type="button"
            onClick={() => void handlePause()}
            disabled={busy !== null || !isRunning}
            className="rounded-md border border-nd-border bg-nd-bg-elevated px-3 py-1.5 text-xs font-semibold text-nd-text-secondary transition-colors hover:border-nd-status-warning/50 hover:text-nd-status-warning disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "stop" ? "Pausando…" : "Pausar"}
          </button>
          <button
            type="button"
            onClick={handleClearWindow}
            className="rounded-md border border-nd-border bg-nd-bg-elevated px-3 py-1.5 text-xs font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary"
          >
            Limpiar ventana
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded border border-nd-status-danger/40 bg-nd-status-danger/10 px-3 py-2 text-xs text-nd-status-danger"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded border border-nd-accent-secondary/40 bg-nd-accent-secondary/10 px-3 py-2 text-xs text-nd-accent-secondary"
        >
          {notice}
        </div>
      )}

      <section
        aria-labelledby="latency-chart-title"
        className="space-y-3 rounded-lg border border-nd-border bg-nd-bg-surface p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="latency-chart-title" className="text-sm font-semibold text-nd-text-primary">
              Latencia en tiempo real (ms)
            </h2>
            <p className="text-[11px] text-nd-text-muted">
              Cyan: Gateway local · Azul eléctrico: 1.1.1.1 · Rojo: pérdida o timeout
            </p>
          </div>
          <div
            role="group"
            aria-label="Ventana visible"
            className="inline-flex overflow-hidden rounded-md border border-nd-border bg-nd-bg-elevated"
          >
            {WINDOW_OPTIONS.map((option) => {
              const selected = windowMinutes === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setWindowMinutes(option.value)}
                  className={`px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    selected
                      ? "bg-nd-accent-primary/20 text-nd-accent-primary"
                      : "text-nd-text-muted hover:text-nd-text-primary"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {loading && points.length === 0 ? (
          <div className="flex h-[280px] items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-workspace text-sm text-nd-text-muted">
            Cargando historial de latencia…
          </div>
        ) : (
          <LatencyChart points={chartPoints} windowMinutes={windowMinutes} />
        )}
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <StatsPanel
          title="Gateway local"
          ip={lastGatewaySample?.targetIp ?? null}
          accent="var(--nd-accent-secondary)"
          stats={gatewayStats}
          currentLost={gatewayCurrentLost}
          windowMinutes={windowMinutes}
        />
        <StatsPanel
          title="1.1.1.1 (WAN)"
          ip={lastWanSample?.targetIp ?? "1.1.1.1"}
          accent="var(--nd-accent-primary)"
          stats={wanStats}
          currentLost={wanCurrentLost}
          windowMinutes={windowMinutes}
        />
      </div>

      <section
        aria-labelledby="latency-diagnosis-title"
        className="rounded-lg border border-nd-border bg-nd-bg-surface p-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2
              id="latency-diagnosis-title"
              className="text-sm font-semibold text-nd-text-primary"
            >
              Diagnóstico diferencial (LAN/Wi-Fi vs ISP Claro)
            </h2>
            <p className="text-[11px] text-nd-text-muted">
              Umbrales de pico: Gateway &gt; {gatewayThreshold} ms · 1.1.1.1 &gt; {wanThreshold} ms
            </p>
          </div>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${diagnosis.badgeClass}`}
          >
            {diagnosis.badge}
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-nd-text-secondary">
          {diagnosis.message}
        </p>
      </section>
    </section>
  );
}

export default LatencyView;
