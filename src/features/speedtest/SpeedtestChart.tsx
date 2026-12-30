import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { SpeedtestResult } from "../../types/netdock";

const CHART_HEIGHT = 264;
const MARGIN = { top: 18, right: 18, bottom: 34, left: 54 };
const Y_TICKS = 4;

interface ChartPoint {
  result: SpeedtestResult;
  x: number;
  yDownload: number;
  yUpload: number;
  timestamp: number | null;
}

interface SpeedtestChartProps {
  results: readonly SpeedtestResult[];
}

function parseTimestamp(value: string): number | null {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 10;
  const exponent = Math.floor(Math.log10(value));
  const magnitude = 10 ** exponent;
  const fraction = value / magnitude;
  const niceFraction =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return niceFraction * magnitude;
}

function formatTick(value: number): string {
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1).replace(/\.0$/, "");
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function formatAxisDate(value: string, includeTime: boolean): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

function formatFullDate(value: string): string {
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

function formatNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("es-ES", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function buildLinePath(points: readonly ChartPoint[], key: "yDownload" | "yUpload"): string {
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point[key].toFixed(2)}`)
    .join(" ");
}

export function SpeedtestChart({ results }: SpeedtestChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradientId = useRef(`nd-speedtest-download-${Math.random().toString(36).slice(2, 9)}`);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateWidth = () => {
      setWidth(Math.max(280, Math.round(element.clientWidth)));
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setActiveIndex(null);
  }, [results]);

  const chart = useMemo(() => {
    const sorted = [...results].sort((a, b) => {
      const timeA = parseTimestamp(a.createdAt) ?? 0;
      const timeB = parseTimestamp(b.createdAt) ?? 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.id - b.id;
    });

    const innerWidth = Math.max(1, width - MARGIN.left - MARGIN.right);
    const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
    const baseY = MARGIN.top + innerHeight;

    const timestamps = sorted.map((result) => parseTimestamp(result.createdAt));
    const allValid = timestamps.every((time): time is number => time !== null);
    const minTime = allValid ? Math.min(...timestamps) : 0;
    const maxTime = allValid ? Math.max(...timestamps) : 0;
    const useTimeScale = allValid && sorted.length > 1 && maxTime > minTime;

    const peak = sorted.reduce(
      (max, result) => Math.max(max, result.downloadMbps, result.uploadMbps),
      0,
    );
    const yMax = niceMax(peak);

    const points: ChartPoint[] = sorted.map((result, index) => {
      const timestamp = timestamps[index];
      let x: number;
      if (sorted.length === 1) {
        x = MARGIN.left + innerWidth / 2;
      } else if (useTimeScale && timestamp !== null) {
        x = MARGIN.left + ((timestamp - minTime) / (maxTime - minTime)) * innerWidth;
      } else {
        x = MARGIN.left + (index / (sorted.length - 1)) * innerWidth;
      }
      const scaleY = (value: number) =>
        baseY - (Math.max(0, value) / yMax) * innerHeight;
      return {
        result,
        x,
        yDownload: scaleY(result.downloadMbps),
        yUpload: scaleY(result.uploadMbps),
        timestamp,
      };
    });

    const ticks = Array.from({ length: Y_TICKS + 1 }, (_, index) => {
      const value = (yMax * index) / Y_TICKS;
      return {
        value,
        y: baseY - (index / Y_TICKS) * innerHeight,
      };
    });

    const includeTime = useTimeScale && maxTime - minTime <= 2 * 24 * 60 * 60 * 1000;
    const labelCount = Math.min(5, points.length);
    const labelIndexes = new Set<number>();
    if (labelCount === 1) {
      labelIndexes.add(0);
    } else {
      for (let i = 0; i < labelCount; i += 1) {
        labelIndexes.add(Math.round((i * (points.length - 1)) / (labelCount - 1)));
      }
    }

    const xLabels = [...labelIndexes].map((index) => ({
      index,
      x: points[index].x,
      label: formatAxisDate(points[index].result.createdAt, includeTime),
    }));

    return {
      points,
      ticks,
      xLabels,
      baseY,
      innerWidth,
      downloadPath: buildLinePath(points, "yDownload"),
      uploadPath: buildLinePath(points, "yUpload"),
      areaPath:
        points.length > 0
          ? `${buildLinePath(points, "yDownload")} L${points[points.length - 1].x.toFixed(2)},${baseY.toFixed(2)} L${points[0].x.toFixed(2)},${baseY.toFixed(2)} Z`
          : "",
    };
  }, [results, width]);

  const safeActiveIndex =
    activeIndex !== null && activeIndex >= 0 && activeIndex < chart.points.length
      ? activeIndex
      : null;
  const activePoint = safeActiveIndex !== null ? chart.points[safeActiveIndex] : null;

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (chart.points.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const svgX = ((event.clientX - bounds.left) / bounds.width) * width;
    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    chart.points.forEach((point, index) => {
      const distance = Math.abs(point.x - svgX);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    setActiveIndex(nearestIndex);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (chart.points.length === 0) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const current = safeActiveIndex ?? (delta > 0 ? -1 : chart.points.length);
    const next = Math.min(chart.points.length - 1, Math.max(0, current + delta));
    setActiveIndex(next);
  };

  if (results.length === 0) {
    return (
      <div className="flex h-[264px] flex-col items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <p className="text-sm font-medium text-nd-text-primary">Sin mediciones en el rango</p>
        <p className="mt-1 text-xs text-nd-text-muted">
          Ejecuta una prueba de velocidad o cambia el filtro temporal para ver la gráfica.
        </p>
      </div>
    );
  }

  const tooltipLeft = activePoint
    ? Math.min(Math.max(activePoint.x, 118), Math.max(118, width - 118))
    : 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-4 text-[11px] text-nd-text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-4 rounded-full"
            style={{ backgroundColor: "var(--nd-accent-secondary)" }}
          />
          Descarga (Mbps)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-4 rounded-full"
            style={{ backgroundColor: "var(--nd-accent-primary)" }}
          />
          Subida (Mbps)
        </span>
      </div>

      <div
        ref={containerRef}
        className="relative w-full select-none overflow-hidden rounded-lg border border-nd-border bg-nd-bg-surface"
      >
        <svg
          width={width}
          height={CHART_HEIGHT}
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          role="img"
          tabIndex={0}
          aria-label="Gráfica histórica de velocidad de descarga y subida"
          className="block max-w-full touch-none"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setActiveIndex(null)}
          onFocus={() => {
            if (safeActiveIndex === null && chart.points.length > 0) {
              setActiveIndex(chart.points.length - 1);
            }
          }}
          onBlur={() => setActiveIndex(null)}
          onKeyDown={handleKeyDown}
        >
          <defs>
            <linearGradient id={gradientId.current} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--nd-accent-secondary)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--nd-accent-secondary)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {chart.ticks.map((tick) => (
            <g key={`tick-${tick.value}`}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={tick.y}
                y2={tick.y}
                stroke="var(--nd-border)"
                strokeWidth={1}
                strokeDasharray={tick.value === 0 ? undefined : "3 4"}
              />
              <text
                x={MARGIN.left - 8}
                y={tick.y}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={10}
                style={{ fill: "var(--nd-text-muted)" }}
              >
                {formatTick(tick.value)}
              </text>
            </g>
          ))}

          {chart.xLabels.map((label) => (
            <g key={`xlabel-${label.index}`}>
              <line
                x1={label.x}
                x2={label.x}
                y1={CHART_HEIGHT - MARGIN.bottom}
                y2={CHART_HEIGHT - MARGIN.bottom + 4}
                stroke="var(--nd-border)"
                strokeWidth={1}
              />
              <text
                x={label.x}
                y={CHART_HEIGHT - MARGIN.bottom + 18}
                textAnchor="middle"
                fontSize={10}
                style={{ fill: "var(--nd-text-muted)" }}
              >
                {label.label}
              </text>
            </g>
          ))}

          {chart.areaPath && <path d={chart.areaPath} fill={`url(#${gradientId.current})`} />}

          <path
            d={chart.downloadPath}
            fill="none"
            stroke="var(--nd-accent-secondary)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={chart.uploadPath}
            fill="none"
            stroke="var(--nd-accent-primary)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {activePoint && (
            <line
              x1={activePoint.x}
              x2={activePoint.x}
              y1={MARGIN.top}
              y2={chart.baseY}
              stroke="var(--nd-text-muted)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}

          {chart.points.map((point, index) => {
            const isActive = safeActiveIndex === index;
            return (
              <g key={point.result.id}>
                {isActive && (
                  <>
                    <circle
                      cx={point.x}
                      cy={point.yDownload}
                      r={5}
                      fill="var(--nd-accent-secondary)"
                      stroke="var(--nd-bg-surface)"
                      strokeWidth={2}
                    />
                    <circle
                      cx={point.x}
                      cy={point.yUpload}
                      r={5}
                      fill="var(--nd-accent-primary)"
                      stroke="var(--nd-bg-surface)"
                      strokeWidth={2}
                    />
                  </>
                )}
                <circle
                  cx={point.x}
                  cy={point.yDownload}
                  r={isActive ? 0 : 2.5}
                  fill="var(--nd-accent-secondary)"
                />
                <circle
                  cx={point.x}
                  cy={point.yUpload}
                  r={isActive ? 0 : 2.5}
                  fill="var(--nd-accent-primary)"
                />
              </g>
            );
          })}

          {chart.points.length === 1 && safeActiveIndex === null && (
            <>
              <circle
                cx={chart.points[0].x}
                cy={chart.points[0].yDownload}
                r={4}
                fill="var(--nd-accent-secondary)"
              />
              <circle
                cx={chart.points[0].x}
                cy={chart.points[0].yUpload}
                r={4}
                fill="var(--nd-accent-primary)"
              />
            </>
          )}
        </svg>

        {activePoint && (
          <div
            role="status"
            className="pointer-events-none absolute top-3 z-10 w-[236px] -translate-x-1/2 rounded-md border border-nd-border bg-nd-bg-elevated p-2.5 text-[11px] text-nd-text-secondary shadow-lg"
            style={{ left: `${tooltipLeft}px` }}
          >
            <p className="mb-1.5 font-semibold text-nd-text-primary">
              {formatFullDate(activePoint.result.createdAt)}
            </p>
            <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
              <dt className="text-nd-text-muted">Descarga</dt>
              <dd className="text-right font-medium text-nd-accent-secondary">
                {formatNumber(activePoint.result.downloadMbps)} Mbps
              </dd>
              <dt className="text-nd-text-muted">Subida</dt>
              <dd className="text-right font-medium text-nd-accent-primary">
                {formatNumber(activePoint.result.uploadMbps)} Mbps
              </dd>
              <dt className="text-nd-text-muted">Ping</dt>
              <dd className="text-right font-medium text-nd-text-primary">
                {formatNumber(activePoint.result.pingMs, 1)} ms
              </dd>
              <dt className="text-nd-text-muted">Jitter</dt>
              <dd className="text-right font-medium text-nd-text-primary">
                {formatNumber(activePoint.result.jitterMs, 1)} ms
              </dd>
              <dt className="text-nd-text-muted">Pérdida</dt>
              <dd className="text-right font-medium text-nd-text-primary">
                {formatNumber(activePoint.result.packetLossPct, 1)} %
              </dd>
            </dl>
            {(activePoint.result.serverName ||
              activePoint.result.serverLocation ||
              activePoint.result.isp) && (
              <div className="mt-1.5 space-y-0.5 border-t border-nd-border pt-1.5 text-[10px] text-nd-text-muted">
                {activePoint.result.serverName && <p>Servidor: {activePoint.result.serverName}</p>}
                {activePoint.result.serverLocation && (
                  <p>Ubicación: {activePoint.result.serverLocation}</p>
                )}
                {activePoint.result.isp && <p>ISP: {activePoint.result.isp}</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default SpeedtestChart;
