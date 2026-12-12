import type { Live } from "../live";
import { Compact } from "./Compact";
import { Diagnostics, type Actions } from "./Diagnostics";
import type { AddOnFocus } from "../core/addOns";

export type Mode = "diagnostics" | "compact";

/** One app, two shapes: the full page, or the small status for the sidebar panel and narrow panes. */
export function modeFor(view: string, slot: string | undefined): Mode {
  return view === "status" || slot === "sidebar-panel" ? "compact" : "diagnostics";
}

export function App({ mode, live, actions, appVersion, openDiagnostics, pond = false, addOns = null }: { mode: Mode; live: Live; actions: Actions; appVersion: string; openDiagnostics: () => void; pond?: boolean; addOns?: AddOnFocus | null }) {
  return mode === "compact" ? <Compact live={live} openDiagnostics={openDiagnostics} /> : <Diagnostics live={live} actions={actions} appVersion={appVersion} pond={pond} addOns={addOns} />;
}
