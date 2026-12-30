import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { getDevices, listInterfaces, netdockEvents, requestOpenDevice } from "../../lib/tauri";
import type { Device, NetworkInterface } from "../../types/netdock";
import {
  broadcastDeviceFilter,
  DEVICE_FILTER_CHANGED_EVENT,
  DEVICE_INVENTORY_CHANGED_EVENT,
  DEVICE_QUICK_FILTERS,
  matchesQuickFilter,
  readStoredDeviceFilter,
  type DeviceFilterChangedDetail,
  type DeviceQuickFilter,
} from "../../features/devices/DeviceInspector";

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 360;
export const SIDEBAR_DEFAULT_WIDTH = 260;

export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(value)));
}

export interface SidebarProps {
  collapsed: boolean;
  width: number;
  activeViewLabel: string;
  onToggleCollapsed: () => void;
  onWidthChange: (width: number) => void;
}

function usableHosts(prefixLength: number): number | null {
  if (!Number.isFinite(prefixLength) || prefixLength < 0 || prefixLength > 30) {
    return null;
  }
  return 2 ** (32 - prefixLength) - 2;
}

function shortDeviceName(device: Device): string {
  return device.customName ?? device.hostname ?? device.vendor ?? "Dispositivo desconocido";
}

/**
 * Sidebar colapsable (220px–360px) con redimensionamiento por arrastre/teclado,
 * filtros rápidos (Lista blanca / Desconocidos), resumen de subred y accesos
 * rápidos a Gateway y host local.
 */
export function Sidebar({
  collapsed,
  width,
  activeViewLabel,
  onToggleCollapsed,
  onWidthChange,
}: SidebarProps) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const [filter, setFilter] = useState<DeviceQuickFilter>(() => readStoredDeviceFilter());
  const mountedRef = useRef(true);

  const loadData = useCallback(async () => {
    try {
      const [deviceList, interfaceList] = await Promise.all([
        getDevices({}),
        listInterfaces({ includeVirtual: true }),
      ]);
      if (!mountedRef.current) return;
      setDevices(deviceList);
      setInterfaces(interfaceList);
    } catch {
      // Fuera de Tauri o ante un fallo temporal se conserva el último estado conocido.
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadData();

    const handleFilterChanged = (event: Event) => {
      const detail = (event as CustomEvent<DeviceFilterChangedDetail>).detail;
      if (detail?.filter) setFilter(detail.filter);
    };

    const refresh = () => {
      void loadData();
    };

    window.addEventListener(DEVICE_FILTER_CHANGED_EVENT, handleFilterChanged);
    window.addEventListener(DEVICE_INVENTORY_CHANGED_EVENT, refresh);

    const unlisteners = [
      netdockEvents.scanComplete(refresh),
      netdockEvents.deviceUnknownDetected(refresh),
    ];

    return () => {
      mountedRef.current = false;
      window.removeEventListener(DEVICE_FILTER_CHANGED_EVENT, handleFilterChanged);
      window.removeEventListener(DEVICE_INVENTORY_CHANGED_EVENT, refresh);
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [loadData]);

  const activeInterface = useMemo(() => {
    return (
      interfaces.find((item) => item.isUp && !item.isVirtual && item.ipv4) ??
      interfaces.find((item) => !item.isVirtual) ??
      interfaces[0] ??
      null
    );
  }, [interfaces]);

  const gatewayDevice = useMemo(
    () => devices.find((device) => device.isGateway) ?? null,
    [devices],
  );

  const localDevice = useMemo(
    () => devices.find((device) => device.isLocal) ?? null,
    [devices],
  );

  const counts = useMemo(() => {
    const result: Record<DeviceQuickFilter, number> = {
      all: devices.length,
      online: 0,
      offline: 0,
      trusted: 0,
      unknown: 0,
    };
    for (const option of DEVICE_QUICK_FILTERS) {
      if (option.id === "all") continue;
      result[option.id] = devices.filter((device) =>
        matchesQuickFilter(device, option.id),
      ).length;
    }
    return result;
  }, [devices]);

  const handleFilterClick = (next: DeviceQuickFilter) => {
    setFilter(next);
    broadcastDeviceFilter(next);
  };

  const totalHosts = activeInterface ? usableHosts(activeInterface.prefixLength) : null;

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (collapsed) return;
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = width;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: PointerEvent) => {
      onWidthChange(clampSidebarWidth(startWidth + moveEvent.clientX - startX));
    };

    const stopResize = () => {
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(clampSidebarWidth(width - 10));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(clampSidebarWidth(width + 10));
    }
  };

  return (
    <aside
      aria-label="Barra lateral"
      aria-hidden={collapsed}
      className={`relative flex shrink-0 flex-col overflow-hidden bg-nd-bg-sidebar ${
        collapsed ? "border-r-0" : "border-r border-nd-border"
      }`}
      style={{ width: collapsed ? 0 : width }}
    >
      {!collapsed && (
        <>
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border pl-3 pr-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-nd-text-muted">
              Explorador
            </span>
            <button
              type="button"
              title="Colapsar sidebar (Ctrl+B)"
              aria-label="Colapsar barra lateral"
              onClick={onToggleCollapsed}
              className="flex h-7 w-7 items-center justify-center rounded text-nd-text-muted transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
            >
              <svg
                width={16}
                height={16}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
                <path d="m16 15-3-3 3-3" />
              </svg>
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-3">
            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Vista activa
              </h2>
              <p className="rounded-md border border-nd-border bg-nd-bg-surface px-2.5 py-2 text-sm font-medium text-nd-text-primary">
                {activeViewLabel}
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Filtros rápidos
              </h2>
              <div role="group" aria-label="Filtros rápidos de dispositivos" className="space-y-1">
                {DEVICE_QUICK_FILTERS.map((option) => {
                  const active = filter === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleFilterClick(option.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                        active
                          ? "border-nd-accent-primary/60 bg-nd-accent-primary/15 font-medium text-nd-accent-primary"
                          : "border-transparent bg-nd-bg-surface text-nd-text-secondary hover:border-nd-border hover:text-nd-text-primary"
                      }`}
                    >
                      <span>{option.label}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
                          active
                            ? "bg-nd-accent-primary/20 text-nd-accent-primary"
                            : "bg-nd-bg-elevated text-nd-text-muted"
                        }`}
                      >
                        {counts[option.id]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Resumen de subred
              </h2>
              <div className="space-y-1 rounded-md border border-nd-border bg-nd-bg-surface px-2.5 py-2 text-xs">
                <p className="truncate font-medium text-nd-text-primary" title={activeInterface?.name}>
                  {activeInterface?.name ?? "Sin interfaz detectada"}
                </p>
                <p className="font-mono text-[11px] text-nd-accent-secondary">
                  {activeInterface?.cidr ?? "—"}
                </p>
                {activeInterface && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 pt-1 text-[11px]">
                    <dt className="text-nd-text-muted">Gateway</dt>
                    <dd className="truncate font-mono text-nd-text-secondary">
                      {activeInterface.gateway ?? "—"}
                    </dd>
                    <dt className="text-nd-text-muted">Host local</dt>
                    <dd className="truncate font-mono text-nd-text-secondary">
                      {activeInterface.ipv4}
                    </dd>
                    <dt className="text-nd-text-muted">Inventario</dt>
                    <dd className="text-nd-text-secondary">
                      <span className="text-nd-status-online">{counts.online}</span> / {counts.all} online
                      {counts.unknown > 0 && (
                        <span className="ml-1 text-nd-status-warning">
                          · {counts.unknown} desc.
                        </span>
                      )}
                    </dd>
                    {totalHosts !== null && (
                      <>
                        <dt className="text-nd-text-muted">Hosts útiles</dt>
                        <dd className="text-nd-text-secondary tabular-nums">{totalHosts}</dd>
                      </>
                    )}
                  </dl>
                )}
              </div>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Accesos rápidos
              </h2>
              <div className="space-y-1">
                <button
                  type="button"
                  disabled={!gatewayDevice}
                  onClick={() => gatewayDevice && requestOpenDevice(gatewayDevice.macAddress)}
                  title={
                    gatewayDevice
                      ? `Inspeccionar Gateway (${gatewayDevice.lastIp})`
                      : "Gateway no detectado en el inventario"
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-nd-border bg-nd-bg-surface px-2.5 py-1.5 text-left text-xs text-nd-text-secondary transition-colors hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="truncate">
                    <span className="block font-medium text-nd-text-primary">
                      {gatewayDevice ? shortDeviceName(gatewayDevice) : "Gateway"}
                    </span>
                    <span className="block font-mono text-[10px] text-nd-text-muted">
                      {gatewayDevice?.lastIp ?? activeInterface?.gateway ?? "No disponible"}
                    </span>
                  </span>
                  <span className="shrink-0 rounded border border-nd-accent-secondary/40 bg-nd-accent-secondary/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-nd-accent-secondary">
                    GW
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!localDevice}
                  onClick={() => localDevice && requestOpenDevice(localDevice.macAddress)}
                  title={
                    localDevice
                      ? `Inspeccionar host local (${localDevice.lastIp})`
                      : "Host local no detectado en el inventario"
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-nd-border bg-nd-bg-surface px-2.5 py-1.5 text-left text-xs text-nd-text-secondary transition-colors hover:border-nd-accent-primary/50 hover:text-nd-accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="truncate">
                    <span className="block font-medium text-nd-text-primary">
                      {localDevice ? shortDeviceName(localDevice) : "Este equipo"}
                    </span>
                    <span className="block font-mono text-[10px] text-nd-text-muted">
                      {localDevice?.lastIp ?? activeInterface?.ipv4 ?? "No disponible"}
                    </span>
                  </span>
                  <span className="shrink-0 rounded border border-nd-accent-primary/40 bg-nd-accent-primary/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-nd-accent-primary">
                    Local
                  </span>
                </button>
              </div>
            </section>
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-nd-border px-3 py-2 text-[11px] text-nd-text-muted">
            <span>Colapsar</span>
            <kbd className="rounded border border-nd-border bg-nd-bg-surface px-1.5 py-0.5 font-sans text-[10px] text-nd-text-secondary">
              Ctrl+B
            </kbd>
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar barra lateral"
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={handleResizeKeyDown}
            className="absolute inset-y-0 right-0 w-1 cursor-col-resize touch-none transition-colors hover:bg-nd-accent-primary focus-visible:bg-nd-accent-secondary"
          />
        </>
      )}
    </aside>
  );
}

export default Sidebar;
