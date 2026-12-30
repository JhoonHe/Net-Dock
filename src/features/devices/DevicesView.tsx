import { useEffect, useRef, useState } from "react";
import { netdockEvents } from "../../lib/tauri";
import type { DiscoveredDevice } from "../../types/netdock";

interface ProgressState {
  scanned: number;
  total: number;
  phase: string;
}

const PHASE_LABELS: Record<string, string> = {
  ping: "Sondeando hosts (ICMP)",
  arp: "Leyendo tabla ARP",
  oui: "Resolviendo fabricante OUI",
  merge: "Consolidando resultados",
};

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatVendor(device: DiscoveredDevice): string {
  return device.vendor ?? "Fabricante desconocido";
}

function DeviceBadges({ device }: { device: DiscoveredDevice }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {device.isGateway && (
        <span className="rounded border border-nd-accent-secondary/40 bg-nd-accent-secondary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-nd-accent-secondary">
          Gateway
        </span>
      )}
      {device.isLocal && (
        <span className="rounded border border-nd-accent-primary/40 bg-nd-accent-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-nd-accent-primary">
          Este equipo
        </span>
      )}
      {device.isStatic && !device.isGateway && !device.isLocal && (
        <span className="rounded border border-nd-border bg-nd-bg-elevated px-1.5 py-0.5 text-[10px] font-medium text-nd-text-muted">
          Estática
        </span>
      )}
    </div>
  );
}

export function DevicesView() {
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scanningRef = useRef(false);

  useEffect(() => {
    let active = true;
    const unlisteners = [
      netdockEvents.scanProgress((payload) => {
        if (!active) return;
        if (!scanningRef.current) {
          scanningRef.current = true;
          setIsScanning(true);
          setDevices([]);
          setDurationMs(null);
          setError(null);
        }
        setProgress({
          scanned: payload.scanned,
          total: payload.total,
          phase: payload.phase,
        });
        if (payload.device) {
          const incoming = payload.device;
          setDevices((previous) => {
            const existingIndex = previous.findIndex(
              (item) => item.macAddress === incoming.macAddress && item.ip === incoming.ip,
            );
            if (existingIndex === -1) return [...previous, incoming];
            const next = [...previous];
            next[existingIndex] = incoming;
            return next;
          });
        }
      }),
      netdockEvents.scanComplete((payload) => {
        if (!active) return;
        scanningRef.current = false;
        setIsScanning(false);
        setProgress(null);
        setDurationMs(payload.durationMs ?? payload.summary.durationMs);
        if (payload.summary.devices) {
          setDevices(payload.summary.devices);
        }
      }),
    ];

    return () => {
      active = false;
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, []);

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(0, Math.round((progress.scanned / progress.total) * 100)))
      : 0;
  const phaseLabel = progress ? PHASE_LABELS[progress.phase] ?? progress.phase : null;

  return (
    <section aria-labelledby="devices-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
            Inventario LAN
          </p>
          <h1 id="devices-view-title" className="text-xl font-semibold text-nd-text-primary">
            Dispositivos LAN
          </h1>
          <p className="text-sm text-nd-text-secondary">
            Dispositivos descubiertos en la subred activa con fabricante OUI.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-nd-text-muted" aria-live="polite">
          {isScanning && progress && (
            <span>
              {phaseLabel} · {progress.scanned}/{progress.total} ({progressPercent}%)
            </span>
          )}
          {!isScanning && durationMs !== null && (
            <span title="Duración del último escaneo">
              Duración: <span className="text-nd-text-secondary">{formatDuration(durationMs)}</span>
            </span>
          )}
        </div>
      </header>

      {isScanning && (
        <div className="space-y-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-nd-bg-elevated">
            <div
              className="h-full rounded-full bg-nd-accent-secondary transition-[width] duration-150"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <p className="text-[11px] text-nd-text-muted">
            {phaseLabel}
            {progress ? ` · ${progress.scanned}/${progress.total}` : ""}
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded border border-nd-status-danger/40 bg-nd-status-danger/10 px-3 py-2 text-xs text-nd-status-danger"
        >
          {error}
        </div>
      )}

      {devices.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <div className="max-w-md space-y-1.5">
            <p className="text-sm font-medium text-nd-text-primary">
              {isScanning ? "Descubriendo dispositivos…" : "Aún no hay dispositivos"}
            </p>
            <p className="text-xs leading-relaxed text-nd-text-muted">
              {isScanning
                ? "Los equipos aparecerán aquí a medida que el escaneo y el enriquecimiento OUI avancen."
                : "Pulsa «Escanear LAN» en la barra superior para descubrir los equipos activos de la subred."}
            </p>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-nd-border bg-nd-bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead className="bg-nd-bg-elevated text-[11px] uppercase tracking-wide text-nd-text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">IP</th>
                  <th scope="col" className="px-3 py-2 font-medium">MAC</th>
                  <th scope="col" className="px-3 py-2 font-medium">Fabricante (OUI)</th>
                  <th scope="col" className="px-3 py-2 font-medium">Etiquetas</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => (
                  <tr
                    key={`${device.macAddress}-${device.ip}`}
                    className="border-t border-nd-border transition-colors hover:bg-nd-bg-elevated"
                  >
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-nd-text-primary">
                      {device.ip}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-nd-text-secondary">
                      {device.macAddress}
                    </td>
                    <td className="px-3 py-2 text-nd-text-secondary">{formatVendor(device)}</td>
                    <td className="px-3 py-2">
                      <DeviceBadges device={device} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

export default DevicesView;
