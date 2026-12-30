import type { ViewId } from "./ActivityBar";
import { AlertsView } from "../../features/alerts/AlertsView";
import { DevicesView } from "../../features/devices/DevicesView";
import { LatencyView } from "../../features/latency/LatencyView";
import { SettingsView } from "../../features/settings/SettingsView";
import { SpeedtestView } from "../../features/speedtest/SpeedtestView";
import { Inspector } from "./Inspector";

export interface WorkspaceProps {
  activeView: ViewId;
  inspectorOpen?: boolean;
  onCloseInspector?: () => void;
}

function renderView(view: ViewId) {
  switch (view) {
    case "devices":
      return <DevicesView />;
    case "speedtest":
      return <SpeedtestView />;
    case "latency":
      return <LatencyView />;
    case "alerts":
      return <AlertsView />;
    case "settings":
      return <SettingsView />;
  }
}

/**
 * Espacio de trabajo modular: renderiza la vista activa y el Inspector lateral reutilizable.
 */
export function Workspace({
  activeView,
  inspectorOpen = false,
  onCloseInspector,
}: WorkspaceProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-nd-bg-workspace">
      <main aria-label="Área de trabajo" className="min-w-0 flex-1 overflow-auto p-5">
        {renderView(activeView)}
      </main>
      <Inspector open={inspectorOpen} onClose={onCloseInspector} />
    </div>
  );
}

export default Workspace;
