import { useCallback, useEffect, useRef, useState } from "react";
import { getDevices, listInterfaces, netdockEvents } from "../../lib/tauri";
import {
  DEVICE_INVENTORY_CHANGED_EVENT,
} from "../../features/devices/DeviceInspector";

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

function formatLossPct(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return value.toLocaleString("es-ES", { maximumFractionDigits: 1 });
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
  const [liveOnline, setLiveOnline] = useState<number>(online);
  const [liveTotal, setLiveTotal] = useState<number>(total);
  const [liveUnknown, setLiveUnknown] = useState<number>(unknownCount);
  const [liveGatewayRtt, setLiveGatewayRtt] = useState<number | null>(gatewayRttMs);
  const [liveWanRtt, setLiveWanRtt] = useState<number | null>(wanRttMs);
  const [liveLoss, setLiveLoss] = useState<{ gateway: number; wan: number } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    setLiveCidr(cidr);
  }, [cidr]);

  useEffect(() => {
    setLiveLastScanAt(lastScanAt);
  }, [lastScanAt]);

  useEffect(() => {
    setLiveOnline(online);
  }, [online]);

  useEffect(() => {
    setLiveTotal(total);
  }, [total]);

  useEffect(() => {
    setLiveUnknown(unknownCount);
  }, [unknownCount]);

  useEffect(() => {
    setLiveGatewayRtt(gatewayRttMs);
  }, [gatewayRttMs]);

  useEffect(() => {
    setLiveWanRtt(wanRttMs);
  }, [wanRttMs]);

  const refreshInventory = useCallback(async () => {
    try {
      const devices = await getDevices({});
      if (!mountedRef.current) return;
      let onlineCount = 0;
      let unknown = 0;
      for (const device of devices) {
        if (device.status === "online") onlineCount += 1;
        if (!device.isTrusted) unknown += 1;
      }
      setLiveOnline(onlineCount);
      setLiveTotal(devices.length);
      setLiveUnknown(unknown);
    } catch {
      // Fuera de Tauri o ante un fallo temporal se conservan los últimos valores.
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshInventory();

    let active = true;

    listInterfaces()
      .then((interfaces) => {
        if (!active) return;
        if (!cidr && interfaces[0]) {
          setLiveCidr(interfaces[0].cidr);
        }
      })
      .catch(() => undefined);

    const handleInventoryChanged = () => {
      void refreshInventory();
    };

    window.addEventListener(DEVICE_INVENTORY_CHANGED_EVENT, handleInventoryChanged);

    const unlisteners = [
      netdockEvents.scanComplete((payload) => {
        if (!active) return;
        setLiveCidr(payload.summary.cidr);
        setLiveLastScanAt(new Date().toISOString());
        void refreshInventory();
      }),
      netdockEvents.deviceUnknownDetected(() => {
        void refreshInventory();
      }),
      netdockEvents.latencyTick((payload) => {
        if (!active) return;
        const gatewayRtt =
          payload.gateway.success &&
          payload.gateway.rttMs !== null &&
          Number.isFinite(payload.gateway.rttMs)
            ? payload.gateway.rttMs
            : null;
        const wanRtt =
          payload.wan.success &&
          payload.wan.rttMs !== null &&
          Number.isFinite(payload.wan.rttMs)
            ? payload.wan.rttMs
            : null;
        setLiveGatewayRtt(gatewayRtt);
        setLiveWanRtt(wanRtt);
        setLiveLoss({
          gateway: payload.stats.gateway.packetLossPct,
          wan: payload.stats.wan.packetLossPct,
        });
      }),
    ];

    return () => {
      active = false;
      mountedRef.current = false;
      window.removeEventListener(DEVICE_INVENTORY_CHANGED_EVENT, handleInventoryChanged);
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [cidr, refreshInventory]);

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
          <span className="text-nd-status-online">{liveOnline}</span>/{liveTotal} Online
        </span>
        <Divider />
        <span
          title="Dispositivos desconocidos (fuera de lista blanca)"
          className={liveUnknown > 0 ? "text-nd-status-warning" : "text-nd-text-muted"}
        >
          {liveUnknown} Desc.
        </span>
        <Divider />
        <span title="RTT hacia el gateway" className="text-nd-text-muted">
          GW:{" "}
          <span
            className={
              liveGatewayRtt === null && liveLoss !== null && liveLoss.gateway > 0
                ? "text-nd-status-danger"
                : "text-nd-text-secondary"
            }
          >
            {formatRtt(liveGatewayRtt)}
          </span>
        </span>
        <Divider />
        <span title="RTT hacia 1.1.1.1" className="text-nd-text-muted">
          1.1.1.1:{" "}
          <span
            className={
              liveWanRtt === null && liveLoss !== null && liveLoss.wan > 0
                ? "text-nd-status-danger"
                : "text-nd-text-secondary"
            }
          >
            {formatRtt(liveWanRtt)}
          </span>
        </span>
        {liveLoss && (liveLoss.gateway > 0 || liveLoss.wan > 0) && (
          <>
            <Divider />
            <span
              role="status"
              title={`Pérdida de paquetes en ventana: Gateway ${formatLossPct(
                liveLoss.gateway,
              )}% · 1.1.1.1 ${formatLossPct(liveLoss.wan)}%`}
              className="inline-flex items-center gap-1 font-semibold text-nd-status-danger"
            >
              <svg
                width={11}
                height={11}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                <line x1="12" x2="12" y1="9" y2="13" />
                <line x1="12" x2="12.01" y1="17" y2="17" />
              </svg>
              Pérdida GW {formatLossPct(liveLoss.gateway)}% · 1.1.1.1{" "}
              {formatLossPct(liveLoss.wan)}%
            </span>
          </>
        )}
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
