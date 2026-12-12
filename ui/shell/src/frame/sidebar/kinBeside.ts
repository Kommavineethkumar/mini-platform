// Kin (labs.kin, ROOMS-SPEC.md 3.8): from a pulled thread, put a relative beside the row whose kin is shown, in two panes, on
// the person's own press. The one further back on the thread goes on the left. Nothing closes: a pane that leaves the screen
// stays open as a hidden column, the change is one step of Undo layout change, and a toast offers Undo for ten seconds.
// Two open Browser tabs go in two Browser panes. Kin also crosses apps (the hub's "a note in Notes, a run in Agent and a tab
// in Browser share a thread"): an open tab and an open row of another app on its thread (the note that cites it, the chat
// whose run found it, the Terminal session, PDF or file it was opened from) go in a Browser pane and that app's pane, and the
// app is asked to show that row there, as pressing the row would. Never a private row on either side.
import { announce } from "../../state/announce";
import { recordLabUse } from "../../state/labUse";
import { columnSlots, type ViewItem } from "../../state/layout";
import { BROWSER_APP, labKin } from "../../state/labs";
import { canPair, pairLayout, paneItemFor } from "../../state/pair";
import { besideOrder, frontEntryOf, type KinRelative } from "../../state/rooms";
import { entries, isSynthetic } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { tabAdoptParams } from "../../state/tabDrop";
import { focusView, focusedId, layout, maxPanes, newItemId, replaceLayout, toast, undoLayout } from "../../state/store";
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
 * Can `rel` be opened beside `row`: the lab is on, neither is private, two panes fit, and either both are open Browser tabs or
 * one is an open Browser tab and the other an open row of another app that can be a pane.
 */
export function canOpenBeside(row: SbEntry, rel: Pick<KinRelative, "entry" | "private">): boolean {
  if (!labKin.peek() || rel.private || !rel.entry || keyOf(rel.entry) === keyOf(row) || maxPanes.peek() < 2 || !canPair(BROWSER_APP)) return false;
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
  const opened = a.appId === BROWSER_APP && b.appId === BROWSER_APP ? tabsBeside(row, a, b) : acrossApps(row, a, b);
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

/** Ask the app to show `e` (as a press on its row does) once `paneId`'s frame is up, then give focus back to `rowPane`. */
async function showRow(e: SbEntry, paneId: string, rowPane: string, after: string): Promise<void> {
  for (let i = 0; i < FRAME_WAIT_MS / 50 && !frameById(paneId); i++) await new Promise((r) => setTimeout(r, 50));
  // Not when the panes changed meanwhile: the person has moved on, and the row would open somewhere they did not pick.
  if (shownPair() !== after) return;
  await sidebarCommand(e, "activate");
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
