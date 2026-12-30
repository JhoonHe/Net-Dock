import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acknowledgeAlerts,
  broadcastAlertsChanged,
  getDeviceEvents,
  getDevices,
  netdockEvents,
  requestOpenDevice,
  setDeviceTrusted,
} from "../../lib/tauri";
import type { Device, DeviceEvent, DeviceEventType } from "../../types/netdock";

const EVENT_TYPES: readonly DeviceEventType[] = [
  "new_device",
  "ip_changed",
  "came_online",
  "went_offline",
];

const EVENT_LABELS: Record<DeviceEventType, string> = {
  new_device: "Dispositivo nuevo",
  ip_changed: "Cambio de IP",
  came_online: "Se conectó",
  went_offline: "Se desconectó",
};

const EVENT_STYLES: Record<DeviceEventType, string> = {
  new_device:
    "border-nd-status-warning/40 bg-nd-status-warning/10 text-nd-status-warning",
  ip_changed:
    "border-nd-accent-secondary/40 bg-nd-accent-secondary/10 text-nd-accent-secondary",
  came_online:
    "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online",
  went_offline:
    "border-nd-border bg-nd-bg-elevated text-nd-text-muted",
};

type TypeFilter = DeviceEventType | "all";
type StatusFilter = "all" | "unread" | "read";

function formatError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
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

function deviceLabel(device: Device | undefined): string {
  if (!device) return "Dispositivo desconocido";
  return device.customName ?? device.hostname ?? device.vendor ?? "Dispositivo desconocido";
}

function describeDetails(details: string | null): string | null {
  if (!details) return null;
  try {
    const parsed: unknown = JSON.parse(details);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const parts = Object.entries(parsed)
        .filter(([, value]) => value !== null && value !== undefined && value !== "")
        .map(([key, value]) => `${key}: ${String(value)}`);
      if (parts.length > 0) return parts.join(" · ");
    }
  } catch {
    // El detalle no es JSON: se muestra tal cual.
  }
  return details;
}

function fallbackCopy(text: string): void {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) {
    throw new Error("El portapapeles no está disponible.");
  }
}

async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  fallbackCopy(text);
}

export function AlertsView() {
  const [events, setEvents] = useState<DeviceEvent[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedMac, setCopiedMac] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [eventsData, devicesData] = await Promise.all([
        getDeviceEvents({}),
        getDevices({}),
      ]);
      if (!mountedRef.current) return;
      setEvents(eventsData);
      setDevices(devicesData);
      setError(null);
      broadcastAlertsChanged(eventsData.filter((event) => !event.acknowledged).length);
    } catch (loadError) {
      if (mountedRef.current) setError(formatError(loadError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadData();

    const unlisteners = [
      netdockEvents.deviceUnknownDetected(() => {
        void loadData();
      }),
    ];

    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [loadData]);

  const devicesByMac = useMemo(() => {
    const map = new Map<string, Device>();
    for (const device of devices) {
      map.set(device.macAddress.toUpperCase(), device);
    }
    return map;
  }, [devices]);

  const unreadCount = useMemo(
    () => events.filter((event) => !event.acknowledged).length,
    [events],
  );

  const filteredEvents = useMemo(
    () =>
      events.filter((event) => {
        if (typeFilter !== "all" && event.eventType !== typeFilter) return false;
        if (statusFilter === "unread" && event.acknowledged) return false;
        if (statusFilter === "read" && !event.acknowledged) return false;
        return true;
      }),
    [events, typeFilter, statusFilter],
  );

  const handleMarkAll = async () => {
    setBusyAction("ack-all");
    setError(null);
    try {
      const changed = await acknowledgeAlerts({});
      if (!mountedRef.current) return;
      setEvents((previous) =>
        previous.map((event) =>
          event.acknowledged ? event : { ...event, acknowledged: true },
        ),
      );
      broadcastAlertsChanged(0);
      setNotice(
        changed > 0
          ? `${changed} alerta${changed === 1 ? "" : "s"} marcada${changed === 1 ? "" : "s"} como leída${changed === 1 ? "" : "s"}.`
          : "No había alertas pendientes.",
      );
    } catch (ackError) {
      if (mountedRef.current) setError(formatError(ackError));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleAcknowledgeOne = async (eventId: number) => {
    setBusyAction(`ack-${eventId}`);
    setError(null);
    try {
      await acknowledgeAlerts({ eventIds: [eventId] });
      if (!mountedRef.current) return;
      const nextUnread = events.filter(
        (event) => !event.acknowledged && event.id !== eventId,
      ).length;
      setEvents((previous) =>
        previous.map((event) =>
          event.id === eventId ? { ...event, acknowledged: true } : event,
        ),
      );
      broadcastAlertsChanged(nextUnread);
    } catch (ackError) {
      if (mountedRef.current) setError(formatError(ackError));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleTrustDevice = async (macAddress: string) => {
    setBusyAction(`trust-${macAddress}`);
    setError(null);
    try {
      const updated = await setDeviceTrusted({ mac: macAddress, isTrusted: true });
      if (!mountedRef.current) return;
      setDevices((previous) => {
        const exists = previous.some(
          (device) => device.macAddress === updated.macAddress,
        );
        if (!exists) return [...previous, updated];
        return previous.map((device) =>
          device.macAddress === updated.macAddress ? updated : device,
        );
      });
      setNotice(`Dispositivo ${updated.macAddress} añadido a la lista blanca.`);
    } catch (trustError) {
      if (mountedRef.current) setError(formatError(trustError));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleCopyMac = async (macAddress: string) => {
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
      }, 1800);
    } catch (copyError) {
      if (mountedRef.current) setError(formatError(copyError));
    }
  };

  const handleOpenDevice = (macAddress: string) => {
    requestOpenDevice(macAddress);
    setNotice(`Abriendo ${macAddress} en Dispositivos LAN…`);
  };

  return (
    <section aria-labelledby="alerts-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
            Seguridad de la LAN
          </p>
          <h1 id="alerts-view-title" className="text-xl font-semibold text-nd-text-primary">
            Alertas y Eventos
          </h1>
          <p className="text-sm text-nd-text-secondary">
            Historial de eventos de dispositivos y alertas de equipos fuera de la lista blanca.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <span className="rounded-full border border-nd-status-danger/40 bg-nd-status-danger/10 px-2.5 py-1 text-[11px] font-semibold text-nd-status-danger">
              {unreadCount} sin leer
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleMarkAll()}
            disabled={unreadCount === 0 || busyAction === "ack-all"}
            className="rounded-md border border-nd-accent-primary/50 bg-nd-accent-primary/10 px-3 py-1.5 text-xs font-medium text-nd-accent-primary transition-colors hover:bg-nd-accent-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busyAction === "ack-all" ? "Marcando…" : "Marcar como leídas"}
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

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-nd-border bg-nd-bg-surface px-3 py-2.5">
        <label className="flex flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-nd-text-muted">
          Tipo
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as TypeFilter)}
            className="rounded-md border border-nd-border bg-nd-bg-elevated px-2 py-1 text-xs normal-case tracking-normal text-nd-text-primary"
          >
            <option value="all">Todos los tipos</option>
            {EVENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {EVENT_LABELS[type]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-nd-text-muted">
          Estado
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            className="rounded-md border border-nd-border bg-nd-bg-elevated px-2 py-1 text-xs normal-case tracking-normal text-nd-text-primary"
          >
            <option value="all">Todas</option>
            <option value="unread">Sin leer</option>
            <option value="read">Leídas</option>
          </select>
        </label>

        <span className="ml-auto text-[11px] text-nd-text-muted">
          {filteredEvents.length} de {events.length} eventos
        </span>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <p className="text-sm text-nd-text-muted">Cargando alertas…</p>
        </div>
      ) : events.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <div className="max-w-md space-y-1.5">
            <p className="text-sm font-medium text-nd-text-primary">Sin eventos registrados</p>
            <p className="text-xs leading-relaxed text-nd-text-muted">
              Cuando un dispositivo nuevo fuera de la lista blanca aparezca en la LAN,
              la alerta se mostrará aquí y en el badge de la barra de actividad.
            </p>
          </div>
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <p className="text-sm text-nd-text-muted">
            No hay alertas que coincidan con los filtros seleccionados.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {filteredEvents.map((event) => {
            const device = devicesByMac.get(event.macAddress.toUpperCase());
            const detailsText = describeDetails(event.details);
            const isTrusted = device?.isTrusted ?? false;
            const isTrustBusy = busyAction === `trust-${event.macAddress}`;
            const isAckBusy = busyAction === `ack-${event.id}`;

            return (
              <li
                key={event.id}
                className={`rounded-lg border px-3 py-2.5 transition-colors ${
                  event.acknowledged
                    ? "border-nd-border bg-nd-bg-surface"
                    : "border-nd-status-warning/30 bg-nd-bg-surface"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          EVENT_STYLES[event.eventType] ?? EVENT_STYLES.went_offline
                        }`}
                      >
                        {EVENT_LABELS[event.eventType] ?? event.eventType}
                      </span>
                      {!event.acknowledged && (
                        <span className="rounded-full bg-nd-status-danger px-1.5 py-0.5 text-[10px] font-semibold text-nd-bg-app">
                          Sin leer
                        </span>
                      )}
                      {isTrusted && (
                        <span className="rounded border border-nd-status-online/40 bg-nd-status-online/10 px-1.5 py-0.5 text-[10px] font-medium text-nd-status-online">
                          Lista blanca
                        </span>
                      )}
                      <time
                        dateTime={event.createdAt}
                        className="text-[11px] text-nd-text-muted"
                      >
                        {formatTimestamp(event.createdAt)}
                      </time>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="font-mono text-nd-text-primary">{event.macAddress}</span>
                      <span className="text-nd-text-secondary">{deviceLabel(device)}</span>
                      {device && (
                        <span className="text-nd-text-muted">IP {device.lastIp}</span>
                      )}
                      {device?.vendor && (
                        <span className="text-nd-text-muted">{device.vendor}</span>
                      )}
                    </div>

                    {detailsText && (
                      <p className="text-[11px] text-nd-text-muted">{detailsText}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenDevice(event.macAddress)}
                      className="rounded border border-nd-border bg-nd-bg-elevated px-2 py-1 text-[11px] font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-primary/50 hover:text-nd-accent-primary"
                    >
                      Abrir dispositivo
                    </button>

                    {device && !isTrusted && (
                      <button
                        type="button"
                        onClick={() => void handleTrustDevice(event.macAddress)}
                        disabled={isTrustBusy}
                        className="rounded border border-nd-status-online/40 bg-nd-status-online/10 px-2 py-1 text-[11px] font-medium text-nd-status-online transition-colors hover:bg-nd-status-online/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isTrustBusy ? "Añadiendo…" : "Añadir a lista blanca"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleCopyMac(event.macAddress)}
                      className="rounded border border-nd-border bg-nd-bg-elevated px-2 py-1 text-[11px] font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary"
                    >
                      {copiedMac === event.macAddress ? "✓ Copiada" : "Copiar MAC"}
                    </button>

                    {!event.acknowledged && (
                      <button
                        type="button"
                        onClick={() => void handleAcknowledgeOne(event.id)}
                        disabled={isAckBusy}
                        className="rounded border border-nd-accent-primary/40 bg-nd-accent-primary/10 px-2 py-1 text-[11px] font-medium text-nd-accent-primary transition-colors hover:bg-nd-accent-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isAckBusy ? "Marcando…" : "Marcar leída"}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default AlertsView;
