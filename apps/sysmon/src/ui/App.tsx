import type { Live } from "../live";
import { Compact } from "./Compact";
import { Diagnostics, type Actions } from "./Diagnostics";
import type { AddOnFocus } from "../core/addOns";
import type { MomentAsk } from "../core/momentAsk";
import type { PartAsk } from "../part/model";

export type Mode = "diagnostics" | "compact";

/** One app, two shapes: the full page, or the small status for the sidebar panel and narrow panes. */
export function modeFor(view: string, slot: string | undefined): Mode {
  return view === "status" || slot === "sidebar-panel" ? "compact" : "diagnostics";
}

/** `openLibrary`: opens System Monitor's own page in the Library, offered while it may not see Mini's resource use. */
export function App({ mode, live, actions, appVersion, openDiagnostics, pond = false, addOns = null, cachesAsk = null, momentAsk = null, partAsk = null, openLibrary }: { mode: Mode; live: Live; actions: Actions; appVersion: string; openDiagnostics: () => void; pond?: boolean; addOns?: AddOnFocus | null; cachesAsk?: object | null; momentAsk?: MomentAsk | null; partAsk?: PartAsk | null; openLibrary?: () => void }) {
  return mode === "compact" ? <Compact live={live} openDiagnostics={openDiagnostics} openLibrary={openLibrary} /> : <Diagnostics live={live} actions={actions} appVersion={appVersion} pond={pond} addOns={addOns} cachesAsk={cachesAsk} momentAsk={momentAsk} partAsk={partAsk} openLibrary={openLibrary} />;
}
