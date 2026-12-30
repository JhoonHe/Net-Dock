import type { ReactNode } from "react";
import type { DeviceStatus, DeviceType } from "../../types/netdock";

/** Catálogo completo de `device_type` (`SPEC.md` §4.2), en el orden del contrato. */
export const DEVICE_TYPE_VALUES: readonly DeviceType[] = [
  "router",
  "pc",
  "laptop",
  "phone",
  "tablet",
  "tv",
  "console",
  "iot",
  "printer",
  "server",
  "unknown",
];

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  router: "Router",
  pc: "PC",
  laptop: "Portátil",
  phone: "Teléfono",
  tablet: "Tablet",
  tv: "TV",
  console: "Consola",
  iot: "IoT",
  printer: "Impresora",
  server: "Servidor",
  unknown: "Desconocido",
};

function normalizeDeviceType(value: string | null | undefined): DeviceType {
  if (value && (DEVICE_TYPE_VALUES as readonly string[]).includes(value)) {
    return value as DeviceType;
  }
  return "unknown";
}

/** Trazados vectoriales basados en Lucide para cada `device_type`. */
const DEVICE_TYPE_PATHS: Record<DeviceType, ReactNode> = {
  router: (
    <>
      <rect x="2" y="14" width="20" height="8" rx="2" />
      <path d="M6.01 18H6" />
      <path d="M10.01 18H10" />
      <path d="M15 13v-3" />
      <path d="M17.84 10.17a4 4 0 0 0-5.66 0" />
      <path d="M20.66 7.34a8 8 0 0 0-11.32 0" />
    </>
  ),
  pc: (
    <>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8" />
      <path d="M12 17v4" />
    </>
  ),
  laptop: (
    <>
      <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9" />
      <path d="M4 16h16l1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16Z" />
    </>
  ),
  phone: (
    <>
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="M12 18h.01" />
    </>
  ),
  tablet: (
    <>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M12 18h.01" />
    </>
  ),
  tv: (
    <>
      <rect x="2" y="7" width="20" height="13" rx="2" />
      <path d="m17 2-5 5-5-5" />
    </>
  ),
  console: (
    <>
      <path d="M6 11h4" />
      <path d="M8 9v4" />
      <path d="M15 12h.01" />
      <path d="M18 10h.01" />
      <path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5Z" />
    </>
  ),
  iot: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <rect x="9" y="9" width="6" height="6" />
      <path d="M15 2v2" />
      <path d="M15 20v2" />
      <path d="M2 15h2" />
      <path d="M2 9h2" />
      <path d="M20 15h2" />
      <path d="M20 9h2" />
      <path d="M9 2v2" />
      <path d="M9 20v2" />
    </>
  ),
  printer: (
    <>
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6" />
      <rect x="6" y="14" width="12" height="8" rx="1" />
    </>
  ),
  server: (
    <>
      <rect x="2" y="2" width="20" height="8" rx="2" />
      <rect x="2" y="14" width="20" height="8" rx="2" />
      <path d="M6 6h.01" />
      <path d="M6 18h.01" />
    </>
  ),
  unknown: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
};

/**
 * Coloración por estado del dispositivo:
 * offline -> token offline; online desconocido -> warning; online confiable -> online.
 */
export function deviceStateColorClass(
  status: DeviceStatus | null | undefined,
  isTrusted?: boolean,
): string {
  if (status === "offline") return "text-nd-status-offline";
  if (isTrusted === false) return "text-nd-status-warning";
  return "text-nd-status-online";
}

export interface DeviceTypeIconProps {
  type: string | null | undefined;
  status?: DeviceStatus | null;
  isTrusted?: boolean;
  size?: number;
  className?: string;
}

/** Ícono diferenciado para los 11 `device_type` con coloración por estado. */
export function DeviceTypeIcon({
  type,
  status = "online",
  isTrusted,
  size = 16,
  className = "",
}: DeviceTypeIconProps) {
  const normalized = normalizeDeviceType(type);
  const colorClass = deviceStateColorClass(status, isTrusted);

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
      className={`shrink-0 ${colorClass} ${className}`.trim()}
    >
      {DEVICE_TYPE_PATHS[normalized]}
    </svg>
  );
}

export function getDeviceTypeLabel(type: string | null | undefined): string {
  return DEVICE_TYPE_LABELS[normalizeDeviceType(type)];
}

export default DeviceTypeIcon;
