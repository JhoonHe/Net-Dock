export function DevicesView() {
  return (
    <section aria-labelledby="devices-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
          Inventario LAN
        </p>
        <h1 id="devices-view-title" className="text-xl font-semibold text-nd-text-primary">
          Dispositivos LAN
        </h1>
        <p className="text-sm text-nd-text-secondary">
          Vista modular de dispositivos conectados a la subred activa.
        </p>
      </header>

      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-nd-text-primary">Vista preparada para el inventario</p>
          <p className="text-xs leading-relaxed text-nd-text-muted">
            La tabla de dispositivos y el inspector se conectarán en la Fase 3.
          </p>
        </div>
      </div>
    </section>
  );
}

export default DevicesView;
