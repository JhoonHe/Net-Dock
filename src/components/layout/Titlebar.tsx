import type { ReactNode } from "react";
import { BrandLogo } from "../common/BrandLogo";

function TitleIcon({ children, size = 16 }: { children: ReactNode; size?: number }) {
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
    >
      {children}
    </svg>
  );
}

export interface TitlebarProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  /** Acción de escaneo rápido; se conectará al motor LAN en Fase 2. */
  onQuickScan?: () => void;
}

/**
 * Barra superior (36px): marca, selector de interfaz/subred (placeholder Fase 2),
 * escaneo rápido y controles de ventana.
 */
export function Titlebar({ sidebarCollapsed, onToggleSidebar, onQuickScan }: TitlebarProps) {
  return (
    <header
      data-tauri-drag-region
      className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border bg-nd-bg-app pl-1.5"
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          title={`${sidebarCollapsed ? "Expandir" : "Colapsar"} sidebar (Ctrl+B)`}
          aria-label={`${sidebarCollapsed ? "Expandir" : "Colapsar"} barra lateral`}
          aria-pressed={!sidebarCollapsed}
          onClick={onToggleSidebar}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon>
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
          </TitleIcon>
        </button>

        <div data-tauri-drag-region className="flex shrink-0 items-center gap-1.5">
          <BrandLogo size={20} />
          <span className="text-sm font-semibold tracking-tight text-nd-text-primary">NetDock</span>
        </div>

        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-nd-border" />

        <select
          aria-label="Interfaz y subred"
          title="Selector de interfaz/subred (disponible en Fase 2)"
          defaultValue=""
          className="h-7 max-w-[220px] cursor-pointer rounded border border-nd-border bg-nd-bg-surface px-2 text-xs text-nd-text-secondary outline-none transition-colors hover:bg-nd-bg-elevated focus-visible:border-nd-accent-secondary"
        >
          <option value="" disabled>
            Interfaz / subred (Fase 2)
          </option>
        </select>

        <button
          type="button"
          title="Escaneo rápido (disponible en Fase 2)"
          onClick={onQuickScan}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded bg-nd-accent-primary px-2.5 text-xs font-medium text-nd-bg-app transition-colors hover:bg-nd-accent-primary-hover"
        >
          <TitleIcon size={14}>
            <path d="M3 7V5a2 2 0 0 1 2-2h2" />
            <path d="M17 3h2a2 2 0 0 1 2 2v2" />
            <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
            <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
            <path d="M7 12h10" />
          </TitleIcon>
          <span className="hidden sm:inline">Escanear LAN</span>
        </button>
      </div>

      <div className="flex h-full shrink-0 items-center">
        <button
          type="button"
          title="Minimizar"
          aria-label="Minimizar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon size={14}>
            <path d="M5 12h14" />
          </TitleIcon>
        </button>
        <button
          type="button"
          title="Maximizar"
          aria-label="Maximizar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-bg-elevated hover:text-nd-text-primary"
        >
          <TitleIcon size={13}>
            <rect x="4" y="4" width="16" height="16" rx="1.5" />
          </TitleIcon>
        </button>
        <button
          type="button"
          title="Cerrar"
          aria-label="Cerrar ventana"
          className="flex h-full w-11 items-center justify-center text-nd-text-secondary transition-colors hover:bg-nd-status-danger hover:text-nd-bg-app"
        >
          <TitleIcon size={15}>
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </TitleIcon>
        </button>
      </div>
    </header>
  );
}

export default Titlebar;
