import { invoke } from "@tauri-apps/api/core";
import { listen, type Event, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  Device,
  DeviceEvent,
  DeviceFilter,
  DeviceType,
  LatencySample,
  LatencyTarget,
  NetDockEventMap,
  NetworkInterface,
  ScanSummary,
  SpeedtestRange,
  SpeedtestResult,
  UpdateDeviceInput,
} from "../types/netdock";

/**
 * Única capa autorizada para comunicarse con Rust vía IPC.
 * Los componentes deben importar estos wrappers en lugar de llamar
 * directamente a `@tauri-apps/api`.
 */

/* -------------------------------------------------------------------------- */
/* Commands (`invoke`)                                                         */
/* -------------------------------------------------------------------------- */

export function listInterfaces(params: { includeVirtual?: boolean } = {}): Promise<NetworkInterface[]> {
  return invoke<NetworkInterface[]>("list_interfaces", params);
}

export function scanNetwork(params: { interfaceId?: string } = {}): Promise<ScanSummary> {
  return invoke<ScanSummary>("scan_network", params);
}

export function getDevices(params: { filter?: DeviceFilter } = {}): Promise<Device[]> {
  return invoke<Device[]>("get_devices", params);
}

export function updateDevice(input: UpdateDeviceInput): Promise<Device> {
  return invoke<Device>("update_device", {
    mac: input.mac,
    customName: input.customName,
    deviceType: input.deviceType as DeviceType | undefined,
    notes: input.notes,
  });
}

export function setDeviceTrusted(params: { mac: string; isTrusted: boolean }): Promise<Device> {
  return invoke<Device>("set_device_trusted", params);
}

export function deleteDevice(params: { mac: string }): Promise<void> {
  return invoke<void>("delete_device", params);
}

export function getDeviceEvents(
  params: { onlyUnacknowledged?: boolean; limit?: number } = {},
): Promise<DeviceEvent[]> {
  return invoke<DeviceEvent[]>("get_device_events", params);
}

export function acknowledgeAlerts(params: { eventIds?: number[] } = {}): Promise<number> {
  return invoke<number>("acknowledge_alerts", params);
}

export function runSpeedtest(params: { provider?: string } = {}): Promise<SpeedtestResult> {
  return invoke<SpeedtestResult>("run_speedtest", params);
}

export function cancelSpeedtest(): Promise<void> {
  return invoke<void>("cancel_speedtest");
}

export function getSpeedtestHistory(
  params: { range?: SpeedtestRange } = {},
): Promise<SpeedtestResult[]> {
  return invoke<SpeedtestResult[]>("get_speedtest_history", params);
}

export function startLatencyMonitor(
  params: { intervalMs?: number; gatewayIp?: string } = {},
): Promise<void> {
  return invoke<void>("start_latency_monitor", params);
}

export function stopLatencyMonitor(): Promise<void> {
  return invoke<void>("stop_latency_monitor");
}

export function getLatencyHistory(
  params: { target?: LatencyTarget; windowMinutes?: number } = {},
): Promise<LatencySample[]> {
  return invoke<LatencySample[]>("get_latency_history", params);
}

export function getSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_settings");
}

export function updateSettings(params: { patch: Partial<AppSettings> }): Promise<AppSettings> {
  return invoke<AppSettings>("update_settings", params);
}

/* -------------------------------------------------------------------------- */
/* Events (`listen`)                                                           */
/* -------------------------------------------------------------------------- */

export type NetDockEventHandler<K extends keyof NetDockEventMap> = (
  payload: NetDockEventMap[K],
  event: Event<NetDockEventMap[K]>,
) => void;

/**
 * Suscribe un handler tipado a un evento emitido por Rust.
 * Devuelve la función `UnlistenFn` para cancelar la suscripción.
 */
export function onNetDockEvent<K extends keyof NetDockEventMap>(
  eventName: K,
  handler: NetDockEventHandler<K>,
): Promise<UnlistenFn> {
  return listen<NetDockEventMap[K]>(eventName, (event) => {
    handler(event.payload, event);
  });
}

export const netdockEvents = {
  scanProgress: (handler: NetDockEventHandler<"scan:progress">) =>
    onNetDockEvent("scan:progress", handler),
  scanComplete: (handler: NetDockEventHandler<"scan:complete">) =>
    onNetDockEvent("scan:complete", handler),
  deviceUnknownDetected: (handler: NetDockEventHandler<"device:unknown_detected">) =>
    onNetDockEvent("device:unknown_detected", handler),
  speedtestProgress: (handler: NetDockEventHandler<"speedtest:progress">) =>
    onNetDockEvent("speedtest:progress", handler),
  speedtestComplete: (handler: NetDockEventHandler<"speedtest:complete">) =>
    onNetDockEvent("speedtest:complete", handler),
  latencyTick: (handler: NetDockEventHandler<"latency:tick">) =>
    onNetDockEvent("latency:tick", handler),
  latencyAlert: (handler: NetDockEventHandler<"latency:alert">) =>
    onNetDockEvent("latency:alert", handler),
} as const;

/* -------------------------------------------------------------------------- */
/* Puente local entre vistas (badge de alertas y salto a dispositivo)          */
/* -------------------------------------------------------------------------- */

export const ALERTS_CHANGED_EVENT = "netdock:alerts-changed";
export const OPEN_DEVICE_EVENT = "netdock:open-device";
export const SELECTED_DEVICE_STORAGE_KEY = "netdock:selected-device-mac";

export interface AlertsChangedDetail {
  unreadCount?: number;
}

export interface OpenDeviceDetail {
  macAddress: string;
}

/** Notifica a la ActivityBar que el conteo de alertas pendientes cambió. */
export function broadcastAlertsChanged(unreadCount?: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<AlertsChangedDetail>(ALERTS_CHANGED_EVENT, {
      detail: { unreadCount },
    }),
  );
}

/** Solicita abrir el dispositivo en la vista de Dispositivos LAN. */
export function requestOpenDevice(macAddress: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SELECTED_DEVICE_STORAGE_KEY, macAddress);
  } catch {
    // Sin almacenamiento disponible: la navegación sigue funcionando en memoria.
  }
  window.dispatchEvent(
    new CustomEvent<OpenDeviceDetail>(OPEN_DEVICE_EVENT, {
      detail: { macAddress },
    }),
  );
}
