import { useEffect, useState } from "react";
import { ACTIVITY_ITEMS, ActivityBar, type ViewId } from "./components/layout/ActivityBar";
import {
  Sidebar,
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
} from "./components/layout/Sidebar";
import { StatusBar } from "./components/layout/StatusBar";
import { Titlebar } from "./components/layout/Titlebar";
import { Workspace } from "./components/layout/Workspace";
import { getResolvedTheme, subscribeTheme, toggleTheme, type ResolvedTheme } from "./state/theme";

const SIDEBAR_COLLAPSED_KEY = "netdock:sidebar-collapsed";
const SIDEBAR_WIDTH_KEY = "netdock:sidebar-width";

function readStoredCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Almacenamiento no disponible: se usa el estado por defecto.
  }
  return false;
}

function readStoredWidth(): number {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return clampSidebarWidth(parsed);
    }
  } catch {
    // Almacenamiento no disponible: se usa el ancho por defecto.
  }
  return SIDEBAR_DEFAULT_WIDTH;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function App() {
  const [activeView, setActiveView] = useState<ViewId>("devices");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readStoredCollapsed);
  const [sidebarWidth, setSidebarWidth] = useState<number>(readStoredWidth);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => getResolvedTheme());

  const activeViewLabel =
    ACTIVITY_ITEMS.find((item) => item.id === activeView)?.label ?? "Dispositivos LAN";

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed));
    } catch {
      // Sin persistencia disponible: el estado sigue funcionando en memoria.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // Sin persistencia disponible: el estado sigue funcionando en memoria.
    }
  }, [sidebarWidth]);

  useEffect(() => subscribeTheme((_mode, resolved) => setResolvedTheme(resolved)), []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      if (event.key.toLowerCase() !== "b") return;
      if (isEditableElement(event.target)) return;

      event.preventDefault();
      setSidebarCollapsed((previous) => !previous);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-nd-bg-app text-nd-text-primary">
      <Titlebar
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((previous) => !previous)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityBar activeView={activeView} onSelectView={setActiveView} alertCount={0} />
        <Sidebar
          collapsed={sidebarCollapsed}
          width={sidebarWidth}
          activeViewLabel={activeViewLabel}
          onToggleCollapsed={() => setSidebarCollapsed((previous) => !previous)}
          onWidthChange={(width) => setSidebarWidth(clampSidebarWidth(width))}
        />
        <Workspace activeView={activeView} />
      </div>

      <StatusBar
        cidr={null}
        online={0}
        total={0}
        unknownCount={0}
        gatewayRttMs={null}
        wanRttMs={null}
        lastScanAt={null}
        theme={resolvedTheme}
        onToggleTheme={() => setResolvedTheme(toggleTheme())}
      />
    </div>
  );
}

export default App;
