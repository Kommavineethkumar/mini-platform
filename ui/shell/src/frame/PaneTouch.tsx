// What it can touch, from the pane (Labs `labs.touch`, round sixty-three; design hub portal.html#touch, "Open app & split
// panes: The same map shows on install, update, Builder, Portal approvals and App settings. In a split pane it shrinks to the
// compact 2-column form."). Every earlier round drew the map where you go to manage an app (Library, Settings, Portal,
// Builder), never beside the app you are using. Here a pane's View options menu has "What Notes can touch", which opens the
// app's installed map over that pane in its compact form (PaneTouchSheet.tsx, loaded on first use). It only shows; a revoke
// is the map's own press, with the put-back the Library page and Settings share. Nothing here grants or widens access.
// Round one hundred and ninety-nine: the sheet's Open the Trust ledger opens the ledger over the same pane, narrowed to the app
// (PaneTrustSheet.tsx, TRUST-SPEC.md 6.11), in place of the map's sheet.
// Round two hundred and two: the leash beads in a pane's header (PaneLeash.tsx) open the same sheet at the line they show.
// Round two hundred and eight: with a split pane open, the pane's View options menu also has "Trust ledger for Notes", right
// under What Notes can touch, which opens the ledger's sheet over the pane straight away. It shows only once the pane headers
// have read the ledger (`paneTrustLines`, nothing new is read) and at least one line there is one the sheet lists for the app,
// so the menu gains a row only when the sheet has something to show. It only opens; nothing is struck, restored or granted.
import type { TrustLine } from "@mini/types";
import { signal } from "@preact/signals";
import { MenuItem, MenuSep } from "@mini/kit";
import { labTouch } from "../state/labs";
import { CORE, type ViewItem } from "../state/layout";
import { apps, layout, maxPanes } from "../state/store";
import { reachOf, type AppActionLike } from "../pages/library/appAgentYeses";
import { paneTrustTitle } from "../pages/settings/trustForApp";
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

/** The `/trust` lines the pane headers read (ask lines included, so level 2 shows), or null before the first read or on an older
 *  host. Read by `watchPaneLeash` (PaneLeash.tsx); the menu below only looks at what is already here. */
export const paneTrustLines = signal<TrustLine[] | null>(null);

/** Whether the pane's Trust ledger sheet lists the line for the app: a grant the app holds, or a line whose action reaches one
 *  of its actions (exact, `notes.*` or `*`), as `reachesApp` in pages/settings/trustForApp.ts. */
export function sheetListsLine(l: Pick<TrustLine, "who" | "action">, appId: string, actions: readonly AppActionLike[]): boolean {
  return l.who.kind === "app" ? l.who.id === appId : reachOf(l.action, appId, actions) !== undefined;
}

/** Whether the menu offers the app's Trust ledger: the lines were read and the sheet would list at least one of them. */
export const paneTrustOffered = (lines: readonly TrustLine[] | null, appId: string, actions: readonly AppActionLike[]): boolean =>
  !!lines && lines.some((l) => sheetListsLine(l, appId, actions));

/** The menu item's words: "What Notes can touch". */
export const paneTouchLabel = (name: string): string => `What ${name} can touch`;

/** What the pane's menu offers for the view's app: the app, and whether the ledger's row shows too. Null while the lab is off,
 *  for Mini's own pages or for an app that is not installed. Reads only what the shell already holds. */
function paneTouchRows(item: ViewItem) {
  if (!labTouch.value || item.appId === CORE) return null;
  const a = apps.value.find((x) => x.id === item.appId);
  if (!a) return null;
  // Round two hundred and eight: the ledger's sheet straight from the menu, with a split pane open and a line for it to show.
  const split = item.slot === "pane" && Math.min(layout.value.mode, maxPanes.value) > 1;
  return { a, ledger: split && paneTrustOffered(paneTrustLines.value, a.id, a.manifest.actions ?? []) };
}

/** How many rows the item below adds to the menu (0, 1 or 2), so the menu can keep inside its budget (frame/ViewActions.tsx). */
export function paneTouchMenuRows(item: ViewItem): number {
  const r = paneTouchRows(item);
  return !r ? 0 : r.ledger ? 2 : 1;
}

/** The item in a pane's View options menu (frame/ViewActions.tsx). Nothing while the lab is off, or for Mini's own pages. */
export function PaneTouchMenuItem({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  const r = paneTouchRows(item);
  if (!r) return null;
  const { a, ledger } = r;
  return (
    <>
      <MenuSep />
      <MenuItem icon="shield" onClick={() => { onClose(); paneTrustFor.value = null; paneTouchFor.value = { appId: a.id }; }}>{paneTouchLabel(a.manifest.name)}</MenuItem>
      {ledger && <MenuItem icon="list" onClick={() => { onClose(); openPaneTrust(a.id); }}>{paneTrustTitle(a.manifest.name)}</MenuItem>}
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
