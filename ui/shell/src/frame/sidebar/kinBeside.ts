// Kin (labs.kin, ROOMS-SPEC.md 3.8): from a pulled thread, put a relative beside the row whose kin is shown, in two panes, on
// the person's own press. The one further back on the thread goes on the left. Nothing closes: a pane that leaves the screen
// stays open as a hidden column, the change is one step of Undo layout change, and a toast offers Undo for ten seconds.
// Two open Browser tabs go in two Browser panes. Kin also crosses apps (the hub's "a note in Notes, a run in Agent and a tab
// in Browser share a thread"): an open tab and an open row of another app on its thread (the note that cites it, the chat
// whose run found it, the Terminal session, PDF or file it was opened from) go in a Browser pane and that app's pane, and the
// app is asked to show that row there, as pressing the row would. Two open rows of one other app (two notes, two Editor files,
// two Agent chats, two Terminal sessions) go in two panes of that app, a second one opened when needed, and each pane is
// asked to show its own row. Never a private row on either side.
import { announce } from "../../state/announce";
import { recordLabUse } from "../../state/labUse";
import { columnSlots, type ViewItem } from "../../state/layout";
import { BROWSER_APP, labKin } from "../../state/labs";
import { canPair, pairLayout, paneItemFor } from "../../state/pair";
import { besideOrder, frontEntryOf, type KinRelative } from "../../state/rooms";
import { entries, isSynthetic } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { tabAdoptParams } from "../../state/tabDrop";
import { placePanes } from "../../state/gravityPlacePane";
import { appById, focusView, focusedId, layout, maxPanes, newItemId, replaceLayout, toast, undoLayout, withPane } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { tabOf } from "./dnd";

/** How long the toast's Undo stays up. */
export const BESIDE_UNDO_MS = 10_000;

const isOpenTab = (e: SbEntry | null | undefined): e is SbEntry => !!e && e.kind === "tab" && e.appId === BROWSER_APP && !e.private && !e.redacted;
const browserPane = (instance: string | undefined): ViewItem | undefined => (instance ? layout.peek().items.find((i) => i.id === instance && i.appId === BROWSER_APP) : undefined);
/** An open row of another app that can be a pane of its own: not private, not a session the app never published. */
const isOpenAppRow = (e: SbEntry | null | undefined): e is SbEntry => !!e && e.appId !== BROWSER_APP && !e.private && !e.redacted && !isSynthetic(e) && canPair(e.appId);

/**
 * Can `rel` be opened beside `row`: the lab is on, neither is private, two panes fit, and either both are open Browser tabs,
 * one is an open Browser tab and the other an open row of another app that can be a pane, or both are open rows of one other app.
 */
export function canOpenBeside(row: SbEntry, rel: Pick<KinRelative, "entry" | "private">): boolean {
  if (!labKin.peek() || rel.private || !rel.entry || keyOf(rel.entry) === keyOf(row) || maxPanes.peek() < 2) return false;
  if (isOpenAppRow(row) && isOpenAppRow(rel.entry) && row.appId === rel.entry.appId) return true;
  if (!canPair(BROWSER_APP)) return false;
  return (isOpenTab(row) && isOpenTab(rel.entry)) || (isOpenTab(row) && isOpenAppRow(rel.entry)) || (isOpenAppRow(row) && isOpenTab(rel.entry));
}

/** The two views shown side by side now, as their ids, left first. */
const shownPair = () => { const l = layout.peek(); return l.mode === 2 ? columnSlots(l, 2).map((c) => c?.id ?? "").join("|") : ""; };

/** Are `a` and `b` already the front tabs of the two panes on screen, `a` on the left. */
function alreadyBeside(a: SbEntry, b: SbEntry): boolean {
  const l = layout.peek();
  if (l.mode !== 2) return false;
  const [x, y] = columnSlots(l, 2);
  const fx = x ? frontEntryOf(l, x.id, entries.peek(), 2) : null;
  const fy = y ? frontEntryOf(l, y.id, entries.peek(), 2) : null;
  return !!fx && !!fy && keyOf(fx) === keyOf(a) && keyOf(fy) === keyOf(b);
}

/**
 * Put `rel` beside `row` (the person pressed "Open beside" on a relative in the thread). Returns true when the panes changed.
 * Two tabs of one Browser view: the one on the left moves to a new view; tabs already in two views keep their views. A tab
 * and another app's row: the tab's own Browser pane and that app's pane (the one that published the row, else its pane in
 * this window, else a new one), and the app shows the row there once its frame is up.
 */
export function openKinBeside(row: SbEntry, rel: KinRelative): boolean {
  if (!canOpenBeside(row, rel)) return false;
  const [a, b] = besideOrder(row, rel)!;
  const opened = a.appId === BROWSER_APP && b.appId === BROWSER_APP ? tabsBeside(row, a, b) : a.appId === b.appId ? oneAppBeside(row, a, b) : acrossApps(row, a, b);
  if (opened) recordLabUse("kin");
  return opened;
}

function tabsBeside(row: SbEntry, a: SbEntry, b: SbEntry): boolean {
  if (alreadyBeside(a, b)) { announce(`${a.title} and ${b.title} are already side by side.`); return false; }
  const right = browserPane(b.ownerInstance) ?? paneItemFor(BROWSER_APP);
  if (!right || !layout.peek().items.some((i) => i.id === right.id)) { announce(`${b.title} is not in a Browser pane here.`); return false; }
  const own = browserPane(a.ownerInstance);
  const left: ViewItem = own && own.id !== right.id ? own : { id: newItemId(), appId: BROWSER_APP, viewId: "main", slot: "pane", params: tabAdoptParams(tabOf(a)) };
  const focus = a === row ? left.id : right.id;
  replaceLayout(pairLayout(layout.peek(), left, right), [], focus);
  const after = shownPair();
  void sidebarCommand(b, "activate");
  if (left === own) void sidebarCommand(a, "activate");
  undoToast(`${a.title} and ${b.title} side by side.`, after);
  return true;
}

/** How long to wait for a new pane's frame before asking its app to show the row anyway. */
const FRAME_WAIT_MS = 8000;

/**
 * Ask the app to show `e` (as a press on its row does) once `paneId`'s frame is up, then give focus back to `rowPane`. `into`:
 * only `paneId` is asked (one app in both panes, so the row must not land in the other one).
 */
async function showRow(e: SbEntry, paneId: string, rowPane: string, after: string, into = false): Promise<void> {
  for (let i = 0; i < FRAME_WAIT_MS / 50 && !frameById(paneId); i++) await new Promise((r) => setTimeout(r, 50));
  // Not when the panes changed meanwhile: the person has moved on, and the row would open somewhere they did not pick.
  if (shownPair() !== after) return;
  await (into ? sidebarCommand(e, "activate", {}, paneId) : sidebarCommand(e, "activate"));
  // Showing the row focuses its pane; focus stays with the row whose thread is shown, unless the person moved it since.
  if (rowPane !== paneId && focusedId.peek() === paneId && shownPair() === after) focusView(rowPane);
}

function acrossApps(row: SbEntry, a: SbEntry, b: SbEntry): boolean {
  const tab = a.appId === BROWSER_APP ? a : b;
  const other = tab === a ? b : a;
  const tabPane = browserPane(tab.ownerInstance);
  if (!tabPane) { announce(`${tab.title} is not in a Browser pane here.`); return false; }
  const owned = other.ownerInstance ? layout.peek().items.find((i) => i.id === other.ownerInstance && i.appId === other.appId) : undefined;
  const appPane = owned ?? paneItemFor(other.appId);
  if (!appPane || appPane.id === tabPane.id) { announce(`${other.title} cannot be shown beside ${tab.title}.`); return false; }
  const [left, right] = tab === a ? [tabPane, appPane] : [appPane, tabPane];
  const rowPane = row === tab ? tabPane.id : appPane.id;
  const words = `${a.title} and ${b.title} side by side.`;
  if (shownPair() === `${left.id}|${right.id}`) {
    // The two panes are already the ones on screen: only the rows are brought to the front, as pressing them would.
    void sidebarCommand(tab, "activate");
    void showRow(other, appPane.id, rowPane, shownPair());
    announce(words);
    return false;
  }
  replaceLayout(pairLayout(layout.peek(), left, right), [], rowPane);
  const after = shownPair();
  void sidebarCommand(tab, "activate");
  void showRow(other, appPane.id, rowPane, after);
  undoToast(words, after);
  return true;
}

/** The pane of its app that already holds `e`: the view that published it, else (Gravity) the pane that says it shows it. */
function ownPane(e: SbEntry): ViewItem | undefined {
  const items = layout.peek().items;
  const owned = e.ownerInstance ? items.find((i) => i.id === e.ownerInstance && i.appId === e.appId) : undefined;
  if (owned) return owned;
  for (const [id, p] of placePanes.peek()) {
    if (p.appId !== e.appId || p.id !== e.id) continue;
    const it = items.find((i) => i.id === id && i.appId === e.appId);
    if (it) return it;
  }
  return undefined;
}

/** The app's views that can be a column: those on screen first, in column order, then hidden columns, the dock, the panel. */
function appPanes(appId: string): ViewItem[] {
  const l = layout.peek();
  const views = appById.peek().get(appId)?.manifest.views ?? [];
  const canBePane = (i: ViewItem) => i.slot === "pane" || withPane(views.find((v) => v.id === i.viewId)?.slots ?? ["pane"]).includes("pane");
  const cols = columnSlots(l, l.mode).map((c) => c?.id);
  const rank = (i: ViewItem) => { const at = cols.indexOf(i.id); return at >= 0 ? at : i.slot === "pane" ? 10 : i.slot === "dock" ? 11 : 12; };
  return l.items.filter((i) => i.appId === appId && canBePane(i)).sort((x, y) => rank(x) - rank(y));
}

/** A new view of `appId` for a column: its main view when that can be one, else its first view that can. */
function newPane(appId: string): ViewItem | null {
  const views = appById.peek().get(appId)?.manifest.views ?? [];
  const v = views.find((x) => withPane(x.slots ?? ["pane"]).includes("pane"));
  return v ? { id: newItemId(), appId, viewId: v.id, slot: "pane" } : null;
}

/**
 * Two rows of one app (not the Browser): each in a pane of that app, `a` (further back on the thread) on the left. A row keeps
 * the pane that already holds it; otherwise the app's open panes are used, those on screen first and in their order (with one,
 * it goes to the row it shows now), and a second view of the app is opened when there is none left. Each pane is then asked to
 * show its own row, as pressing the row would, and focus stays with the row whose thread is shown.
 */
function oneAppBeside(row: SbEntry, a: SbEntry, b: SbEntry): boolean {
  let left = ownPane(a);
  const ownB = ownPane(b);
  let right = ownB && ownB.id !== left?.id ? ownB : undefined;
  const free = appPanes(a.appId).filter((i) => i.id !== left?.id && i.id !== right?.id);
  if (!left && !right && free.length === 1 && b.state?.active && !a.state?.active) right = free.shift();
  left ??= free.shift() ?? newPane(a.appId) ?? undefined;
  right ??= free.shift() ?? newPane(a.appId) ?? undefined;
  if (!left || !right || left.id === right.id) { announce(`${a.title} and ${b.title} cannot be shown side by side.`); return false; }
  const l: ViewItem = left, r: ViewItem = right;
  const rowPane = row === a ? l.id : r.id;
  const words = `${a.title} and ${b.title} side by side.`;
  const show = async (after: string) => {
    // One pane at a time: each is asked for its own row only, then focus goes back to the row whose thread is shown.
    await showRow(a, l.id, rowPane, after, true);
    await showRow(b, r.id, rowPane, after, true);
  };
  if (shownPair() === `${l.id}|${r.id}`) {
    // The two panes are already the ones on screen: only the rows are brought to the front, as pressing them would.
    void show(shownPair());
    announce(words);
    return false;
  }
  replaceLayout(pairLayout(layout.peek(), l, r), [], rowPane);
  const after = shownPair();
  void show(after);
  undoToast(words, after);
  return true;
}

function undoToast(words: string, after: string): void {
  announce(words);
  toast(words, {
    action: "Undo", ttl: BESIDE_UNDO_MS, icon: "beside", undo: true,
    onAction: () => {
      // Only while the panes are still the two this press made: an Undo must never step back a change made since.
      if (shownPair() !== after) { announce("The panes changed since, so nothing was put back."); return; }
      if (undoLayout()) announce("Panes put back as they were.");
    },
  });
}
