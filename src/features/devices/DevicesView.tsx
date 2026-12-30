import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  getDevices,
  netdockEvents,
  OPEN_DEVICE_EVENT,
  requestOpenDevice,
  SELECTED_DEVICE_STORAGE_KEY,
  type OpenDeviceDetail,
} from "../../lib/tauri";
import type { Device } from "../../types/netdock";
import {
  DEVICE_TYPE_LABELS,
  DeviceTypeIcon,
  getDeviceTypeLabel,
} from "./DeviceIcon";
import {
  broadcastDeviceFilter,
  copyToClipboard,
  DEVICE_FILTER_CHANGED_EVENT,
  DEVICE_INVENTORY_CHANGED_EVENT,
  DEVICE_QUICK_FILTERS,
  MAC_COPIED_FEEDBACK_MS,
  matchesQuickFilter,
  readStoredDeviceFilter,
  type DeviceFilterChangedDetail,
  type DeviceInventoryChangedDetail,
  type DeviceQuickFilter,
} from "./DeviceInspector";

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

type SortKey = "name" | "ip" | "mac" | "type" | "vendor" | "status" | "trust" | "lastSeen";
type SortDirection = "asc" | "desc";

interface SortState {
  key: SortKey;
  direction: SortDirection;
}

function formatError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatLastSeen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function deviceDisplayName(device: Device): string {
  return device.customName ?? device.hostname ?? device.vendor ?? "Dispositivo desconocido";
}

function ipToNumber(ip: string): number {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return 0;
  return (
    ((parts[0] & 255) << 24) |
    ((parts[1] & 255) << 16) |
    ((parts[2] & 255) << 8) |
    (parts[3] & 255)
  ) >>> 0;
}

function readStoredSelectedMac(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(SELECTED_DEVICE_STORAGE_KEY);
    return stored && stored.trim().length > 0 ? stored : null;
  } catch {
    return null;
  }
}

function sortValue(device: Device, key: SortKey): string | number {
  switch (key) {
    case "name":
      return deviceDisplayName(device).toLowerCase();
    case "ip":
      return ipToNumber(device.lastIp);
    case "mac":
      return device.macAddress.toLowerCase();
    case "type":
      return getDeviceTypeLabel(device.deviceType).toLowerCase();
    case "vendor":
      return (device.vendor ?? "").toLowerCase();
    case "status":
      return device.status === "online" ? 0 : 1;
    case "trust":
      return device.isTrusted ? 0 : 1;
    case "lastSeen":
    default:
      return new Date(device.lastSeen).getTime() || 0;
  }
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className = "",
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
      className={`px-3 py-2 font-medium ${className}`.trim()}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 rounded text-[11px] uppercase tracking-wide transition-colors hover:text-nd-text-primary ${
          active ? "text-nd-accent-secondary" : "text-nd-text-muted"
        }`}
        title={`Ordenar por ${label}`}
      >
        {label}
        <span aria-hidden="true" className="text-[9px]">
          {active ? (sort.direction === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

export function DevicesView() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);

  const [filter, setFilter] = useState<DeviceQuickFilter>(() => readStoredDeviceFilter());
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortState>({ key: "name", direction: "asc" });
  const [selectedMac, setSelectedMac] = useState<string | null>(() =>
    readStoredSelectedMac(),
  );
  const [copiedMac, setCopiedMac] = useState<string | null>(null);

  const scanningRef = useRef(false);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  const loadDevices = useCallback(async () => {
    try {
      const data = await getDevices({});
      if (!mountedRef.current) return;
      setDevices(data);
      setError(null);
    } catch (loadError) {
      if (mountedRef.current) setError(formatError(loadError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadDevices();

    const handleFilterChanged = (event: Event) => {
      const detail = (event as CustomEvent<DeviceFilterChangedDetail>).detail;
      if (detail?.filter) setFilter(detail.filter);
    };

    const handleInventoryChanged = (event: Event) => {
      const detail = (event as CustomEvent<DeviceInventoryChangedDetail>).detail;
      if (detail?.deleted && detail.macAddress) {
        const deletedMac = detail.macAddress.toUpperCase();
        setSelectedMac((current) =>
          current && current.toUpperCase() === deletedMac ? null : current,
        );
      }
      void loadDevices();
    };

    const handleOpenDevice = (event: Event) => {
      const detail = (event as CustomEvent<OpenDeviceDetail>).detail;
      if (detail?.macAddress) setSelectedMac(detail.macAddress);
    };

    window.addEventListener(DEVICE_FILTER_CHANGED_EVENT, handleFilterChanged);
    window.addEventListener(DEVICE_INVENTORY_CHANGED_EVENT, handleInventoryChanged);
    window.addEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);

    const unlisteners = [
      netdockEvents.scanProgress((payload) => {
        if (!mountedRef.current) return;
        if (!scanningRef.current) {
          scanningRef.current = true;
          setIsScanning(true);
          setDurationMs(null);
          setError(null);
        }
        setProgress({
          scanned: payload.scanned,
          total: payload.total,
          phase: payload.phase,
        });
      }),
      netdockEvents.scanComplete((payload) => {
        if (!mountedRef.current) return;
        scanningRef.current = false;
        setIsScanning(false);
        setProgress(null);
        setDurationMs(payload.durationMs ?? payload.summary.durationMs);
        void loadDevices();
      }),
      netdockEvents.deviceUnknownDetected(() => {
        void loadDevices();
      }),
    ];

    return () => {
      mountedRef.current = false;
      window.removeEventListener(DEVICE_FILTER_CHANGED_EVENT, handleFilterChanged);
      window.removeEventListener(DEVICE_INVENTORY_CHANGED_EVENT, handleInventoryChanged);
      window.removeEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [loadDevices]);

  const filterCounts = useMemo(() => {
    const counts: Record<DeviceQuickFilter, number> = {
      all: devices.length,
      online: 0,
      offline: 0,
      trusted: 0,
      unknown: 0,
    };
    for (const device of devices) {
      if (device.status === "online") counts.online += 1;
      else counts.offline += 1;
      if (device.isTrusted) counts.trusted += 1;
      else counts.unknown += 1;
    }
    return counts;
  }, [devices]);

  const visibleDevices = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = devices.filter((device) => {
      if (!matchesQuickFilter(device, filter)) return false;
      if (!query) return true;
      const haystack = [
        device.customName ?? "",
        device.hostname ?? "",
        device.lastIp,
        device.macAddress,
        device.vendor ?? "",
        DEVICE_TYPE_LABELS[device.deviceType] ?? device.deviceType,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });

    const direction = sort.direction === "asc" ? 1 : -1;
    return filtered.sort((a, b) => {
      const valueA = sortValue(a, sort.key);
      const valueB = sortValue(b, sort.key);
      if (typeof valueA === "number" && typeof valueB === "number") {
        if (valueA !== valueB) return (valueA - valueB) * direction;
      } else {
        const comparison = String(valueA).localeCompare(String(valueB), "es", {
          numeric: true,
          sensitivity: "base",
        });
        if (comparison !== 0) return comparison * direction;
      }
      return a.macAddress.localeCompare(b.macAddress);
    });
  }, [devices, filter, search, sort]);

  const handleFilterChange = (next: DeviceQuickFilter) => {
    setFilter(next);
    broadcastDeviceFilter(next);
  };

  const handleSort = (key: SortKey) => {
    setSort((previous) => {
      if (previous.key === key) {
        return {
          key,
          direction: previous.direction === "asc" ? "desc" : "asc",
        };
      }
      return { key, direction: key === "lastSeen" ? "desc" : "asc" };
    });
  };

  const handleSelect = (device: Device) => {
    setSelectedMac(device.macAddress);
    requestOpenDevice(device.macAddress);
  };

  const handleCopyMac = async (event: MouseEvent, macAddress: string) => {
    event.stopPropagation();
    setError(null);
    try {
      await copyToClipboard(macAddress);
      if (!mountedRef.current) return;
      setCopiedMac(macAddress);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedMac(null);
      }, MAC_COPIED_FEEDBACK_MS);
    } catch (copyError) {
      if (mountedRef.current) setError(formatError(copyError));
    }
  };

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
            Inventario persistido en SQLite con lista blanca, búsqueda, ordenamiento y gestión de metadatos.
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

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-nd-border bg-nd-bg-surface px-3 py-2.5">
        <div
          role="group"
          aria-label="Filtros rápidos de dispositivos"
          className="flex flex-wrap items-center gap-1"
        >
          {DEVICE_QUICK_FILTERS.map((option) => {
            const active = filter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleFilterChange(option.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-nd-accent-primary bg-nd-accent-primary/15 text-nd-accent-primary"
                    : "border-nd-border bg-nd-bg-elevated text-nd-text-secondary hover:text-nd-text-primary"
                }`}
              >
                {option.label}
                <span
                  className={`rounded px-1 text-[10px] tabular-nums ${
                    active
                      ? "bg-nd-accent-primary/20 text-nd-accent-primary"
                      : "bg-nd-bg-surface text-nd-text-muted"
                  }`}
                >
                  {filterCounts[option.id]}
                </span>
              </button>
            );
          })}
        </div>

        <label className="relative ml-auto flex min-w-[220px] flex-1 items-center sm:max-w-xs">
          <span className="sr-only">Buscar dispositivos</span>
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="pointer-events-none absolute left-2 text-nd-text-muted"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por nombre, IP, MAC o fabricante…"
            className="w-full rounded-md border border-nd-border bg-nd-bg-elevated py-1 pl-7 pr-2 text-xs text-nd-text-primary placeholder:text-nd-text-muted focus:border-nd-accent-secondary focus:outline-none"
          />
        </label>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <p className="text-sm text-nd-text-muted">Cargando inventario…</p>
        </div>
      ) : devices.length === 0 ? (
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
      ) : visibleDevices.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <p className="text-sm text-nd-text-muted">
            No hay dispositivos que coincidan con los filtros o la búsqueda.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-nd-border bg-nd-bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead className="bg-nd-bg-elevated text-[11px] uppercase tracking-wide text-nd-text-muted">
                <tr>
                  <SortHeader label="Dispositivo" sortKey="name" sort={sort} onSort={handleSort} />
                  <SortHeader label="IP" sortKey="ip" sort={sort} onSort={handleSort} />
                  <SortHeader label="MAC" sortKey="mac" sort={sort} onSort={handleSort} />
                  <SortHeader label="Tipo" sortKey="type" sort={sort} onSort={handleSort} />
                  <SortHeader label="Fabricante" sortKey="vendor" sort={sort} onSort={handleSort} />
                  <SortHeader label="Estado" sortKey="status" sort={sort} onSort={handleSort} />
                  <SortHeader label="Confianza" sortKey="trust" sort={sort} onSort={handleSort} />
                  <SortHeader label="Última vez" sortKey="lastSeen" sort={sort} onSort={handleSort} />
                </tr>
              </thead>
              <tbody>
                {visibleDevices.map((device) => {
                  const isSelected =
                    selectedMac !== null &&
                    selectedMac.toUpperCase() === device.macAddress.toUpperCase();
                  const isCopied = copiedMac === device.macAddress;
                  const online = device.status === "online";
                  return (
                    <tr
                      key={device.macAddress}
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={() => handleSelect(device)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          handleSelect(device);
                        }
                      }}
                      className={`cursor-pointer border-t border-nd-border transition-colors hover:bg-nd-bg-elevated focus-visible:bg-nd-bg-elevated ${
                        isSelected ? "bg-nd-accent-primary/10" : ""
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <DeviceTypeIcon
                            type={device.deviceType}
                            status={device.status}
                            isTrusted={device.isTrusted}
                            size={18}
                          />
                          <div className="min-w-0">
                            <p
                              className="max-w-[200px] truncate font-medium text-nd-text-primary"
                              title={deviceDisplayName(device)}
                            >
                              {deviceDisplayName(device)}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              {device.isGateway && (
                                <span className="rounded border border-nd-accent-secondary/40 bg-nd-accent-secondary/10 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-nd-accent-secondary">
                                  Gateway
                                </span>
                              )}
                              {device.isLocal && (
                                <span className="rounded border border-nd-accent-primary/40 bg-nd-accent-primary/10 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-nd-accent-primary">
                                  Este equipo
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-nd-text-primary">
                        {device.lastIp}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-nd-text-secondary">
                            {device.macAddress}
                          </span>
                          <button
                            type="button"
                            title="Copiar dirección MAC"
                            aria-label={`Copiar MAC ${device.macAddress}`}
                            onClick={(event) => void handleCopyMac(event, device.macAddress)}
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                              isCopied
                                ? "border-nd-status-online/50 bg-nd-status-online/10 text-nd-status-online"
                                : "border-nd-border bg-nd-bg-elevated text-nd-text-muted hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary"
                            }`}
                          >
                            {isCopied ? (
                              <>
                                <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M20 6 9 17l-5-5" />
                                </svg>
                                Copiada
                              </>
                            ) : (
                              <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <rect x="8" y="8" width="12" height="12" rx="2" />
                                <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
                              </svg>
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-nd-text-secondary">
                        <span className="inline-flex items-center gap-1.5">
                          <DeviceTypeIcon
                            type={device.deviceType}
                            status={device.status}
                            isTrusted={device.isTrusted}
                            size={14}
                          />
                          {getDeviceTypeLabel(device.deviceType)}
                        </span>
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2 text-nd-text-secondary" title={device.vendor ?? undefined}>
                        {device.vendor ?? "Desconocido"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            online
                              ? "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online"
                              : "border-nd-border bg-nd-bg-elevated text-nd-status-offline"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${
                              online ? "bg-nd-status-online" : "bg-nd-status-offline"
                            }`}
                          />
                          {online ? "Online" : "Offline"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            device.isTrusted
                              ? "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online"
                              : "border-nd-status-warning/40 bg-nd-status-warning/10 text-nd-status-warning"
                          }`}
                        >
                          {device.isTrusted ? "Lista blanca" : "Desconocido"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-[11px] text-nd-text-muted">
                        {formatLastSeen(device.lastSeen)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

export default DevicesView;
