import { useEffect, useState } from "react";
import { listInterfaces, netdockEvents } from "../../lib/tauri";

export interface StatusBarProps {
  cidr: string | null;
  online: number;
  total: number;
  unknownCount: number;
  gatewayRttMs: number | null;
  wanRttMs: number | null;
  lastScanAt: string | null;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

function formatRtt(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "— ms";
  return `${Math.round(value)} ms`;
}

function formatLastScan(value: string | null): string {
  if (!value) return "Sin escaneo";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function Divider() {
  return <span aria-hidden="true" className="h-3 w-px shrink-0 bg-nd-border" />;
}

/**
 * Barra de estado inferior (24px) con slots de métricas en vivo y toggle de tema.
 */
export function StatusBar({
  cidr,
  online,
  total,
  unknownCount,
  gatewayRttMs,
  wanRttMs,
  lastScanAt,
  theme,
  onToggleTheme,
}: StatusBarProps) {
  const [liveCidr, setLiveCidr] = useState<string | null>(cidr);
  const [liveLastScanAt, setLiveLastScanAt] = useState<string | null>(lastScanAt);

  useEffect(() => {
    setLiveCidr(cidr);
  }, [cidr]);

  useEffect(() => {
    setLiveLastScanAt(lastScanAt);
  }, [lastScanAt]);

  useEffect(() => {
    let active = true;

    listInterfaces()
      .then((interfaces) => {
        if (!active) return;
        if (!cidr && interfaces[0]) {
          setLiveCidr(interfaces[0].cidr);
        }
      })
      .catch(() => undefined);

    const unlisteners = [
      netdockEvents.scanComplete((payload) => {
        if (!active) return;
        setLiveCidr(payload.summary.cidr);
        setLiveLastScanAt(new Date().toISOString());
      }),
    ];

    return () => {
      active = false;
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [cidr]);

  const nextThemeLabel = theme === "dark" ? "claro" : "oscuro";

  return (
    <footer
      aria-label="Barra de estado"
      className="flex h-6 shrink-0 items-center justify-between gap-3 overflow-hidden border-t border-nd-border bg-nd-bg-sidebar px-2 text-[11px] leading-none text-nd-text-secondary"
    >
      <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap">
        <span title="CIDR activo" className="truncate font-medium text-nd-text-primary">
          {liveCidr ? `LAN ${liveCidr}` : "Sin interfaz"}
        </span>
        <Divider />
        <span title="Dispositivos en línea / total">
          <span className="text-nd-status-online">{online}</span>/{total} Online
        </span>
        <Divider />
        <span
          title="Dispositivos desconocidos (fuera de lista blanca)"
          className={unknownCount > 0 ? "text-nd-status-warning" : "text-nd-text-muted"}
        >
          {unknownCount} Desc.
        </span>
        <Divider />
        <span title="RTT hacia el gateway" className="text-nd-text-muted">
          GW: <span className="text-nd-text-secondary">{formatRtt(gatewayRttMs)}</span>
        </span>
        <Divider />
        <span title="RTT hacia 1.1.1.1" className="text-nd-text-muted">
          1.1.1.1: <span className="text-nd-text-secondary">{formatRtt(wanRttMs)}</span>
        </span>
        <Divider />
        <span title="Hora del último escaneo" className="text-nd-text-muted">
          {formatLastScan(liveLastScanAt)}
        </span>
      </div>

      <button
        type="button"
        title={`Cambiar a tema ${nextThemeLabel}`}
        aria-label={`Cambiar a tema ${nextThemeLabel}`}
        aria-pressed={theme === "light"}
        onClick={onToggleTheme}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
      >
        {theme === "dark" ? (
          <svg
            width={13}
            height={13}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
          </svg>
        ) : (
          <svg
            width={13}
            height={13}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2" />
            <path d="M12 20v2" />
            <path d="m4.93 4.93 1.41 1.41" />
            <path d="m17.66 17.66 1.41 1.41" />
            <path d="M2 12h2" />
            <path d="M20 12h2" />
            <path d="m6.34 17.66-1.41 1.41" />
            <path d="m19.07 4.93-1.41 1.41" />
          </svg>
        )}
      </button>
    </footer>
  );
}

export default StatusBar;
