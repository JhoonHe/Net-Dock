export function SpeedtestView() {
  return (
    <section aria-labelledby="speedtest-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
          Diagnóstico de velocidad
        </p>
        <h1 id="speedtest-view-title" className="text-xl font-semibold text-nd-text-primary">
          Speedtest
        </h1>
        <p className="text-sm text-nd-text-secondary">
          Vista modular para medir y consultar la velocidad de la conexión.
        </p>
      </header>

      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-nd-text-primary">Vista preparada para el speedtest</p>
          <p className="text-xs leading-relaxed text-nd-text-muted">
            Medidores, historial y exportación se habilitarán en la Fase 4.
          </p>
        </div>
      </div>
    </section>
  );
}

export default SpeedtestView;
