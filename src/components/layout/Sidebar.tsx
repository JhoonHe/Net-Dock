import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 360;
export const SIDEBAR_DEFAULT_WIDTH = 260;

export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(value)));
}

export interface SidebarProps {
  collapsed: boolean;
  width: number;
  activeViewLabel: string;
  onToggleCollapsed: () => void;
  onWidthChange: (width: number) => void;
}

/**
 * Sidebar colapsable (220px–360px) con redimensionamiento por arrastre/teclado.
 * El estado y ancho se persisten desde App en localStorage.
 */
export function Sidebar({
  collapsed,
  width,
  activeViewLabel,
  onToggleCollapsed,
  onWidthChange,
}: SidebarProps) {
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (collapsed) return;
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = width;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: PointerEvent) => {
      onWidthChange(clampSidebarWidth(startWidth + moveEvent.clientX - startX));
    };

    const stopResize = () => {
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(clampSidebarWidth(width - 10));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(clampSidebarWidth(width + 10));
    }
  };

  return (
    <aside
      aria-label="Barra lateral"
      aria-hidden={collapsed}
      className={`relative flex shrink-0 flex-col overflow-hidden bg-nd-bg-sidebar ${
        collapsed ? "border-r-0" : "border-r border-nd-border"
      }`}
      style={{ width: collapsed ? 0 : width }}
    >
      {!collapsed && (
        <>
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border pl-3 pr-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-nd-text-muted">
              Explorador
            </span>
            <button
              type="button"
              title="Colapsar sidebar (Ctrl+B)"
              aria-label="Colapsar barra lateral"
              onClick={onToggleCollapsed}
              className="flex h-7 w-7 items-center justify-center rounded text-nd-text-muted transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
            >
              <svg
                width={16}
                height={16}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
                <path d="m16 15-3-3 3-3" />
              </svg>
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-3">
            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Vista activa
              </h2>
              <p className="rounded-md border border-nd-border bg-nd-bg-surface px-2.5 py-2 text-sm font-medium text-nd-text-primary">
                {activeViewLabel}
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-nd-text-muted">
                Contexto
              </h2>
              <p className="text-xs leading-relaxed text-nd-text-muted">
                La barra lateral alojará filtros y el resumen de subred en fases posteriores.
              </p>
            </section>
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-nd-border px-3 py-2 text-[11px] text-nd-text-muted">
            <span>Colapsar</span>
            <kbd className="rounded border border-nd-border bg-nd-bg-surface px-1.5 py-0.5 font-sans text-[10px] text-nd-text-secondary">
              Ctrl+B
            </kbd>
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar barra lateral"
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={handleResizeKeyDown}
            className="absolute inset-y-0 right-0 w-1 cursor-col-resize touch-none transition-colors hover:bg-nd-accent-primary focus-visible:bg-nd-accent-secondary"
          />
        </>
      )}
    </aside>
  );
}

export default Sidebar;
