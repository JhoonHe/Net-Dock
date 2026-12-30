import { useEffect, useState, type ReactNode } from "react";
import {
  OPEN_DEVICE_EVENT,
  SELECTED_DEVICE_STORAGE_KEY,
  type OpenDeviceDetail,
} from "../../lib/tauri";
import { DeviceInspector } from "../../features/devices/DeviceInspector";

export interface InspectorProps {
  open: boolean;
  title?: string;
  onClose?: () => void;
  children?: ReactNode;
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

function clearStoredSelectedMac(): void {
  try {
    window.localStorage.removeItem(SELECTED_DEVICE_STORAGE_KEY);
  } catch {
    // Sin almacenamiento disponible: el estado en memoria es suficiente.
  }
}

/**
 * Panel inspector lateral derecho reutilizable.
 * Se despliega automáticamente al seleccionar un dispositivo (o al recibir
 * `OPEN_DEVICE_EVENT`) y se cierra sin perder la vista activa.
 */
export function Inspector({ open, title = "Inspector", onClose, children }: InspectorProps) {
  const hasCustomChildren = children !== undefined;
  const [selectedMac, setSelectedMac] = useState<string | null>(() =>
    hasCustomChildren ? null : readStoredSelectedMac(),
  );

  useEffect(() => {
    if (hasCustomChildren) return;

    const handleOpenDevice = (event: Event) => {
      const detail = (event as CustomEvent<OpenDeviceDetail>).detail;
      if (detail?.macAddress) {
        setSelectedMac(detail.macAddress);
      }
    };

    window.addEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);
    return () => window.removeEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);
  }, [hasCustomChildren]);

  const showingDevice = !hasCustomChildren && selectedMac !== null;
  const isOpen = open || showingDevice;

  const handleClose = () => {
    if (!hasCustomChildren) {
      setSelectedMac(null);
      clearStoredSelectedMac();
    }
    onClose?.();
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.defaultPrevented) return;
      handleClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  if (!isOpen) return null;

  const resolvedTitle =
    title !== "Inspector" ? title : showingDevice ? "Inspector de dispositivo" : title;

  return (
    <aside
      aria-label={resolvedTitle}
      className="flex w-72 shrink-0 flex-col border-l border-nd-border bg-nd-bg-surface xl:w-80"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border pl-3 pr-1.5">
        <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-nd-text-muted">
          {resolvedTitle}
        </h2>
        {(onClose || showingDevice) && (
          <button
            type="button"
            title="Cerrar inspector"
            aria-label="Cerrar inspector"
            onClick={handleClose}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-nd-text-muted transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
          >
            <svg
              width={15}
              height={15}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3 text-sm text-nd-text-secondary">
        {children ??
          (showingDevice && selectedMac ? (
            <DeviceInspector
              key={selectedMac}
              macAddress={selectedMac}
              onClose={handleClose}
            />
          ) : (
            <p className="text-xs leading-relaxed text-nd-text-muted">
              Selecciona un dispositivo para inspeccionar su información.
            </p>
          ))}
      </div>
    </aside>
  );
}

export default Inspector;
