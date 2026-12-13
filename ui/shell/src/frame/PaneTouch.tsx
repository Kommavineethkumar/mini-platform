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
// Round two hundred and fourteen: a link to one line that an app's frame opens (a step's "Allowed by your yes" mark, the
// Agent's run summary) opens that same sheet at the line, with a split pane open and the line reaching an app in a pane on the
// stage (`openLedgerLinkInPane`, called from frame/AppFrame.tsx), in place of taking the person out to Settings › Trust.
// Round two hundred and seventeen: the links to one line the shell draws itself, not an app's frame, do the same: a refusal's
// card and toast (through the store's `setLedgerLinkOpener`, set by `wireLedgerLinks`), the Activity page's refusal card and
// the Library's Open beside an app's yes (`openLedgerLinkOr`). Each falls back to Settings › Trust exactly as before.
// Round two hundred and thirty-five: an app with no actions of its own gets the menu's row too. While the switch is on, its split
// pane's header asks for the same lines the other headers read (`watchPaneTrustForMenu` in PaneLeash.tsx), so the row no longer
// waits for another pane to have read them; with the switch off nothing is read for it.
import type { TrustLine } from "@mini/types";
import { signal } from "@preact/signals";
import { MenuItem, MenuSep } from "@mini/kit";
import { labTouch } from "../state/labs";
import { CORE, columnSlots, findItem, type Mode, type ViewItem } from "../state/layout";
import { apps, focusedId, layout, maxPanes, setLedgerLinkOpener } from "../state/store";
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
 *  host. Read by `watchPaneLeash` (PaneLeash.tsx), and, while What it can touch is on, by `watchPaneTrustForMenu` for a split
 *  pane of an app with no actions of its own (round two hundred and thirty-five); the menu below only looks at what is here. */
export const paneTrustLines = signal<TrustLine[] | null>(null);

/** Whether the pane's Trust ledger sheet lists the line for the app: a grant the app holds, or a line whose action reaches one
 *  of its actions (exact, `notes.*` or `*`), as `reachesApp` in pages/settings/trustForApp.ts. */
export function sheetListsLine(l: Pick<TrustLine, "who" | "action">, appId: string, actions: readonly AppActionLike[]): boolean {
  return l.who.kind === "app" ? l.who.id === appId : reachOf(l.action, appId, actions) !== undefined;
}

/** Whether the menu offers the app's Trust ledger: the lines were read and the sheet would list at least one of them. */
export const paneTrustOffered = (lines: readonly TrustLine[] | null, appId: string, actions: readonly AppActionLike[]): boolean =>
  !!lines && lines.some((l) => sheetListsLine(l, appId, actions));

/** The line a link to the Trust ledger names, when naming one line is all it asks (`{ section: "agent", row: "trust", line }`,
 *  as a step's mark, the leash beads, a refusal's card and the Library send), or undefined: a link with anything else (a search, an area) keeps to Settings. */
export function ledgerLinkLine(params: unknown): string | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
  const p = params as Record<string, unknown>;
  if (Object.keys(p).length !== 3 || p.section !== "agent" || p.row !== "trust" || typeof p.line !== "string") return undefined;
  return p.line.length > 0 && p.line.length <= 240 ? p.line : undefined;
}

/** The app whose Trust ledger sheet a link to a line opens, with a split pane open (`split`): among the apps in the panes on the
 *  stage, those whose sheet lists the line (`sheetListsLine`); the focused pane's app when it is one of them, else the only one.
 *  Undefined before the lines are read, for a line not read, for no app or for two apps with neither focused, so the link
 *  opens Settings › Trust as before and the line is never said to be gone. */
export function paneSheetForLine(
  lineId: string, lines: readonly TrustLine[] | null, split: boolean,
  panes: readonly { appId: string; actions: readonly AppActionLike[] }[], focusedApp?: string,
): string | undefined {
  if (!split || !lines) return undefined;
  const l = lines.find((x) => x.id === lineId);
  if (!l) return undefined;
  const reach = [...new Set(panes.filter((p) => p.appId !== CORE && sheetListsLine(l, p.appId, p.actions)).map((p) => p.appId))];
  if (focusedApp && reach.includes(focusedApp)) return focusedApp;
  return reach.length === 1 ? reach[0] : undefined;
}

/** Open a link to one line in the ledger's sheet over the pane whose app it reaches, and say whether it did; false leaves the
 *  link to Settings › Trust. Reads nothing while What it can touch is off, and only what the shell already holds when on.
 *  Round two hundred and fifty-six: `lines`, when the caller has just read the ledger itself (frame/decidedLedger.ts), are used
 *  in place of the headers' lines, so a yes made a moment ago is found though the headers have not read it yet. */
export function openLedgerLinkInPane(params: unknown, lines?: readonly TrustLine[]): boolean {
  if (!labTouch.peek()) return false;
  const line = ledgerLinkLine(params);
  if (!line) return false;
  const l = layout.peek();
  const shown = columnSlots(l, Math.min(l.mode, maxPanes.peek()) as Mode).filter((i): i is ViewItem => !!i);
  const installed = apps.peek();
  const panes = shown.flatMap((i) => {
    const a = i.appId === CORE ? undefined : installed.find((x) => x.id === i.appId);
    return a ? [{ appId: a.id, actions: a.manifest.actions ?? [] }] : [];
  });
  const f = findItem(l, focusedId.peek());
  const appId = paneSheetForLine(line, lines ?? paneTrustLines.peek(), shown.length > 1, panes, f?.slot === "pane" ? f.appId : undefined);
  if (!appId) return false;
  openPaneTrust(appId, line);
  return true;
}

/** A link the shell itself draws to one line (a refusal's card in Activity, the Library's Open beside an app's yes): the pane's
 *  sheet at the line when `openLedgerLinkInPane` can open it, else `toSettings`, which opens Settings › Trust as before. */
export function openLedgerLinkOr(params: Record<string, unknown>, toSettings: () => void, lines?: readonly TrustLine[]): void {
  if (!openLedgerLinkInPane(params, lines)) toSettings();
}

/** Let the store's refusal toasts and Kind failures fixes (a refusal's card on any of Mini's own pages) open a link to one
 *  line in the pane's sheet (called once by the frame). It only hands over the function: nothing is read until a link is pressed. */
export function wireLedgerLinks(): void { setLedgerLinkOpener(openLedgerLinkInPane); }

/** Whether the view is a pane with a split open, where the menu can offer the ledger's sheet (round two hundred and eight). */
export const paneSplit = (item: ViewItem): boolean => item.slot === "pane" && Math.min(layout.value.mode, maxPanes.value) > 1;

/** The menu item's words: "What Notes can touch". */
export const paneTouchLabel = (name: string): string => `What ${name} can touch`;

/** What the pane's menu offers for the view's app: the app, and whether the ledger's row shows too. Null while the lab is off,
 *  for Mini's own pages or for an app that is not installed. Reads only what the shell already holds. */
function paneTouchRows(item: ViewItem) {
  if (!labTouch.value || item.appId === CORE) return null;
  const a = apps.value.find((x) => x.id === item.appId);
  if (!a) return null;
  // Round two hundred and eight: the ledger's sheet straight from the menu, with a split pane open and a line for it to show.
  return { a, ledger: paneSplit(item) && paneTrustOffered(paneTrustLines.value, a.id, a.manifest.actions ?? []) };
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
