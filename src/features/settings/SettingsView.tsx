export function SettingsView() {
  return (
    <section aria-labelledby="settings-view-title" className="flex min-h-[320px] flex-col gap-4">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nd-accent-secondary">
          Preferencias
        </p>
        <h1 id="settings-view-title" className="text-xl font-semibold text-nd-text-primary">
          Configuración
        </h1>
        <p className="text-sm text-nd-text-secondary">
          Vista modular para las preferencias persistentes de NetDock.
        </p>
      </header>

      <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
        <div className="max-w-md space-y-1.5">
          <p className="text-sm font-medium text-nd-text-primary">Vista preparada para configuración</p>
          <p className="text-xs leading-relaxed text-nd-text-muted">
            Tema, intervalos, histéresis y retención se habilitarán en fases posteriores.
          </p>
        </div>
      </div>
    </section>
  );
}

export default SettingsView;
