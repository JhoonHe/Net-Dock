/**
 * Contratos TypeScript compartidos con los comandos y eventos IPC de Rust.
 * Fuente de verdad: SPEC.md §3.2 y §4.
 */

/* -------------------------------------------------------------------------- */
/* Red / interfaces                                                            */
/* -------------------------------------------------------------------------- */

export interface NetworkInterface {
  /** Identificador estable de la interfaz (nombre o GUID del adaptador). */
  id: string;
  /** Nombre legible del adaptador (p. ej. "Wi-Fi", "Ethernet"). */
  name: string;
  description: string | null;
  /** Dirección MAC del adaptador local en formato AA:BB:CC:DD:EE:FF. */
  macAddress: string | null;
  ipv4: string;
  prefixLength: number;
  /** Subred en notación CIDR (p. ej. 192.168.1.0/24). */
  cidr: string;
  gateway: string | null;
  isVirtual: boolean;
  isUp: boolean;
}

export interface DiscoveredDevice {
  ip: string;
  macAddress: string;
  vendor: string | null;
  isGateway: boolean;
  isLocal: boolean;
  isStatic: boolean;
}

export interface ScanSummary {
  interfaceId: string;
  cidr: string;
  /** Total de hosts sondeados en el ping sweep. */
  total: number;
  /** Hosts que respondieron al ping o aparecieron en la tabla ARP. */
  scanned: number;
  online: number;
  durationMs: number;
  /** Dispositivos enriquecidos con MAC y fabricante OUI. */
  devices?: DiscoveredDevice[];
}

/* -------------------------------------------------------------------------- */
/* Dispositivos                                                                */
/* -------------------------------------------------------------------------- */

export type DeviceStatus = "online" | "offline";

export type DeviceType =
  | "router"
  | "pc"
  | "laptop"
  | "phone"
  | "tablet"
  | "tv"
  | "console"
  | "iot"
  | "printer"
  | "server"
  | "unknown";

export interface Device {
  macAddress: string;
  customName: string | null;
  hostname: string | null;
  lastIp: string;
  vendor: string | null;
  deviceType: DeviceType;
  status: DeviceStatus;
  isGateway: boolean;
  isLocal: boolean;
  isTrusted: boolean;
  missedScans: number;
  notes: string | null;
  firstSeen: string;
  lastSeen: string;
}

export interface DeviceFilter {
  status?: DeviceStatus;
  /** true = Lista blanca, false = Desconocidos. */
  isTrusted?: boolean;
  search?: string;
}

export interface UpdateDeviceInput {
  mac: string;
  customName?: string | null;
  deviceType?: DeviceType;
  notes?: string | null;
}

export type DeviceEventType =
  | "new_device"
  | "ip_changed"
  | "came_online"
  | "went_offline";

export interface DeviceEvent {
  id: number;
  macAddress: string;
  eventType: DeviceEventType;
  details: string | null;
  acknowledged: boolean;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/* Speedtest                                                                   */
/* -------------------------------------------------------------------------- */

export type SpeedtestRange = "7d" | "30d" | "all";
export type SpeedtestStage = "ping" | "download" | "upload";

export interface SpeedtestResult {
  id: number;
  downloadMbps: number;
  uploadMbps: number;
  pingMs: number;
  jitterMs: number;
  packetLossPct: number;
  serverName: string | null;
  serverLocation: string | null;
  isp: string | null;
  provider: string;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/* Latencia                                                                    */
/* -------------------------------------------------------------------------- */

export type LatencyTarget = "gateway" | "wan";

export interface LatencySample {
  id: number;
  target: LatencyTarget;
  targetIp: string;
  rttMs: number | null;
  success: boolean;
  recordedAt: string;
}

export interface LatencyStats {
  currentMs: number | null;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  packetLossPct: number;
}

/* -------------------------------------------------------------------------- */
/* Configuración                                                               */
/* -------------------------------------------------------------------------- */

export type ThemeMode = "dark" | "light" | "system";

export interface AppSettings {
  theme: ThemeMode;
  activeInterfaceId: string | null;
  offlineGraceScans: number;
  autoScanEnabled: boolean;
  autoScanIntervalMinutes: number;
  latencyIntervalMs: number;
  latencyRetentionHours: number;
  latencyGatewayThresholdMs: number;
  latencyWanThresholdMs: number;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
}

/* -------------------------------------------------------------------------- */
/* Payloads de eventos IPC (`emit` -> `listen`)                                */
/* -------------------------------------------------------------------------- */

export interface ScanProgressPayload {
  scanned: number;
  total: number;
  ip: string;
  phase: "ping" | "arp" | "oui" | "merge" | string;
  /** Dispositivo enriquecido presente durante la fase `oui`. */
  device?: DiscoveredDevice;
}

export interface ScanCompletePayload {
  summary: ScanSummary;
  devicesCount: number;
  durationMs: number;
}

export interface DeviceUnknownDetectedPayload {
  device: Device;
  eventId: number;
}

export interface SpeedtestProgressPayload {
  stage: SpeedtestStage;
  progressPct: number;
  currentMbps?: number;
  pingMs?: number;
}

export interface SpeedtestCompletePayload {
  result: SpeedtestResult;
}

export interface LatencyTickPayload {
  gateway: LatencySample;
  wan: LatencySample;
  stats: {
    gateway: LatencyStats;
    wan: LatencyStats;
  };
}

export type LatencyAlertKind = "spike" | "packet_loss" | "timeout";

export interface LatencyAlertPayload {
  target: LatencyTarget;
  kind: LatencyAlertKind;
  valueMs?: number;
  message: string;
}

/** Mapa completo de eventos del backend hacia el frontend. */
export interface NetDockEventMap {
  "scan:progress": ScanProgressPayload;
  "scan:complete": ScanCompletePayload;
  "device:unknown_detected": DeviceUnknownDetectedPayload;
  "speedtest:progress": SpeedtestProgressPayload;
  "speedtest:complete": SpeedtestCompletePayload;
  "latency:tick": LatencyTickPayload;
  "latency:alert": LatencyAlertPayload;
}
