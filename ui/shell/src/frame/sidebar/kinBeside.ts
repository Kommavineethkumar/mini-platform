// Kin (labs.kin, ROOMS-SPEC.md 3.8): from a pulled thread, put a relative beside the row whose kin is shown, in two Browser
// panes, on the person's own press. The one further back on the thread goes on the left. Nothing closes: a pane that leaves
// the screen stays open as a hidden column, the change is one step of Undo layout change, and a toast offers Undo for ten
// seconds. Only Browser tabs that are open and not private can be put side by side this way.
import { announce } from "../../state/announce";
import { columnSlots, type ViewItem } from "../../state/layout";
import { BROWSER_APP, labKin } from "../../state/labs";
import { canPair, pairLayout, paneItemFor } from "../../state/pair";
import { besideOrder, frontEntryOf, type KinRelative } from "../../state/rooms";
import { entries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { tabAdoptParams } from "../../state/tabDrop";
import { layout, maxPanes, newItemId, replaceLayout, toast, undoLayout } from "../../state/store";
import { sidebarCommand } from "./commands";
import { tabOf } from "./dnd";

/** How long the toast's Undo stays up. */
export const BESIDE_UNDO_MS = 10_000;

const isOpenTab = (e: SbEntry | null | undefined): e is SbEntry => !!e && e.kind === "tab" && e.appId === BROWSER_APP && !e.private && !e.redacted;
const browserPane = (instance: string | undefined): ViewItem | undefined => (instance ? layout.peek().items.find((i) => i.id === instance && i.appId === BROWSER_APP) : undefined);

/** Can `rel` be opened beside `row`: the lab is on, both are open Browser tabs that are not private, and two panes fit. */
export function canOpenBeside(row: SbEntry, rel: Pick<KinRelative, "entry" | "private">): boolean {
  return labKin.peek() && !rel.private && isOpenTab(row) && isOpenTab(rel.entry) && keyOf(rel.entry) !== keyOf(row)
    && maxPanes.peek() >= 2 && canPair(BROWSER_APP);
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
 * Two tabs of one Browser view: the one on the left moves to a new view; tabs already in two views keep their views.
 */
export function openKinBeside(row: SbEntry, rel: KinRelative): boolean {
  if (!canOpenBeside(row, rel)) return false;
  const [a, b] = besideOrder(row, rel)!;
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
  const words = `${a.title} and ${b.title} side by side.`;
  announce(words);
  toast(words, {
    action: "Undo", ttl: BESIDE_UNDO_MS, icon: "beside", undo: true,
    onAction: () => {
      // Only while the panes are still the two this press made: an Undo must never step back a change made since.
      if (shownPair() !== after) { announce("The panes changed since, so nothing was put back."); return; }
      if (undoLayout()) announce("Panes put back as they were.");
    },
  });
  return true;
}
