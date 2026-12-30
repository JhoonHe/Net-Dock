export function AlertsView() {
  return (
    <section aria-labelledby="alerts-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
          Seguridad de la LAN
        </p>
        <h1 id="alerts-view-title" className="text-xl font-semibold text-nd-text-primary">
          Alertas y Eventos
        </h1>
        <p className="text-sm text-nd-text-secondary">
          Vista modular para revisar eventos y alertas de dispositivos.
        </p>
      </header>

      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-nd-text-primary">Vista preparada para alertas</p>
          <p className="text-xs leading-relaxed text-nd-text-muted">
            La bandeja de eventos y el badge de desconocidos se conectarán en la Fase 3.
          </p>
        </div>
      </div>
    </section>
  );
}

export default AlertsView;
