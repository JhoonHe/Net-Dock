import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelSpeedtest,
  getSpeedtestHistory,
  netdockEvents,
  runSpeedtest,
} from "../../lib/tauri";
import type {
  SpeedtestProgressPayload,
  SpeedtestRange,
  SpeedtestResult,
  SpeedtestStage,
} from "../../types/netdock";
import { SpeedtestChart } from "./SpeedtestChart";
import {
  downloadSpeedtestExport,
  type SpeedtestExportFormat,
} from "./export";

const HIDDEN_IDS_STORAGE_KEY = "netdock:speedtest-hidden-ids";
const GAUGE_ARC_LENGTH = Math.PI * 50;

const RANGE_OPTIONS: readonly { value: SpeedtestRange; label: string }[] = [
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
  { value: "all", label: "Todo" },
];

const STAGE_ORDER: readonly SpeedtestStage[] = ["ping", "download", "upload"];

const STAGE_LABELS: Record<SpeedtestStage, string> = {
  ping: "Ping / Jitter",
  download: "Descarga",
  upload: "Subida",
};

interface LiveMeasure {
  download: number | null;
  upload: number | null;
  ping: number | null;
  jitter: number | null;
}

const EMPTY_LIVE: LiveMeasure = {
  download: null,
  upload: null,
  ping: null,
  jitter: null,
};

function formatError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function formatNumber(value: number | null, decimals = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("es-ES", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("es-ES", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function readHiddenIds(): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_IDS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((value): value is number => typeof value === "number"));
  } catch {
    return new Set();
  }
}

function writeHiddenIds(ids: ReadonlySet<number>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HIDDEN_IDS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Sin almacenamiento disponible: la eliminación sigue funcionando en memoria.
  }
}

function matchesRange(createdAt: string, range: SpeedtestRange): boolean {
  if (range === "all") return true;
  const time = new Date(createdAt).getTime();
  if (!Number.isFinite(time)) return true;
  const days = range === "7d" ? 7 : 30;
  return time >= Date.now() - days * 24 * 60 * 60 * 1000;
}

function sortNewestFirst(items: SpeedtestResult[]): SpeedtestResult[] {
  return items.sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime() || 0;
    const timeB = new Date(b.createdAt).getTime() || 0;
    if (timeA !== timeB) return timeB - timeA;
    return b.id - a.id;
  });
}

function pickGaugeScale(value: number | null, scales: readonly number[]): number {
  if (value === null || !Number.isFinite(value)) return scales[0];
  const found = scales.find((scale) => value <= scale);
  return found ?? scales[scales.length - 1];
}

interface GaugeCardProps {
  label: string;
  value: number | null;
  unit: string;
  decimals: number;
  accent: string;
  scales: readonly number[];
}

function GaugeCard({ label, value, unit, decimals, accent, scales }: GaugeCardProps) {
  const scaleMax = pickGaugeScale(value, scales);
  const fraction =
    value !== null && Number.isFinite(value)
      ? Math.min(1, Math.max(0, value / scaleMax))
      : 0;
  const dash = fraction * GAUGE_ARC_LENGTH;

  return (
    <div className="rounded-lg border border-nd-border bg-nd-bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-nd-text-muted">
          {label}
        </p>
        <span className="rounded border border-nd-border bg-nd-bg-elevated px-1.5 py-0.5 text-[10px] font-medium text-nd-text-muted">
          {unit}
        </span>
      </div>

      <p className="mt-1.5 text-2xl font-semibold tabular-nums text-nd-text-primary">
        {value === null ? "—" : formatNumber(value, decimals)}
      </p>

      <svg
        viewBox="0 0 120 64"
        className="mt-1 h-9 w-full"
        aria-hidden="true"
        preserveAspectRatio="none"
      >
        <path
          d="M 10 56 A 50 50 0 0 1 110 56"
          fill="none"
          stroke="var(--nd-border)"
          strokeWidth={7}
          strokeLinecap="round"
        />
        <path
          d="M 10 56 A 50 50 0 0 1 110 56"
          fill="none"
          stroke={accent}
          strokeWidth={7}
          strokeLinecap="round"
          strokeDasharray={`${dash.toFixed(2)} ${GAUGE_ARC_LENGTH.toFixed(2)}`}
        />
      </svg>

      <p className="mt-0.5 text-[10px] text-nd-text-muted">
        Escala 0–{scaleMax.toLocaleString("es-ES")} {unit}
      </p>
    </div>
  );
}

export function SpeedtestView() {
  const [range, setRange] = useState<SpeedtestRange>("all");
  const [history, setHistory] = useState<SpeedtestResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [hiddenIds, setHiddenIds] = useState<Set<number>>(readHiddenIds);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [stage, setStage] = useState<SpeedtestStage | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [live, setLive] = useState<LiveMeasure>(EMPTY_LIVE);

  const mountedRef = useRef(true);
  const runningRef = useRef(false);
  const cancelledRunRef = useRef(false);
  const runTokenRef = useRef(0);
  const pingSamplesRef = useRef<number[]>([]);
  const rangeRef = useRef<SpeedtestRange>(range);

  useEffect(() => {
    rangeRef.current = range;
  }, [range]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getSpeedtestHistory({ range })
      .then((data) => {
        if (cancelled) return;
        setHistory(data);
        setError(null);
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(formatError(loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    setPendingDeleteId(null);
    return () => {
      cancelled = true;
    };
  }, [range]);

  const applyCompletedResult = useCallback((result: SpeedtestResult) => {
    if (!matchesRange(result.createdAt, rangeRef.current)) return;
    setHistory((previous) => {
      const next = [result, ...previous.filter((item) => item.id !== result.id)];
      return sortNewestFirst(next);
    });
  }, []);

  const handleProgress = useCallback((payload: SpeedtestProgressPayload) => {
    if (!runningRef.current) return;
    setStage(payload.stage);
    setProgressPct(
      Number.isFinite(payload.progressPct)
        ? Math.min(100, Math.max(0, payload.progressPct))
        : 0,
    );

    if (payload.stage === "ping") {
      if (typeof payload.pingMs === "number" && Number.isFinite(payload.pingMs)) {
        const samples = [...pingSamplesRef.current, payload.pingMs];
        pingSamplesRef.current = samples;
        let jitter: number | null = null;
        if (samples.length >= 2) {
          let totalDiff = 0;
          for (let index = 1; index < samples.length; index += 1) {
            totalDiff += Math.abs(samples[index] - samples[index - 1]);
          }
          jitter = totalDiff / (samples.length - 1);
        }
        setLive((previous) => ({ ...previous, ping: payload.pingMs ?? null, jitter }));
      }
      return;
    }

    if (typeof payload.currentMbps === "number" && Number.isFinite(payload.currentMbps)) {
      const key = payload.stage === "download" ? "download" : "upload";
      setLive((previous) => ({ ...previous, [key]: payload.currentMbps ?? null }));
    }
  }, []);

  useEffect(() => {
    const unlisteners = [
      netdockEvents.speedtestProgress(handleProgress),
      netdockEvents.speedtestComplete((payload) => {
        applyCompletedResult(payload.result);
      }),
    ];

    return () => {
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [applyCompletedResult, handleProgress]);

  const visibleHistory = useMemo(
    () => history.filter((item) => !hiddenIds.has(item.id)),
    [history, hiddenIds],
  );

  const handleStart = async () => {
    if (isRunning) return;
    const runToken = runTokenRef.current + 1;
    runTokenRef.current = runToken;
    runningRef.current = true;
    cancelledRunRef.current = false;
    pingSamplesRef.current = [];

    setIsRunning(true);
    setIsCancelling(false);
    setStage("ping");
    setProgressPct(0);
    setLive(EMPTY_LIVE);
    setError(null);
    setNotice(null);

    try {
      const result = await runSpeedtest({ provider: "cloudflare" });
      if (!mountedRef.current || runTokenRef.current !== runToken) return;
      applyCompletedResult(result);
      setLive({
        download: result.downloadMbps,
        upload: result.uploadMbps,
        ping: result.pingMs,
        jitter: result.jitterMs,
      });
      setStage(null);
      setProgressPct(100);
      setNotice("Prueba completada y guardada en el historial.");
    } catch (runError) {
      if (!mountedRef.current || runTokenRef.current !== runToken) return;
      if (cancelledRunRef.current) {
        setStage(null);
        setNotice("Prueba de velocidad cancelada.");
      } else {
        setStage(null);
        setError(formatError(runError));
      }
    } finally {
      if (runTokenRef.current === runToken) {
        runningRef.current = false;
        cancelledRunRef.current = false;
        if (mountedRef.current) {
          setIsRunning(false);
          setIsCancelling(false);
        }
      }
    }
  };

  const handleCancel = async () => {
    if (!isRunning || isCancelling) return;
    cancelledRunRef.current = true;
    setIsCancelling(true);
    setError(null);
    try {
      await cancelSpeedtest();
    } catch (cancelError) {
      cancelledRunRef.current = false;
      if (mountedRef.current) {
        setIsCancelling(false);
        setError(formatError(cancelError));
      }
    }
  };

  const handleDelete = (id: number) => {
    setHiddenIds((previous) => {
      const next = new Set(previous);
      next.add(id);
      writeHiddenIds(next);
      return next;
    });
    setPendingDeleteId(null);
    setNotice("Registro eliminado del historial.");
  };

  const handleExport = (format: SpeedtestExportFormat) => {
    if (visibleHistory.length === 0) return;
    setError(null);
    try {
      const filename = downloadSpeedtestExport(format, visibleHistory);
      setNotice(`Historial exportado como ${filename}.`);
    } catch (exportError) {
      setError(formatError(exportError));
    }
  };

  const clampedProgress = Math.min(100, Math.max(0, progressPct));
  const activeStageIndex = stage ? STAGE_ORDER.indexOf(stage) : -1;

  return (
    <section aria-labelledby="speedtest-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
            Diagnóstico de velocidad
          </p>
          <h1 id="speedtest-view-title" className="text-xl font-semibold text-nd-text-primary">
            Speedtest
          </h1>
          <p className="text-sm text-nd-text-secondary">
            Mide la velocidad de tu conexión con Cloudflare y consulta el historial guardado.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={isRunning}
            className="rounded-md border border-nd-accent-primary/50 bg-nd-accent-primary/15 px-3 py-1.5 text-xs font-semibold text-nd-accent-primary transition-colors hover:bg-nd-accent-primary/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRunning ? "Midiendo…" : "Iniciar prueba"}
          </button>
          <button
            type="button"
            onClick={() => void handleCancel()}
            disabled={!isRunning || isCancelling}
            className="rounded-md border border-nd-status-danger/50 bg-nd-status-danger/10 px-3 py-1.5 text-xs font-semibold text-nd-status-danger transition-colors hover:bg-nd-status-danger/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isCancelling ? "Cancelando…" : "Cancelar"}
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

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <GaugeCard
          label="Descarga"
          value={live.download}
          unit="Mbps"
          decimals={2}
          accent="var(--nd-accent-secondary)"
          scales={[100, 500, 1000, 2500]}
        />
        <GaugeCard
          label="Subida"
          value={live.upload}
          unit="Mbps"
          decimals={2}
          accent="var(--nd-accent-primary)"
          scales={[50, 200, 500, 1000]}
        />
        <GaugeCard
          label="Ping"
          value={live.ping}
          unit="ms"
          decimals={1}
          accent="var(--nd-status-online)"
          scales={[50, 100, 250, 500]}
        />
        <GaugeCard
          label="Jitter"
          value={live.jitter}
          unit="ms"
          decimals={1}
          accent="var(--nd-status-warning)"
          scales={[20, 50, 100, 250]}
        />
      </div>

      {isRunning && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-2 rounded-lg border border-nd-border bg-nd-bg-surface px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-nd-text-secondary">
              Etapa actual:{" "}
              <strong className="text-nd-text-primary">
                {stage ? STAGE_LABELS[stage] : "Preparando…"}
              </strong>
            </span>
            <span className="font-semibold tabular-nums text-nd-accent-secondary">
              {clampedProgress.toFixed(1)} %
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-nd-bg-elevated">
            <div
              className="h-full rounded-full bg-nd-accent-primary transition-[width] duration-200"
              style={{ width: `${clampedProgress}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {STAGE_ORDER.map((item, index) => {
              const isActive = item === stage;
              const isDone = activeStageIndex > index;
              return (
                <span
                  key={item}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    isActive
                      ? "border-nd-accent-secondary/50 bg-nd-accent-secondary/15 text-nd-accent-secondary"
                      : isDone
                        ? "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online"
                        : "border-nd-border bg-nd-bg-elevated text-nd-text-muted"
                  }`}
                >
                  {STAGE_LABELS[item]}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <section
        aria-labelledby="speedtest-chart-title"
        className="space-y-3 rounded-lg border border-nd-border bg-nd-bg-surface p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="speedtest-chart-title" className="text-sm font-semibold text-nd-text-primary">
              Histórico de velocidad
            </h2>
            <p className="text-[11px] text-nd-text-muted">
              Descarga y subida (Mbps) a lo largo del tiempo.
            </p>
          </div>
          <div
            role="group"
            aria-label="Filtro temporal"
            className="inline-flex overflow-hidden rounded-md border border-nd-border bg-nd-bg-elevated"
          >
            {RANGE_OPTIONS.map((option) => {
              const selected = range === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setRange(option.value)}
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

        {loading ? (
          <div className="flex h-[264px] items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-workspace text-sm text-nd-text-muted">
            Cargando historial…
          </div>
        ) : (
          <SpeedtestChart results={visibleHistory} />
        )}
      </section>

      <section
        aria-labelledby="speedtest-table-title"
        className="space-y-3 rounded-lg border border-nd-border bg-nd-bg-surface p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="speedtest-table-title" className="text-sm font-semibold text-nd-text-primary">
              Historial de mediciones
            </h2>
            <p className="text-[11px] text-nd-text-muted">
              {visibleHistory.length} registro{visibleHistory.length === 1 ? "" : "s"} en el rango
              seleccionado.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport("csv")}
              disabled={loading || visibleHistory.length === 0}
              className="rounded-md border border-nd-border bg-nd-bg-elevated px-2.5 py-1 text-[11px] font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary disabled:cursor-not-allowed disabled:opacity-40"
            >
              Exportar CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport("json")}
              disabled={loading || visibleHistory.length === 0}
              className="rounded-md border border-nd-border bg-nd-bg-elevated px-2.5 py-1 text-[11px] font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-primary/50 hover:text-nd-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              Exportar JSON
            </button>
          </div>
        </div>

        {loading ? (
          <p className="rounded-lg border border-dashed border-nd-border bg-nd-bg-workspace p-4 text-center text-sm text-nd-text-muted">
            Cargando historial…
          </p>
        ) : visibleHistory.length === 0 ? (
          <p className="rounded-lg border border-dashed border-nd-border bg-nd-bg-workspace p-4 text-center text-xs text-nd-text-muted">
            No hay mediciones guardadas para el rango seleccionado.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-nd-border text-[10px] uppercase tracking-wide text-nd-text-muted">
                  <th className="px-2 py-2 font-semibold">Fecha</th>
                  <th className="px-2 py-2 text-right font-semibold">Descarga (Mbps)</th>
                  <th className="px-2 py-2 text-right font-semibold">Subida (Mbps)</th>
                  <th className="px-2 py-2 text-right font-semibold">Ping (ms)</th>
                  <th className="px-2 py-2 text-right font-semibold">Jitter (ms)</th>
                  <th className="px-2 py-2 text-right font-semibold">Pérdida (%)</th>
                  <th className="px-2 py-2 font-semibold">Servidor / ISP</th>
                  <th className="px-2 py-2 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {visibleHistory.map((result) => {
                  const deleting = pendingDeleteId === result.id;
                  return (
                    <tr
                      key={result.id}
                      className="border-b border-nd-border/60 last:border-b-0 hover:bg-nd-bg-elevated/60"
                    >
                      <td className="px-2 py-2 align-top">
                        <div className="text-nd-text-primary">
                          {formatTimestamp(result.createdAt)}
                        </div>
                        <div className="text-[10px] text-nd-text-muted">#{result.id}</div>
                      </td>
                      <td className="px-2 py-2 text-right align-top font-medium tabular-nums text-nd-accent-secondary">
                        {formatNumber(result.downloadMbps)}
                      </td>
                      <td className="px-2 py-2 text-right align-top font-medium tabular-nums text-nd-accent-primary">
                        {formatNumber(result.uploadMbps)}
                      </td>
                      <td className="px-2 py-2 text-right align-top tabular-nums text-nd-text-primary">
                        {formatNumber(result.pingMs, 1)}
                      </td>
                      <td className="px-2 py-2 text-right align-top tabular-nums text-nd-text-primary">
                        {formatNumber(result.jitterMs, 1)}
                      </td>
                      <td className="px-2 py-2 text-right align-top tabular-nums text-nd-text-primary">
                        {formatNumber(result.packetLossPct, 1)}
                      </td>
                      <td className="px-2 py-2 align-top">
                        <div className="text-nd-text-secondary">
                          {result.serverName ?? "—"}
                          {result.serverLocation ? ` · ${result.serverLocation}` : ""}
                        </div>
                        <div className="text-[10px] text-nd-text-muted">
                          {result.provider}
                          {result.isp ? ` · ${result.isp}` : ""}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right align-top">
                        {deleting ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(result.id)}
                              className="rounded border border-nd-status-danger/50 bg-nd-status-danger/10 px-2 py-1 text-[10px] font-semibold text-nd-status-danger transition-colors hover:bg-nd-status-danger/20"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(null)}
                              className="rounded border border-nd-border bg-nd-bg-elevated px-2 py-1 text-[10px] font-medium text-nd-text-secondary transition-colors hover:text-nd-text-primary"
                            >
                              No
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(result.id)}
                            className="rounded border border-nd-border bg-nd-bg-elevated px-2 py-1 text-[10px] font-medium text-nd-text-secondary transition-colors hover:border-nd-status-danger/50 hover:text-nd-status-danger"
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}

export default SpeedtestView;
