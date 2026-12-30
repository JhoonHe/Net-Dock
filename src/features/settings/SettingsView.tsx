import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { getSettings, updateSettings } from "../../lib/tauri";
import { setTheme } from "../../state/theme";
import type { AppSettings, ThemeMode } from "../../types/netdock";

type SettingsWithVirtualAdapters = AppSettings & {
  includeVirtualAdapters?: boolean;
};

type SettingsPatch = Partial<AppSettings> & {
  includeVirtualAdapters?: boolean;
};

const THEME_OPTIONS: readonly { id: ThemeMode; label: string; description: string }[] = [
  { id: "dark", label: "Oscuro", description: "Paleta oscura por defecto de NetDock." },
  { id: "light", label: "Claro", description: "Fondo claro con contraste alto." },
  { id: "system", label: "Sistema", description: "Sigue la preferencia de Windows." },
];

function formatError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function parsePositiveInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export function SettingsView() {
  const [settings, setSettings] = useState<SettingsWithVirtualAdapters | null>(null);
  const [autoScanInterval, setAutoScanInterval] = useState("5");
  const [offlineGraceScans, setOfflineGraceScans] = useState("2");
  const [includeVirtualAdapters, setIncludeVirtualAdapters] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const savedTimerRef = useRef<number | null>(null);

  const applySettings = useCallback((next: SettingsWithVirtualAdapters) => {
    setSettings(next);
    setAutoScanInterval(String(next.autoScanIntervalMinutes));
    setOfflineGraceScans(String(next.offlineGraceScans));
    setIncludeVirtualAdapters(Boolean(next.includeVirtualAdapters));
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const load = async () => {
      try {
        const loaded = (await getSettings()) as SettingsWithVirtualAdapters;
        if (!mountedRef.current) return;
        applySettings(loaded);
        setError(null);
      } catch (loadError) {
        if (mountedRef.current) setError(formatError(loadError));
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    };

    void load();

    return () => {
      mountedRef.current = false;
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };
  }, [applySettings]);

  const showSaved = () => {
    if (!mountedRef.current) return;
    setSavedMessage("Cambios guardados en netdock.db");
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setSavedMessage(null);
    }, 2500);
  };

  const persistPatch = async (patch: SettingsPatch): Promise<boolean> => {
    if (mountedRef.current) {
      setSaving(true);
      setError(null);
      setSavedMessage(null);
    }
    try {
      const updated = (await updateSettings({ patch })) as SettingsWithVirtualAdapters;
      if (!mountedRef.current) return true;
      applySettings(updated);
      showSaved();
      return true;
    } catch (saveError) {
      if (mountedRef.current) setError(formatError(saveError));
      return false;
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleThemeChange = (mode: ThemeMode) => {
    if (!settings || mode === settings.theme) return;
    setTheme(mode, { syncToSettings: false });
    setSettings((previous) => (previous ? { ...previous, theme: mode } : previous));
    void persistPatch({ theme: mode });
  };

  const handleAutoScanToggle = (enabled: boolean) => {
    setSettings((previous) => (previous ? { ...previous, autoScanEnabled: enabled } : previous));
    void persistPatch({ autoScanEnabled: enabled });
  };

  const commitAutoScanInterval = () => {
    const parsed = parsePositiveInteger(autoScanInterval);
    if (parsed === null) {
      setError("El intervalo de auto-escaneo debe ser un número entero mayor o igual a 1 minuto.");
      if (settings) setAutoScanInterval(String(settings.autoScanIntervalMinutes));
      return;
    }
    if (settings && parsed === settings.autoScanIntervalMinutes) return;
    void persistPatch({ autoScanIntervalMinutes: parsed });
  };

  const commitOfflineGraceScans = () => {
    const parsed = parsePositiveInteger(offlineGraceScans);
    if (parsed === null) {
      setError("El umbral de histéresis debe ser un número entero mayor o igual a 1 escaneo.");
      if (settings) setOfflineGraceScans(String(settings.offlineGraceScans));
      return;
    }
    if (settings && parsed === settings.offlineGraceScans) return;
    void persistPatch({ offlineGraceScans: parsed });
  };

  const handleIncludeVirtualChange = (checked: boolean) => {
    setIncludeVirtualAdapters(checked);
    setSettings((previous) =>
      previous ? { ...previous, includeVirtualAdapters: checked } : previous,
    );
    void persistPatch({ includeVirtualAdapters: checked });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!settings || saving) return;

    const interval = parsePositiveInteger(autoScanInterval);
    if (interval === null) {
      setError("El intervalo de auto-escaneo debe ser un número entero mayor o igual a 1 minuto.");
      return;
    }
    const grace = parsePositiveInteger(offlineGraceScans);
    if (grace === null) {
      setError("El umbral de histéresis debe ser un número entero mayor o igual a 1 escaneo.");
      return;
    }

    await persistPatch({
      theme: settings.theme,
      autoScanEnabled: settings.autoScanEnabled,
      autoScanIntervalMinutes: interval,
      offlineGraceScans: grace,
      includeVirtualAdapters,
    });
  };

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
          Ajustes persistentes en <span className="font-mono text-xs">netdock.db</span>: tema,
          escaneo automático, histéresis offline y adaptadores visibles.
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded border border-nd-status-danger/40 bg-nd-status-danger/10 px-3 py-2 text-xs text-nd-status-danger"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-nd-border bg-nd-bg-surface p-6 text-center">
          <p className="text-sm text-nd-text-muted">Cargando configuración…</p>
        </div>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <section className="rounded-lg border border-nd-border bg-nd-bg-surface p-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-nd-text-primary">Tema</h2>
              <p className="text-xs text-nd-text-muted">
                Se aplica al instante y se sincroniza con <span className="font-mono">localStorage</span>{" "}
                y <span className="font-mono">app_settings</span>.
              </p>
            </div>
            <div
              role="group"
              aria-label="Tema de la interfaz"
              className="mt-3 grid gap-2 sm:grid-cols-3"
            >
              {THEME_OPTIONS.map((option) => {
                const active = settings?.theme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    disabled={saving || !settings}
                    onClick={() => handleThemeChange(option.id)}
                    className={`rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? "border-nd-accent-primary bg-nd-accent-primary/15"
                        : "border-nd-border bg-nd-bg-elevated hover:border-nd-accent-secondary/50"
                    }`}
                  >
                    <span
                      className={`block text-xs font-medium ${
                        active ? "text-nd-accent-primary" : "text-nd-text-primary"
                      }`}
                    >
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-nd-text-muted">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-lg border border-nd-border bg-nd-bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-nd-text-primary">Escaneo automático</h2>
                <p className="text-xs text-nd-text-muted">
                  Escaneo periódico en segundo plano; no se solapa con un escaneo manual en curso.
                </p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-nd-text-secondary">
                <input
                  type="checkbox"
                  checked={settings?.autoScanEnabled ?? false}
                  disabled={saving || !settings}
                  onChange={(event) => handleAutoScanToggle(event.target.checked)}
                  className="h-4 w-4 rounded border-nd-border bg-nd-bg-elevated accent-nd-accent-primary"
                />
                Activar auto-escaneo
              </label>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs">
                <span className="block font-medium text-nd-text-secondary">
                  Intervalo (minutos)
                </span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={autoScanInterval}
                  disabled={saving || !settings}
                  onChange={(event) => setAutoScanInterval(event.target.value)}
                  onBlur={commitAutoScanInterval}
                  className="w-full rounded-md border border-nd-border bg-nd-bg-elevated px-2.5 py-1.5 text-xs text-nd-text-primary focus:border-nd-accent-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                />
                <span className="block text-[11px] text-nd-text-muted">
                  Mínimo 1 minuto. Por defecto 5 minutos.
                </span>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="block font-medium text-nd-text-secondary">
                  Histéresis offline (escaneos)
                </span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={offlineGraceScans}
                  disabled={saving || !settings}
                  onChange={(event) => setOfflineGraceScans(event.target.value)}
                  onBlur={commitOfflineGraceScans}
                  className="w-full rounded-md border border-nd-border bg-nd-bg-elevated px-2.5 py-1.5 text-xs text-nd-text-primary focus:border-nd-accent-secondary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                />
                <span className="block text-[11px] text-nd-text-muted">
                  Escaneos consecutivos ausentes antes de marcar un equipo como offline. Por defecto 2.
                </span>
              </label>
            </div>
          </section>

          <section className="rounded-lg border border-nd-border bg-nd-bg-surface p-4">
            <h2 className="text-sm font-semibold text-nd-text-primary">Adaptadores de red</h2>
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={includeVirtualAdapters}
                disabled={saving || !settings}
                onChange={(event) => handleIncludeVirtualChange(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-nd-border bg-nd-bg-elevated accent-nd-accent-primary"
              />
              <span>
                <span className="block font-medium text-nd-text-secondary">
                  Incluir adaptadores virtuales
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-nd-text-muted">
                  Muestra WSL, Hyper-V, Docker, VMware, VirtualBox, VPN y otros adaptadores virtuales
                  en la detección de interfaces.
                </span>
              </span>
            </label>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-nd-text-muted" aria-live="polite">
              {saving ? "Guardando…" : savedMessage ?? ""}
            </p>
            <button
              type="submit"
              disabled={saving || !settings}
              className="rounded-md bg-nd-accent-primary px-3 py-1.5 text-xs font-medium text-nd-bg-app transition-colors hover:bg-nd-accent-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export default SettingsView;
