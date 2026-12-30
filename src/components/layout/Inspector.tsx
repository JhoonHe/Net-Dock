import type { ReactNode } from "react";

export interface InspectorProps {
  open: boolean;
  title?: string;
  onClose?: () => void;
  children?: ReactNode;
}

/**
 * Panel inspector lateral derecho reutilizable.
 * Se despliega al seleccionar un dispositivo y se cierra sin perder la vista activa.
 */
export function Inspector({ open, title = "Inspector", onClose, children }: InspectorProps) {
  if (!open) return null;

  return (
    <aside
      aria-label={title}
      className="flex w-72 shrink-0 flex-col border-l border-nd-border bg-nd-bg-surface xl:w-80"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-nd-border pl-3 pr-1.5">
        <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-nd-text-muted">
          {title}
        </h2>
        {onClose && (
          <button
            type="button"
            title="Cerrar inspector"
            aria-label="Cerrar inspector"
            onClick={onClose}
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
        {children ?? (
          <p className="text-xs leading-relaxed text-nd-text-muted">
            Selecciona un dispositivo para inspeccionar su información.
          </p>
        )}
      </div>
    </aside>
  );
}

export default Inspector;
