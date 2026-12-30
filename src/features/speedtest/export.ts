import type { SpeedtestResult } from "../../types/netdock";

export type SpeedtestExportFormat = "csv" | "json";

/** Columnas exportadas: todos los campos persistidos/medidos de `SpeedtestResult`. */
const CSV_COLUMNS = [
  "id",
  "createdAt",
  "downloadMbps",
  "uploadMbps",
  "pingMs",
  "jitterMs",
  "packetLossPct",
  "serverName",
  "serverLocation",
  "isp",
  "provider",
] as const;

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Genera un CSV RFC 4180 con todos los campos medidos. */
export function buildSpeedtestCsv(results: readonly SpeedtestResult[]): string {
  const lines: string[] = [CSV_COLUMNS.join(",")];

  for (const result of results) {
    lines.push(
      [
        result.id,
        result.createdAt,
        result.downloadMbps,
        result.uploadMbps,
        result.pingMs,
        result.jitterMs,
        result.packetLossPct,
        result.serverName,
        result.serverLocation,
        result.isp,
        result.provider,
      ]
        .map(csvCell)
        .join(","),
    );
  }

  return `${lines.join("\r\n")}\r\n`;
}

/** Genera un JSON válido con todos los campos medidos. */
export function buildSpeedtestJson(results: readonly SpeedtestResult[]): string {
  const payload = results.map((result) => ({
    id: result.id,
    createdAt: result.createdAt,
    downloadMbps: result.downloadMbps,
    uploadMbps: result.uploadMbps,
    pingMs: result.pingMs,
    jitterMs: result.jitterMs,
    packetLossPct: result.packetLossPct,
    serverName: result.serverName,
    serverLocation: result.serverLocation,
    isp: result.isp,
    provider: result.provider,
  }));
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function buildSpeedtestExport(
  format: SpeedtestExportFormat,
  results: readonly SpeedtestResult[],
): string {
  return format === "csv" ? buildSpeedtestCsv(results) : buildSpeedtestJson(results);
}

/** Construye un nombre de archivo único con marca de tiempo local. */
export function buildSpeedtestExportFilename(
  format: SpeedtestExportFormat,
  now: Date = new Date(),
): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "-",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
  return `netdock-speedtest-${stamp}.${format}`;
}

/** Descarga el historial visible como archivo CSV o JSON y devuelve el nombre usado. */
export function downloadSpeedtestExport(
  format: SpeedtestExportFormat,
  results: readonly SpeedtestResult[],
  now: Date = new Date(),
): string {
  const content = buildSpeedtestExport(format, results);
  const mimeType =
    format === "csv"
      ? "text/csv;charset=utf-8"
      : "application/json;charset=utf-8";
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const filename = buildSpeedtestExportFilename(format, now);

  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
