import { getSettings, updateSettings } from "../lib/tauri";
import type { ThemeMode } from "../types/netdock";

export type { ThemeMode };
export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "netdock:theme";
export const DEFAULT_THEME: ThemeMode = "dark";

const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

const hasDom = typeof window !== "undefined" && typeof document !== "undefined";

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "dark" || value === "light" || value === "system";
}

function getDarkMediaQuery(): MediaQueryList | null {
  if (!hasDom || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(DARK_SCHEME_QUERY);
}

function readRawStoredTheme(): ThemeMode | null {
  if (!hasDom) return null;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Lee la preferencia persistida; si no existe o es inválida, usa `dark`. */
export function getStoredTheme(): ThemeMode {
  return readRawStoredTheme() ?? DEFAULT_THEME;
}

/** Resuelve `system` según la preferencia del sistema operativo. */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode !== "system") return mode;
  const media = getDarkMediaQuery();
  return media?.matches ? "dark" : "light";
}

let currentMode: ThemeMode = DEFAULT_THEME;
let listenersAttached = false;
let mediaQuery: MediaQueryList | null = null;

export type ThemeListener = (mode: ThemeMode, resolved: ResolvedTheme) => void;
const listeners = new Set<ThemeListener>();

function notifyListeners(): void {
  const resolved = resolveTheme(currentMode);
  for (const listener of listeners) {
    listener(currentMode, resolved);
  }
}

/** Aplica `data-theme` y `color-scheme` en `<html>` y devuelve el tema efectivo. */
export function applyTheme(mode: ThemeMode = currentMode): ResolvedTheme {
  const resolved = resolveTheme(mode);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.setAttribute("data-theme", resolved);
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function getTheme(): ThemeMode {
  return currentMode;
}

export function getResolvedTheme(): ResolvedTheme {
  return resolveTheme(currentMode);
}

export interface SetThemeOptions {
  /** Si es `false`, no persiste en localStorage (útil para sincronización). */
  persist?: boolean;
  /** Si es `false`, no replica el cambio en `app_settings` de SQLite. */
  syncToSettings?: boolean;
}

/** Cambia el tema activo, lo persiste en `netdock:theme` y notifica suscriptores. */
export function setTheme(mode: ThemeMode, options: SetThemeOptions = {}): ResolvedTheme {
  currentMode = isThemeMode(mode) ? mode : DEFAULT_THEME;

  if (options.persist !== false && hasDom) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, currentMode);
    } catch {
      // Almacenamiento no disponible: el tema sigue funcionando en memoria.
    }
  }

  if (options.syncToSettings !== false) {
    void updateSettings({ patch: { theme: currentMode } }).catch(() => {
      // Fuera de Tauri o sin backend disponible: localStorage sigue siendo la fuente local.
    });
  }

  const resolved = applyTheme(currentMode);
  notifyListeners();
  return resolved;
}

let settingsSyncPromise: Promise<ThemeMode> | null = null;

/**
 * Sincroniza `netdock:theme` con `app_settings` tras el arranque de Tauri.
 *
 * - Si existe una preferencia válida en localStorage, la conserva y la replica
 *   en SQLite cuando difiere (p. ej. cambios hechos desde la StatusBar).
 * - Si localStorage está vacío, aplica el tema persistido en SQLite.
 */
export function syncThemeWithSettings(): Promise<ThemeMode> {
  if (!hasDom) return Promise.resolve(currentMode);
  if (settingsSyncPromise) return settingsSyncPromise;

  settingsSyncPromise = (async () => {
    try {
      const settings = await getSettings();
      const stored = readRawStoredTheme();
      if (stored !== null) {
        if (isThemeMode(settings.theme) && settings.theme !== stored) {
          await updateSettings({ patch: { theme: stored } });
        }
        if (currentMode !== stored) {
          setTheme(stored, { persist: true, syncToSettings: false });
        }
        return currentMode;
      }
      if (isThemeMode(settings.theme)) {
        setTheme(settings.theme, { persist: true, syncToSettings: false });
      }
      return currentMode;
    } catch {
      // Fuera de Tauri o ante un fallo de IPC se mantiene el tema local.
      return currentMode;
    }
  })();

  return settingsSyncPromise;
}

/** Alterna entre `dark` y `light` según el tema efectivo actual. */
export function toggleTheme(): ResolvedTheme {
  return setTheme(getResolvedTheme() === "dark" ? "light" : "dark");
}

/** Suscribe un listener a los cambios de tema. Devuelve la función para desuscribir. */
export function subscribeTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function handleSystemChange(): void {
  if (currentMode !== "system") return;
  applyTheme(currentMode);
  notifyListeners();
}

function handleStorageChange(event: StorageEvent): void {
  if (event.key !== THEME_STORAGE_KEY) return;
  currentMode = isThemeMode(event.newValue) ? event.newValue : DEFAULT_THEME;
  applyTheme(currentMode);
  notifyListeners();
}

/**
 * Inicializa el gestor con la preferencia guardada y mantiene sincronizados
 * los cambios del sistema (`system`) y de otras ventanas (`storage`).
 */
export function initTheme(): ThemeMode {
  currentMode = getStoredTheme();
  applyTheme(currentMode);

  if (hasDom && !listenersAttached) {
    listenersAttached = true;

    mediaQuery = getDarkMediaQuery();
    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", handleSystemChange);
      } else if (typeof mediaQuery.addListener === "function") {
        mediaQuery.addListener(handleSystemChange);
      }
    }

    window.addEventListener("storage", handleStorageChange);
  }

  // Tras el primer frame (anti-FOUC) se sincroniza con SQLite sin bloquear el arranque.
  void syncThemeWithSettings();

  return currentMode;
}
