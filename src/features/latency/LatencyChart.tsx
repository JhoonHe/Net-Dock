import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

export interface LatencyChartPoint {
  timestamp: number;
  recordedAt: string;
  gatewayRttMs: number | null;
  gatewayLost: boolean;
  wanRttMs: number | null;
  wanLost: boolean;
}

interface LatencyChartProps {
  points: readonly LatencyChartPoint[];
  windowMinutes: number;
}

const CHART_HEIGHT = 280;
const MARGIN = { top: 20, right: 18, bottom: 34, left: 54 };
const Y_TICKS = 4;
const MIN_Y_MAX = 10;
const X_TICKS = 4;

interface PlottedPoint {
  point: LatencyChartPoint;
  x: number;
  yGateway: number | null;
  yWan: number | null;
}

interface TimeoutMarker {
  x: number;
  gateway: boolean;
  wan: boolean;
}

function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return MIN_Y_MAX;
  const exponent = Math.floor(Math.log10(value));
  const magnitude = 10 ** exponent;
  const fraction = value / magnitude;
  const niceFraction =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return Math.max(MIN_Y_MAX, niceFraction * magnitude);
}

function formatTick(value: number): string {
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1).replace(/\.0$/, "");
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function formatMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toLocaleString("es-ES", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} ms`;
}

function formatAxisTime(timestamp: number, windowMinutes: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const includeSeconds = windowMinutes <= 5;
  return date.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  });
}

function formatFullTime(timestamp: number, recordedAt: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return recordedAt;
  return date.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function buildSeriesPath(points: readonly PlottedPoint[], key: "yGateway" | "yWan"): string {
  let path = "";
  let penDown = false;
  for (const item of points) {
    const y = item[key];
    if (y === null) {
      penDown = false;
      continue;
    }
    path += `${penDown ? "L" : "M"}${item.x.toFixed(2)},${y.toFixed(2)} `;
    penDown = true;
  }
  return path.trim();
}

export function LatencyChart({ points, windowMinutes }: LatencyChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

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
  }, [windowMinutes]);

  const chart = useMemo(() => {
    const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
    const innerWidth = Math.max(1, width - MARGIN.left - MARGIN.right);
    const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
    const baseY = MARGIN.top + innerHeight;

    const windowMs = Math.max(1, windowMinutes) * 60 * 1000;
    const latest = sorted.length > 0 ? sorted[sorted.length - 1].timestamp : 0;
    const end = Math.max(Date.now(), latest);
    const start = end - windowMs;
    const visible = sorted.filter(
      (point) => point.timestamp >= start && point.timestamp <= end,
    );

    const peak = visible.reduce((max, point) => {
      const gateway = point.gatewayLost ? null : point.gatewayRttMs;
      const wan = point.wanLost ? null : point.wanRttMs;
      let next = max;
      if (gateway !== null && Number.isFinite(gateway)) next = Math.max(next, gateway);
      if (wan !== null && Number.isFinite(wan)) next = Math.max(next, wan);
      return next;
    }, 0);
    const yMax = niceMax(peak);

    const scaleY = (value: number) =>
      baseY - (Math.min(Math.max(value, 0), yMax) / yMax) * innerHeight;

    const plotted: PlottedPoint[] = visible.map((point) => {
      const x =
        MARGIN.left +
        Math.min(1, Math.max(0, (point.timestamp - start) / windowMs)) * innerWidth;
      const gatewayValue = point.gatewayLost ? null : point.gatewayRttMs;
      const wanValue = point.wanLost ? null : point.wanRttMs;
      return {
        point,
        x,
        yGateway:
          gatewayValue !== null && Number.isFinite(gatewayValue)
            ? scaleY(gatewayValue)
            : null,
        yWan: wanValue !== null && Number.isFinite(wanValue) ? scaleY(wanValue) : null,
      };
    });

    const ticks = Array.from({ length: Y_TICKS + 1 }, (_, index) => {
      const value = (yMax * index) / Y_TICKS;
      return {
        value,
        y: baseY - (index / Y_TICKS) * innerHeight,
      };
    });

    const xLabels = Array.from({ length: X_TICKS + 1 }, (_, index) => {
      const fraction = index / X_TICKS;
      return {
        index,
        x: MARGIN.left + fraction * innerWidth,
        label: formatAxisTime(start + fraction * windowMs, windowMinutes),
      };
    });

    const timeoutMarkers: TimeoutMarker[] = [];
    for (const item of plotted) {
      const gatewayLost = item.point.gatewayLost;
      const wanLost = item.point.wanLost;
      if (!gatewayLost && !wanLost) continue;
      const previous = timeoutMarkers[timeoutMarkers.length - 1];
      if (previous && Math.abs(previous.x - item.x) < 2) {
        previous.gateway = previous.gateway || gatewayLost;
        previous.wan = previous.wan || wanLost;
      } else {
        timeoutMarkers.push({ x: item.x, gateway: gatewayLost, wan: wanLost });
      }
    }

    return {
      plotted,
      ticks,
      xLabels,
      baseY,
      innerWidth,
      timeoutMarkers,
      gatewayPath: buildSeriesPath(plotted, "yGateway"),
      wanPath: buildSeriesPath(plotted, "yWan"),
    };
  }, [points, width, windowMinutes]);

  const safeActiveIndex =
    activeIndex !== null && activeIndex >= 0 && activeIndex < chart.plotted.length
      ? activeIndex
      : null;
  const activePoint = safeActiveIndex !== null ? chart.plotted[safeActiveIndex] : null;

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (chart.plotted.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const svgX = ((event.clientX - bounds.left) / bounds.width) * width;
    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    chart.plotted.forEach((point, index) => {
      const distance = Math.abs(point.x - svgX);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    setActiveIndex(nearestIndex);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (chart.plotted.length === 0) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const current = safeActiveIndex ?? (delta > 0 ? -1 : chart.plotted.length);
    const next = Math.min(chart.plotted.length - 1, Math.max(0, current + delta));
    setActiveIndex(next);
  };

  if (points.length === 0 || chart.plotted.length === 0) {
    return (
      <div className="flex h-[280px] flex-col items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-workspace p-6 text-center">
        <p className="text-sm font-medium text-nd-text-primary">Sin muestras en la ventana</p>
        <p className="mt-1 text-xs text-nd-text-muted">
          Inicia el monitor o selecciona una ventana temporal más amplia para ver la gráfica.
        </p>
      </div>
    );
  }

  const tooltipLeft = activePoint
    ? Math.min(Math.max(activePoint.x, 124), Math.max(124, width - 124))
    : 0;
  const showPointDots = chart.plotted.length <= 120;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[11px] text-nd-text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-4 rounded-full"
            style={{ backgroundColor: "var(--nd-accent-secondary)" }}
          />
          Gateway
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-4 rounded-full"
            style={{ backgroundColor: "var(--nd-accent-primary)" }}
          />
          1.1.1.1
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="text-nd-status-danger">Pérdida / timeout:</span>
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 bg-nd-status-danger"
            title="Timeout en Gateway"
          />
          <span className="text-nd-text-muted">GW</span>
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full bg-nd-status-danger"
            title="Timeout en 1.1.1.1"
          />
          <span className="text-nd-text-muted">1.1.1.1</span>
        </span>
      </div>

      <div
        ref={containerRef}
        className="relative w-full select-none overflow-hidden rounded-lg border border-nd-border bg-nd-bg-workspace"
      >
        <svg
          width={width}
          height={CHART_HEIGHT}
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          role="img"
          tabIndex={0}
          aria-label="Gráfica en tiempo real de latencia hacia Gateway y 1.1.1.1 con marcadores de pérdida"
          className="block max-w-full touch-none"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setActiveIndex(null)}
          onFocus={() => {
            if (safeActiveIndex === null && chart.plotted.length > 0) {
              setActiveIndex(chart.plotted.length - 1);
            }
          }}
          onBlur={() => setActiveIndex(null)}
          onKeyDown={handleKeyDown}
        >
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

          <text
            x={MARGIN.left - 8}
            y={MARGIN.top - 8}
            textAnchor="end"
            fontSize={9}
            style={{ fill: "var(--nd-text-muted)" }}
          >
            ms
          </text>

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
                textAnchor={
                  label.index === 0 ? "start" : label.index === X_TICKS ? "end" : "middle"
                }
                fontSize={10}
                style={{ fill: "var(--nd-text-muted)" }}
              >
                {label.label}
              </text>
            </g>
          ))}

          {chart.timeoutMarkers.map((marker, index) => (
            <g key={`timeout-${index}-${marker.x.toFixed(1)}`}>
              <line
                x1={marker.x}
                x2={marker.x}
                y1={MARGIN.top}
                y2={chart.baseY}
                stroke="var(--nd-status-danger)"
                strokeWidth={1}
                strokeDasharray="2 3"
                opacity={0.45}
              />
              {marker.gateway && (
                <rect
                  x={marker.x - 5}
                  y={chart.baseY - 2.5}
                  width={5}
                  height={5}
                  fill="var(--nd-status-danger)"
                />
              )}
              {marker.wan && (
                <circle
                  cx={marker.x + 2.5}
                  cy={chart.baseY}
                  r={2.5}
                  fill="var(--nd-status-danger)"
                />
              )}
            </g>
          ))}

          <path
            d={chart.gatewayPath}
            fill="none"
            stroke="var(--nd-accent-secondary)"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={chart.wanPath}
            fill="none"
            stroke="var(--nd-accent-primary)"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {showPointDots &&
            chart.plotted.map((item, index) => (
              <g key={`dot-${index}-${item.point.recordedAt}`}>
                {item.yGateway !== null && safeActiveIndex !== index && (
                  <circle
                    cx={item.x}
                    cy={item.yGateway}
                    r={1.8}
                    fill="var(--nd-accent-secondary)"
                  />
                )}
                {item.yWan !== null && safeActiveIndex !== index && (
                  <circle cx={item.x} cy={item.yWan} r={1.8} fill="var(--nd-accent-primary)" />
                )}
              </g>
            ))}

          {chart.plotted.length === 1 && safeActiveIndex === null && (
            <>
              {chart.plotted[0].yGateway !== null && (
                <circle
                  cx={chart.plotted[0].x}
                  cy={chart.plotted[0].yGateway}
                  r={3.5}
                  fill="var(--nd-accent-secondary)"
                />
              )}
              {chart.plotted[0].yWan !== null && (
                <circle
                  cx={chart.plotted[0].x}
                  cy={chart.plotted[0].yWan}
                  r={3.5}
                  fill="var(--nd-accent-primary)"
                />
              )}
            </>
          )}

          {activePoint && (
            <>
              <line
                x1={activePoint.x}
                x2={activePoint.x}
                y1={MARGIN.top}
                y2={chart.baseY}
                stroke="var(--nd-text-muted)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {activePoint.yGateway !== null ? (
                <circle
                  cx={activePoint.x}
                  cy={activePoint.yGateway}
                  r={4.5}
                  fill="var(--nd-accent-secondary)"
                  stroke="var(--nd-bg-workspace)"
                  strokeWidth={2}
                />
              ) : activePoint.point.gatewayLost ? (
                <rect
                  x={activePoint.x - 4.5}
                  y={chart.baseY - 4}
                  width={7}
                  height={7}
                  fill="var(--nd-status-danger)"
                />
              ) : null}
              {activePoint.yWan !== null ? (
                <circle
                  cx={activePoint.x}
                  cy={activePoint.yWan}
                  r={4.5}
                  fill="var(--nd-accent-primary)"
                  stroke="var(--nd-bg-workspace)"
                  strokeWidth={2}
                />
              ) : activePoint.point.wanLost ? (
                <circle
                  cx={activePoint.x}
                  cy={chart.baseY - 0.5}
                  r={4}
                  fill="var(--nd-status-danger)"
                />
              ) : null}
            </>
          )}
        </svg>

        {activePoint && (
          <div
            role="status"
            className="pointer-events-none absolute top-3 z-10 w-[228px] -translate-x-1/2 rounded-md border border-nd-border bg-nd-bg-elevated p-2.5 text-[11px] text-nd-text-secondary shadow-lg"
            style={{ left: `${tooltipLeft}px` }}
          >
            <p className="mb-1.5 font-semibold text-nd-text-primary">
              {formatFullTime(activePoint.point.timestamp, activePoint.point.recordedAt)}
            </p>
            <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
              <dt className="text-nd-text-muted">Gateway</dt>
              <dd
                className={`text-right font-medium ${
                  activePoint.point.gatewayLost
                    ? "text-nd-status-danger"
                    : "text-nd-accent-secondary"
                }`}
              >
                {activePoint.point.gatewayLost
                  ? "Timeout"
                  : formatMs(activePoint.point.gatewayRttMs)}
              </dd>
              <dt className="text-nd-text-muted">1.1.1.1</dt>
              <dd
                className={`text-right font-medium ${
                  activePoint.point.wanLost
                    ? "text-nd-status-danger"
                    : "text-nd-accent-primary"
                }`}
              >
                {activePoint.point.wanLost ? "Timeout" : formatMs(activePoint.point.wanRttMs)}
              </dd>
            </dl>
            {(activePoint.point.gatewayLost || activePoint.point.wanLost) && (
              <p className="mt-1.5 border-t border-nd-border pt-1.5 text-[10px] text-nd-status-danger">
                Pérdida de paquete detectada en{" "}
                {[
                  activePoint.point.gatewayLost ? "Gateway" : null,
                  activePoint.point.wanLost ? "1.1.1.1" : null,
                ]
                  .filter(Boolean)
                  .join(" y ")}
                .
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default LatencyChart;
