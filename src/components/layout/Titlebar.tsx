import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "../common/BrandLogo";
import { listInterfaces, netdockEvents, scanNetwork } from "../../lib/tauri";
import type { NetworkInterface } from "../../types/netdock";

function TitleIcon({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export interface TitlebarProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  /** Acción de escaneo rápido; se conecta al motor LAN. */
  onQuickScan?: () => void;
}

interface ScanProgressState {
  scanned: number;
  total: number;
  phase: string;
}

/**
 * Barra superior (36px): marca, selector de interfaz/subred,
 * escaneo rápido con progreso y controles de ventana.
 */
export function Titlebar({ sidebarCollapsed, onToggleSidebar, onQuickScan }: TitlebarProps) {
  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    listInterfaces({ includeVirtual: true })
      .then((detected) => {
        if (cancelled) return;
        setInterfaces(detected);
        setSelectedId((current) => {
          if (current && detected.some((item) => item.id === current)) return current;
          return detected[0]?.id ?? "";
        });
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const unlisteners: Array<Promise<() => void>> = [];

    unlisteners.push(
      netdockEvents.scanProgress((payload) => {
        if (!active) return;
        setIsScanning(true);
        setProgress({
          scanned: payload.scanned,
          total: payload.total,
          phase: payload.phase,
        });
      }),
      netdockEvents.scanComplete(() => {
        if (!active) return;
        setIsScanning(false);
        setProgress(null);
      }),
    );

    return () => {
      active = false;
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, []);

  async function handleScan() {
    if (isScanning) return;
    setError(null);
    setIsScanning(true);
    setProgress(null);
    onQuickScan?.();

    try {
      await scanNetwork(selectedId ? { interfaceId: selectedId } : {});
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  }

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(0, Math.round((progress.scanned / progress.total) * 100)))
      : null;

  return (
    <header
      data-tauri-drag-region
      className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border bg-nd-bg-app pl-1.5"
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          title={`${sidebarCollapsed ? "Expandir" : "Colapsar"} sidebar (Ctrl+B)`}
          aria-label={`${sidebarCollapsed ? "Expandir" : "Colapsar"} barra lateral`}
          aria-pressed={!sidebarCollapsed}
          onClick={onToggleSidebar}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon>
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
          </TitleIcon>
        </button>

        <div data-tauri-drag-region className="flex shrink-0 items-center gap-1.5">
          <BrandLogo size={20} />
          <span className="text-sm font-semibold tracking-tight text-nd-text-primary">NetDock</span>
        </div>

        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-nd-border" />

        <select
          aria-label="Interfaz y subred"
          title="Selector de interfaz/subred"
          value={selectedId}
          disabled={isScanning || interfaces.length === 0}
          onChange={(event) => setSelectedId(event.target.value)}
          className="h-7 max-w-[240px] cursor-pointer rounded border border-nd-border bg-nd-bg-surface px-2 text-xs text-nd-text-secondary outline-none transition-colors hover:bg-nd-bg-elevated focus-visible:border-nd-accent-secondary disabled:cursor-not-allowed disabled:opacity-60"
        >
          {interfaces.length === 0 ? (
            <option value="">Sin interfaces detectadas</option>
          ) : (
            interfaces.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} — {item.cidr}
                {item.isVirtual ? " (virtual)" : ""}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          title={isScanning ? "Escaneo en curso" : "Escanear la red local"}
          aria-busy={isScanning}
          disabled={isScanning}
          onClick={handleScan}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded bg-nd-accent-primary px-2.5 text-xs font-medium text-nd-bg-app transition-colors hover:bg-nd-accent-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <TitleIcon size={14}>
            <path d="M3 7V5a2 2 0 0 1 2-2h2" />
            <path d="M17 3h2a2 2 0 0 1 2 2v2" />
            <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
            <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
            <path d="M7 12h10" />
          </TitleIcon>
          <span className="hidden sm:inline">{isScanning ? "Escaneando…" : "Escanear LAN"}</span>
        </button>

        {isScanning && (
          <div
            className="flex min-w-0 items-center gap-2 text-[11px] text-nd-text-secondary"
            aria-live="polite"
          >
            <span className="hidden truncate md:inline">
              {progress ? `${progress.phase} ${progress.scanned}/${progress.total}` : "Iniciando…"}
            </span>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-nd-bg-elevated">
              <div
                className="h-full rounded-full bg-nd-accent-secondary transition-[width] duration-150"
                style={{ width: `${progressPercent ?? 0}%` }}
              />
            </div>
          </div>
        )}

        {error && !isScanning && (
          <span
            role="alert"
            title={error}
            className="hidden max-w-[220px] truncate text-[11px] text-nd-status-danger lg:inline"
          >
            {error}
          </span>
        )}
      </div>

      <div className="flex h-full shrink-0 items-center">
        <button
          type="button"
          title="Minimizar"
          aria-label="Minimizar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon size={14}>
            <path d="M5 12h14" />
          </TitleIcon>
        </button>
        <button
          type="button"
          title="Maximizar"
          aria-label="Maximizar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon size={13}>
            <rect x="4" y="4" width="16" height="16" rx="1.5" />
          </TitleIcon>
        </button>
        <button
          type="button"
          title="Cerrar"
          aria-label="Cerrar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-status-danger hover:text-nd-bg-app"
        >
          <TitleIcon size={15}>
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </TitleIcon>
        </button>
      </div>
    </header>
  );
}

export default Titlebar;
