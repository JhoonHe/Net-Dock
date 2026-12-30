import { useEffect, useState, type ReactNode } from "react";
import {
  ALERTS_CHANGED_EVENT,
  OPEN_DEVICE_EVENT,
  getDeviceEvents,
  netdockEvents,
  type AlertsChangedDetail,
} from "../../lib/tauri";

export type ViewId = "devices" | "speedtest" | "latency" | "alerts" | "settings";

export interface ActivityBarItem {
  id: ViewId;
  label: string;
}

export const ACTIVITY_ITEMS: readonly ActivityBarItem[] = [
  { id: "devices", label: "Dispositivos LAN" },
  { id: "speedtest", label: "Speedtest" },
  { id: "latency", label: "Monitor de Latencia" },
  { id: "alerts", label: "Alertas y Eventos" },
  { id: "settings", label: "Configuración" },
];

function NavIcon({ view }: { view: ViewId }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  let content: ReactNode;
  switch (view) {
    case "devices":
      content = (
        <>
          <rect x="16" y="16" width="6" height="6" rx="1" />
          <rect x="2" y="16" width="6" height="6" rx="1" />
          <rect x="9" y="2" width="6" height="6" rx="1" />
          <path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />
          <path d="M12 12V8" />
        </>
      );
      break;
    case "speedtest":
      content = (
        <>
          <path d="m12 14 4-4" />
          <path d="M3.34 19a10 10 0 1 1 17.32 0" />
        </>
      );
      break;
    case "latency":
      content = <path d="M22 12h-4l-3 9L9 3l-3 9H2" />;
      break;
    case "alerts":
      content = (
        <>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </>
      );
      break;
    case "settings":
      content = (
        <>
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </>
      );
      break;
  }

  return <svg {...common}>{content}</svg>;
}

export interface ActivityBarProps {
  activeView: ViewId;
  onSelectView: (view: ViewId) => void;
  /** Número de alertas sin leer; muestra un badge sobre la vista de Alertas. */
  alertCount?: number;
}

/**
 * Barra de actividad fija (48px) con navegación entre las 5 vistas principales.
 * El indicador activo usa el acento azul eléctrico en el borde izquierdo.
 */
export function ActivityBar({ activeView, onSelectView, alertCount = 0 }: ActivityBarProps) {
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let active = true;

    const refreshUnread = async () => {
      try {
        const events = await getDeviceEvents({ onlyUnacknowledged: true });
        if (active) setUnreadCount(events.length);
      } catch {
        // Fuera de Tauri (p. ej. pruebas en navegador) se conserva el prop.
      }
    };

    void refreshUnread();

    const unlisteners = [
      netdockEvents.deviceUnknownDetected(() => {
        if (!active) return;
        setUnreadCount((previous) => previous + 1);
        void refreshUnread();
      }),
    ];

    const handleAlertsChanged = (event: Event) => {
      if (!active) return;
      const detail = (event as CustomEvent<AlertsChangedDetail>).detail;
      if (typeof detail?.unreadCount === "number") {
        setUnreadCount(detail.unreadCount);
      } else {
        void refreshUnread();
      }
    };

    const handleOpenDevice = () => {
      if (active) onSelectView("devices");
    };

    window.addEventListener(ALERTS_CHANGED_EVENT, handleAlertsChanged);
    window.addEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);

    return () => {
      active = false;
      window.removeEventListener(ALERTS_CHANGED_EVENT, handleAlertsChanged);
      window.removeEventListener(OPEN_DEVICE_EVENT, handleOpenDevice);
      for (const pending of unlisteners) {
        pending.then((unlisten) => unlisten()).catch(() => undefined);
      }
    };
  }, [onSelectView]);

  const effectiveAlertCount = Math.max(unreadCount, alertCount);

  return (
    <nav
      aria-label="Barra de actividad"
      className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-nd-border bg-nd-bg-sidebar py-1.5"
    >
      {ACTIVITY_ITEMS.map((item) => {
        const isActive = item.id === activeView;
        const showBadge = item.id === "alerts" && effectiveAlertCount > 0;
        const badgeText = effectiveAlertCount > 99 ? "99+" : String(effectiveAlertCount);

        return (
          <button
            key={item.id}
            type="button"
            title={item.label}
            aria-label={showBadge ? `${item.label} (${effectiveAlertCount} pendientes)` : item.label}
            aria-current={isActive ? "page" : undefined}
            onClick={() => onSelectView(item.id)}
            className={`relative flex h-11 w-11 items-center justify-center rounded-md transition-colors ${
              isActive
                ? "bg-nd-bg-workspace text-nd-accent-primary"
                : "text-nd-text-muted hover:bg-nd-bg-elevated hover:text-nd-text-secondary"
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-nd-accent-primary"
              />
            )}
            <NavIcon view={item.id} />
            {showBadge && (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 min-w-4 rounded-full bg-nd-status-danger px-1 text-center text-[10px] font-semibold leading-4 text-nd-bg-app"
              >
                {badgeText}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export default ActivityBar;
