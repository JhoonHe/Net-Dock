export function LatencyView() {
  return (
    <section aria-labelledby="latency-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
          Diagnóstico en vivo
        </p>
        <h1 id="latency-view-title" className="text-xl font-semibold text-nd-text-primary">
          Monitor de Latencia
        </h1>
        <p className="text-sm text-nd-text-secondary">
          Vista modular para el monitoreo continuo hacia Gateway y 1.1.1.1.
        </p>
      </header>

      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-nd-text-primary">Vista preparada para la latencia</p>
          <p className="text-xs leading-relaxed text-nd-text-muted">
            Gráfica en tiempo real y estadísticas se habilitarán en la Fase 4.
          </p>
        </div>
      </div>
    </section>
  );
}

export default LatencyView;
