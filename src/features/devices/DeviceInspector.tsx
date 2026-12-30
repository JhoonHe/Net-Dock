import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteDevice,
  getDeviceEvents,
  getDevices,
  netdockEvents,
  setDeviceTrusted,
  updateDevice,
} from "../../lib/tauri";
import type { Device, DeviceEvent, DeviceEventType, DeviceType } from "../../types/netdock";
import {
  DEVICE_TYPE_LABELS,
  DEVICE_TYPE_VALUES,
  DeviceTypeIcon,
} from "./DeviceIcon";

/* -------------------------------------------------------------------------- */
/* Puente local entre Dispositivos, Sidebar, Inspector y StatusBar             */
/* -------------------------------------------------------------------------- */

export const DEVICE_INVENTORY_CHANGED_EVENT = "netdock:devices-changed";
export const DEVICE_FILTER_CHANGED_EVENT = "netdock:device-filter-changed";
export const DEVICE_FILTER_STORAGE_KEY = "netdock:device-filter";
export const MAC_COPIED_FEEDBACK_MS = 1800;

export type DeviceQuickFilter = "all" | "online" | "offline" | "trusted" | "unknown";

export interface DeviceQuickFilterOption {
  id: DeviceQuickFilter;
  label: string;
}

export const DEVICE_QUICK_FILTERS: readonly DeviceQuickFilterOption[] = [
  { id: "all", label: "Todos" },
  { id: "online", label: "Online" },
  { id: "offline", label: "Offline" },
  { id: "trusted", label: "Lista blanca" },
  { id: "unknown", label: "Desconocidos" },
];

export interface DeviceInventoryChangedDetail {
  macAddress?: string;
  deleted?: boolean;
}

export interface DeviceFilterChangedDetail {
  filter: DeviceQuickFilter;
}

export function readStoredDeviceFilter(): DeviceQuickFilter {
  if (typeof window === "undefined") return "all";
  try {
    const raw = window.localStorage.getItem(DEVICE_FILTER_STORAGE_KEY);
    if (raw && DEVICE_QUICK_FILTERS.some((option) => option.id === raw)) {
      return raw as DeviceQuickFilter;
    }
  } catch {
    // Sin almacenamiento disponible: filtro por defecto.
  }
  return "all";
}

export function broadcastDeviceFilter(filter: DeviceQuickFilter): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEVICE_FILTER_STORAGE_KEY, filter);
  } catch {
    // Sin almacenamiento disponible: la sincronización sigue por evento.
  }
  window.dispatchEvent(
    new CustomEvent<DeviceFilterChangedDetail>(DEVICE_FILTER_CHANGED_EVENT, {
      detail: { filter },
    }),
  );
}

export function notifyDeviceInventoryChanged(
  detail: DeviceInventoryChangedDetail = {},
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<DeviceInventoryChangedDetail>(DEVICE_INVENTORY_CHANGED_EVENT, {
      detail,
    }),
  );
}

export function matchesQuickFilter(device: Device, filter: DeviceQuickFilter): boolean {
  switch (filter) {
    case "online":
      return device.status === "online";
    case "offline":
      return device.status === "offline";
    case "trusted":
      return device.isTrusted;
    case "unknown":
      return !device.isTrusted;
    case "all":
    default:
      return true;
  }
}

/* -------------------------------------------------------------------------- */
/* Portapapeles                                                                */
/* -------------------------------------------------------------------------- */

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

export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  fallbackCopy(text);
}

/* -------------------------------------------------------------------------- */
/* Utilidades de presentación                                                  */
/* -------------------------------------------------------------------------- */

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
  went_offline: "border-nd-border bg-nd-bg-elevated text-nd-text-muted",
};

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
  });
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

function isDeviceType(value: string): value is DeviceType {
  return (DEVICE_TYPE_VALUES as readonly string[]).includes(value);
}

/* -------------------------------------------------------------------------- */
/* Componente                                                                  */
/* -------------------------------------------------------------------------- */

export interface DeviceInspectorProps {
  macAddress: string;
  onClose?: () => void;
  onDeviceUpdated?: (device: Device) => void;
  onDeviceDeleted?: (macAddress: string) => void;
}

/**
 * Inspector editable de un dispositivo: alias, tipo, notas, lista blanca,
 * copia rápida de MAC, eventos recientes, eliminación y acción rápida
 * «Añadir a lista blanca y nombrar».
 */
export function DeviceInspector({
  macAddress,
  onClose,
  onDeviceUpdated,
  onDeviceDeleted,
}: DeviceInspectorProps) {
  const [device, setDevice] = useState<Device | null>(null);
  const [events, setEvents] = useState<DeviceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [customName, setCustomName] = useState("");
  const [deviceType, setDeviceType] = useState<DeviceType>("unknown");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [trustBusy, setTrustBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const [quickOpen, setQuickOpen] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickType, setQuickType] = useState<DeviceType>("unknown");
  const [quickBusy, setQuickBusy] = useState(false);

  const mountedRef = useRef(true);
  const loadedMacRef = useRef<string | null>(null);

  const syncForm = useCallback((next: Device) => {
    setCustomName(next.customName ?? "");
    setDeviceType(isDeviceType(next.deviceType) ? next.deviceType : "unknown");
    setNotes(next.notes ?? "");
  }, []);

  const loadDevice = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        const [allDevices, allEvents] = await Promise.all([
          getDevices({}),
          getDeviceEvents({ limit: 200 }),
        ]);
        if (!mountedRef.current) return;
        const targetMac = macAddress.toUpperCase();
        const found = allDevices.find(
          (item) => item.macAddress.toUpperCase() === targetMac,
        );
        if (!found) {
          setDevice(null);
          setEvents([]);
          setError(`No se encontró el dispositivo con MAC ${macAddress}.`);
          return;
        }
        setDevice(found);
        if (loadedMacRef.current !== targetMac) {
          syncForm(found);
          loadedMacRef.current = targetMac;
        }
        setEvents(
          allEvents.filter((event) => event.macAddress.toUpperCase() === targetMac),
        );
        setError(null);
      } catch (loadError) {
        if (mountedRef.current) setError(formatError(loadError));
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [macAddress, syncForm],
  );

  useEffect(() => {
    mountedRef.current = true;
    setNotice(null);
    setError(null);
    setConfirmDelete(false);
    setQuickOpen(false);
    setCopied(false);
    void loadDevice(true);

    const unlisteners = [
      netdockEvents.scanComplete(() => {
        void loadDevice(false);
      }),
      netdockEvents.deviceUnknownDetected(() => {
        void loadDevice(false);
      }),
    ];

    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [loadDevice]);

  const displayName = useMemo(() => {
    if (!device) return "Dispositivo";
    return (
      device.customName ?? device.hostname ?? device.vendor ?? "Dispositivo desconocido"
    );
  }, [device]);

  const applyUpdated = useCallback(
    (updated: Device, syncFields: boolean) => {
      setDevice(updated);
      if (syncFields) syncForm(updated);
      notifyDeviceInventoryChanged({ macAddress: updated.macAddress });
      onDeviceUpdated?.(updated);
    },
    [onDeviceUpdated, syncForm],
  );

  const handleSave = async () => {
    if (!device || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateDevice({
        mac: device.macAddress,
        customName: customName.trim(),
        deviceType,
        notes: notes.trim(),
      });
      if (!mountedRef.current) return;
      applyUpdated(updated, true);
      setNotice("Cambios guardados en SQLite.");
    } catch (saveError) {
      if (mountedRef.current) setError(formatError(saveError));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleToggleTrust = async () => {
    if (!device || trustBusy) return;
    const nextTrusted = !device.isTrusted;
    setTrustBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await setDeviceTrusted({
        mac: device.macAddress,
        isTrusted: nextTrusted,
      });
      if (!mountedRef.current) return;
      applyUpdated(updated, false);
      setNotice(
        nextTrusted
          ? "Dispositivo añadido a la lista blanca."
          : "Dispositivo retirado de la lista blanca.",
      );
    } catch (trustError) {
      if (mountedRef.current) setError(formatError(trustError));
    } finally {
      if (mountedRef.current) setTrustBusy(false);
    }
  };

  const openQuickTrust = () => {
    if (!device) return;
    setQuickName(
      device.customName ?? device.hostname ?? device.vendor ?? "",
    );
    setQuickType(isDeviceType(device.deviceType) ? device.deviceType : "unknown");
    setQuickOpen(true);
    setNotice(null);
    setError(null);
  };

  const handleQuickTrust = async () => {
    if (!device || quickBusy) return;
    setQuickBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fallbackName = device.customName ?? device.hostname ?? device.vendor ?? "";
      const updatedName = await updateDevice({
        mac: device.macAddress,
        customName: quickName.trim() || fallbackName || device.macAddress,
        deviceType: quickType,
        notes: notes.trim(),
      });
      if (!mountedRef.current) return;
      setDevice(updatedName);
      syncForm(updatedName);
      const updatedTrust = await setDeviceTrusted({
        mac: device.macAddress,
        isTrusted: true,
      });
      if (!mountedRef.current) return;
      applyUpdated(updatedTrust, true);
      setQuickOpen(false);
      setNotice(
        `«${updatedTrust.customName ?? updatedName.customName ?? updatedTrust.macAddress}» añadido a la lista blanca.`,
      );
    } catch (quickError) {
      if (mountedRef.current) setError(formatError(quickError));
    } finally {
      if (mountedRef.current) setQuickBusy(false);
    }
  };

  const handleCopyMac = async () => {
    if (!device) return;
    setError(null);
    try {
      await copyToClipboard(device.macAddress);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, MAC_COPIED_FEEDBACK_MS);
    } catch (copyError) {
      if (mountedRef.current) setError(formatError(copyError));
    }
  };

  const handleDelete = async () => {
    if (!device || deleting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      const deletedMac = device.macAddress;
      await deleteDevice({ mac: deletedMac });
      if (!mountedRef.current) return;
      notifyDeviceInventoryChanged({ macAddress: deletedMac, deleted: true });
      onDeviceDeleted?.(deletedMac);
      onClose?.();
    } catch (deleteError) {
      if (mountedRef.current) {
        setError(formatError(deleteError));
        setDeleting(false);
      }
    }
  };

  if (loading) {
    return (
      <div className="space-y-3" aria-live="polite">
        <p className="text-xs text-nd-text-muted">Cargando dispositivo…</p>
      </div>
    );
  }

  if (!device) {
    return (
      <div className="space-y-3">
        <div
          role="alert"
          className="rounded border border-nd-status-danger/40 bg-nd-status-danger/10 px-3 py-2 text-xs text-nd-status-danger"
        >
          {error ?? "Dispositivo no disponible."}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-nd-border bg-nd-bg-elevated px-2.5 py-1 text-xs text-nd-text-secondary hover:text-nd-text-primary"
          >
            Cerrar
          </button>
        )}
      </div>
    );
  }

  const recentEvents = events.slice(0, 8);
  const statusOnline = device.status === "online";

  return (
    <div className="space-y-4">
      {/* Identidad */}
      <section className="space-y-2">
        <div className="flex items-start gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-nd-border bg-nd-bg-elevated">
            <DeviceTypeIcon
              type={device.deviceType}
              status={device.status}
              isTrusted={device.isTrusted}
              size={22}
            />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-nd-text-primary" title={displayName}>
              {displayName}
            </p>
            <p className="truncate font-mono text-[11px] text-nd-text-muted" title={device.macAddress}>
              {device.macAddress}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                  statusOnline
                    ? "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online"
                    : "border-nd-border bg-nd-bg-elevated text-nd-status-offline"
                }`}
              >
                {statusOnline ? "Online" : "Offline"}
              </span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                  device.isTrusted
                    ? "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online"
                    : "border-nd-status-warning/40 bg-nd-status-warning/10 text-nd-status-warning"
                }`}
              >
                {device.isTrusted ? "Lista blanca" : "Desconocido"}
              </span>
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
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyMac()}
            title="Copiar dirección MAC al portapapeles"
            className="inline-flex items-center gap-1.5 rounded border border-nd-border bg-nd-bg-elevated px-2 py-1 text-[11px] font-medium text-nd-text-secondary transition-colors hover:border-nd-accent-secondary/50 hover:text-nd-accent-secondary"
          >
            {copied ? (
              <>
                <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                Copiada
              </>
            ) : (
              <>
                <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="8" y="8" width="12" height="12" rx="2" />
                  <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
                </svg>
                Copiar MAC
              </>
            )}
          </button>

          {!device.isTrusted && (
            <button
              type="button"
              onClick={openQuickTrust}
              className="rounded border border-nd-status-online/40 bg-nd-status-online/10 px-2 py-1 text-[11px] font-medium text-nd-status-online transition-colors hover:bg-nd-status-online/20"
            >
              Añadir a lista blanca y nombrar
            </button>
          )}
        </div>
      </section>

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

      {/* Acción rápida: añadir a lista blanca y nombrar */}
      {quickOpen && !device.isTrusted && (
        <section className="space-y-2 rounded-md border border-nd-status-online/40 bg-nd-bg-elevated p-2.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-nd-status-online">
            Añadir a lista blanca y nombrar
          </h3>
          <label className="block space-y-1 text-[11px] text-nd-text-muted">
            Nombre
            <input
              type="text"
              value={quickName}
              onChange={(event) => setQuickName(event.target.value)}
              placeholder="p. ej. Portátil de Ana"
              autoFocus
              className="w-full rounded border border-nd-border bg-nd-bg-surface px-2 py-1 text-xs text-nd-text-primary placeholder:text-nd-text-muted focus:border-nd-accent-secondary focus:outline-none"
            />
          </label>
          <label className="block space-y-1 text-[11px] text-nd-text-muted">
            Tipo
            <select
              value={quickType}
              onChange={(event) => setQuickType(event.target.value as DeviceType)}
              className="w-full rounded border border-nd-border bg-nd-bg-surface px-2 py-1 text-xs text-nd-text-primary focus:border-nd-accent-secondary focus:outline-none"
            >
              {DEVICE_TYPE_VALUES.map((type) => (
                <option key={type} value={type}>
                  {DEVICE_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setQuickOpen(false)}
              disabled={quickBusy}
              className="rounded border border-nd-border bg-nd-bg-surface px-2 py-1 text-[11px] text-nd-text-secondary hover:text-nd-text-primary disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleQuickTrust()}
              disabled={quickBusy}
              className="rounded border border-nd-status-online/50 bg-nd-status-online/15 px-2 py-1 text-[11px] font-medium text-nd-status-online hover:bg-nd-status-online/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {quickBusy ? "Guardando…" : "Confirmar y confiar"}
            </button>
          </div>
        </section>
      )}

      {/* Formulario editable */}
      <section className="space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
          Metadatos
        </h3>

        <label className="block space-y-1 text-[11px] text-nd-text-muted">
          Nombre personalizado
          <input
            type="text"
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            placeholder={device.hostname ?? "Sin alias"}
            className="w-full rounded border border-nd-border bg-nd-bg-elevated px-2 py-1.5 text-xs text-nd-text-primary placeholder:text-nd-text-muted focus:border-nd-accent-secondary focus:outline-none"
          />
        </label>

        <label className="block space-y-1 text-[11px] text-nd-text-muted">
          Tipo de dispositivo
          <div className="flex items-center gap-2">
            <DeviceTypeIcon
              type={deviceType}
              status={device.status}
              isTrusted={device.isTrusted}
              size={16}
            />
            <select
              value={deviceType}
              onChange={(event) => setDeviceType(event.target.value as DeviceType)}
              className="min-w-0 flex-1 rounded border border-nd-border bg-nd-bg-elevated px-2 py-1.5 text-xs text-nd-text-primary focus:border-nd-accent-secondary focus:outline-none"
            >
              {DEVICE_TYPE_VALUES.map((type) => (
                <option key={type} value={type}>
                  {DEVICE_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
        </label>

        <label className="block space-y-1 text-[11px] text-nd-text-muted">
          Notas
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            placeholder="Notas locales sobre este equipo…"
            className="w-full resize-y rounded border border-nd-border bg-nd-bg-elevated px-2 py-1.5 text-xs text-nd-text-primary placeholder:text-nd-text-muted focus:border-nd-accent-secondary focus:outline-none"
          />
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded border border-nd-accent-primary/50 bg-nd-accent-primary/15 px-2.5 py-1 text-[11px] font-medium text-nd-accent-primary transition-colors hover:bg-nd-accent-primary/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Guardando…" : "Guardar cambios"}
          </button>
          <button
            type="button"
            onClick={() => void handleToggleTrust()}
            disabled={trustBusy}
            className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              device.isTrusted
                ? "border-nd-status-warning/40 bg-nd-status-warning/10 text-nd-status-warning hover:bg-nd-status-warning/20"
                : "border-nd-status-online/40 bg-nd-status-online/10 text-nd-status-online hover:bg-nd-status-online/20"
            }`}
          >
            {trustBusy
              ? "Actualizando…"
              : device.isTrusted
                ? "Quitar de lista blanca"
                : "Añadir a lista blanca"}
          </button>
        </div>
      </section>

      {/* Información */}
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
          Información
        </h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <dt className="text-nd-text-muted">IP</dt>
          <dd className="truncate font-mono text-nd-text-secondary">{device.lastIp}</dd>
          <dt className="text-nd-text-muted">Fabricante</dt>
          <dd className="truncate text-nd-text-secondary" title={device.vendor ?? undefined}>
            {device.vendor ?? "Desconocido"}
          </dd>
          <dt className="text-nd-text-muted">Hostname</dt>
          <dd className="truncate text-nd-text-secondary" title={device.hostname ?? undefined}>
            {device.hostname ?? "—"}
          </dd>
          <dt className="text-nd-text-muted">Primera vez</dt>
          <dd className="text-nd-text-secondary">{formatTimestamp(device.firstSeen)}</dd>
          <dt className="text-nd-text-muted">Última vez</dt>
          <dd className="text-nd-text-secondary">{formatTimestamp(device.lastSeen)}</dd>
        </dl>
      </section>

      {/* Eventos recientes */}
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
          Eventos recientes
        </h3>
        {recentEvents.length === 0 ? (
          <p className="text-[11px] text-nd-text-muted">
            Sin eventos registrados para este equipo.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {recentEvents.map((event) => {
              const detailsText = describeDetails(event.details);
              return (
                <li
                  key={event.id}
                  className="rounded border border-nd-border bg-nd-bg-elevated px-2 py-1.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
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
                    <time
                      dateTime={event.createdAt}
                      className="ml-auto text-[10px] text-nd-text-muted"
                    >
                      {formatTimestamp(event.createdAt)}
                    </time>
                  </div>
                  {detailsText && (
                    <p className="mt-1 break-words text-[11px] text-nd-text-muted">
                      {detailsText}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Eliminar */}
      <section className="space-y-1.5 border-t border-nd-border pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deleting}
            className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              confirmDelete
                ? "border-nd-status-danger bg-nd-status-danger text-nd-bg-app hover:opacity-90"
                : "border-nd-status-danger/40 bg-nd-status-danger/10 text-nd-status-danger hover:bg-nd-status-danger/20"
            }`}
          >
            {deleting
              ? "Eliminando…"
              : confirmDelete
                ? "Confirmar eliminación"
                : "Eliminar registro"}
          </button>
          {confirmDelete && !deleting && (
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded border border-nd-border bg-nd-bg-elevated px-2.5 py-1 text-[11px] text-nd-text-secondary hover:text-nd-text-primary"
            >
              Cancelar
            </button>
          )}
        </div>
        <p className="text-[10px] leading-relaxed text-nd-text-muted">
          Solo elimina el registro local y su historial de eventos en SQLite; no modifica
          la configuración del router.
        </p>
      </section>
    </div>
  );
}

export default DeviceInspector;
