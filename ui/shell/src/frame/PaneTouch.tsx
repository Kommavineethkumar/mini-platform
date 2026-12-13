// What it can touch, from the pane (Labs `labs.touch`, round sixty-three; design hub portal.html#touch, "Open app & split
// panes: The same map shows on install, update, Builder, Portal approvals and App settings. In a split pane it shrinks to the
// compact 2-column form."). Every earlier round drew the map where you go to manage an app (Library, Settings, Portal,
// Builder), never beside the app you are using. Here a pane's View options menu has "What Notes can touch", which opens the
// app's installed map over that pane in its compact form (PaneTouchSheet.tsx, loaded on first use). It only shows; a revoke
// is the map's own press, with the put-back the Library page and Settings share. Nothing here grants or widens access.
// Round one hundred and ninety-nine: the sheet's Open the Trust ledger opens the ledger over the same pane, narrowed to the app
// (PaneTrustSheet.tsx, TRUST-SPEC.md 6.11), in place of the map's sheet.
// Round two hundred and two: the leash beads in a pane's header (PaneLeash.tsx) open the same sheet at the line they show.
import { signal } from "@preact/signals";
import { MenuItem, MenuSep } from "@mini/kit";
import { labTouch } from "../state/labs";
import { CORE, type ViewItem } from "../state/layout";
import { apps } from "../state/store";
import { lazyComponent } from "./lazy";

/** The app whose map is open over a pane, or none. */
export const paneTouchFor = signal<{ appId: string } | null>(null);

/** The app whose Trust ledger sheet is open over a pane, or none; `line` is a line to show and focus in it (the leash beads). */
export const paneTrustFor = signal<{ appId: string; line?: string } | null>(null);

/** Swap the map's sheet for the app's Trust ledger sheet (the map's Open the Trust ledger, or the leash beads with their line). */
export function openPaneTrust(appId: string, line?: string): void {
  paneTouchFor.value = null;
  paneTrustFor.value = line ? { appId, line } : { appId };
}

/** The menu item's words: "What Notes can touch". */
export const paneTouchLabel = (name: string): string => `What ${name} can touch`;

/** The item in a pane's View options menu (frame/ViewActions.tsx). Nothing while the lab is off, or for Mini's own pages. */
export function PaneTouchMenuItem({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  if (!labTouch.value || item.appId === CORE) return null;
  const a = apps.value.find((x) => x.id === item.appId);
  if (!a) return null;
  return (
    <>
      <MenuSep />
      <MenuItem icon="shield" onClick={() => { onClose(); paneTrustFor.value = null; paneTouchFor.value = { appId: a.id }; }}>{paneTouchLabel(a.manifest.name)}</MenuItem>
    </>
  );
}

const PaneTouchSheet = lazyComponent(() => import("./PaneTouchSheet").then((m) => m.PaneTouchSheet));
const PaneTrustSheet = lazyComponent(() => import("./PaneTrustSheet").then((m) => m.PaneTrustSheet));

/** Mounted with the other overlays (frame/FrameOverlays.tsx). The lab going off closes both sheets. */
export function PaneTouchMount() {
  if (!labTouch.value) return null;
  const p = paneTouchFor.value;
  const t = paneTrustFor.value;
  return (
    <>
      {p && <PaneTouchSheet key={p.appId} appId={p.appId} onClose={() => { paneTouchFor.value = null; }} openTrust={openPaneTrust} />}
      {t && !p && <PaneTrustSheet key={t.appId} appId={t.appId} focusLine={t.line} onClose={() => { paneTrustFor.value = null; }} />}
    </>
  );
}
