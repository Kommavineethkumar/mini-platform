// Kin (labs.kin, ROOMS-SPEC.md 3.8): from a pulled thread, put a relative beside the row whose kin is shown, in two panes, on
// the person's own press. The one further back on the thread goes on the left. Nothing closes: a pane that leaves the screen
// stays open as a hidden column, the change is one step of Undo layout change, and a toast offers Undo for ten seconds.
// Two open Browser tabs go in two Browser panes. Kin also crosses apps (the hub's "a note in Notes, a run in Agent and a tab
// in Browser share a thread"): an open tab and an open row of another app on its thread (the note that cites it, the chat
// whose run found it, the Terminal session, PDF or file it was opened from) go in a Browser pane and that app's pane, and the
// app is asked to show that row there, as pressing the row would. Two open rows of one other app (two notes, two Editor files,
// two Agent chats, two Terminal sessions) go in two panes of that app, a second one opened when needed, and each pane is
// asked to show its own row. Two open rows of two different apps other than the Browser (a note and the chat whose run made it,
// a Terminal session and the chat it was started from) go in a pane of each app, and each pane is asked to show its own row.
// Never a private row on either side. Round one hundred and two: three such rows at once (a chat, the note its run made and
// the shell started from its folder), one press for the whole set, in three panes (`threeBesideFor`, `openThreeBeside`).
// Round one hundred and five: the same from the palette for the row in front, without pulling its thread (`kinBesidePlan`,
// `openKinBesidePlan`, run by `rooms.kinBeside` in `frame/roomsCommands.ts`). Round one hundred and eight: one of the three may
// be a Browser tab in a Browser pane here (a chat, the tab its run found and the note it made), shown in the pane that holds it.
// Round one hundred and eleven: two of the three may be tabs; when one Browser pane holds both, the one further left moves to a
// new Browser view (`tabMovesFor`), as Open beside does for two tabs of one view, so nothing closes. Round one hundred and
// fourteen: a tab whose Browser view is in another window is still never one of the three (`tabAwayOf`), but the thread says so
// (`threeAway`), and when the shell can tell which window holds it, the tab's line can bring that window forward
// (`showTabWindow`), as the window switcher does. Round one hundred and seventeen: the toast's Undo brings a tab that moved
// back into the Browser pane it left, with the same take-over params sent the other way, before that view closes (`bringTabBack`).
// Round one hundred and twenty: Open beside's Undo does the same for the left of two tabs of one Browser view, and so does the
// shell's own "Undo layout change" while the toast is up, when it would undo one of these presses (`layoutUndoFirst`). Round one
// hundred and twenty-three: so does every other Undo that steps back that change (the desk's own, the Undo toasts that undo
// whatever change is last), since they all go through the store's `undoLayoutStep`.
// Round one hundred and twenty-six: the press is kept with its layout step (in memory, the last few), so Undo layout change
// brings the tab back too once the toast is gone, or when it steps back to that press past later changes, while nothing
// changed since (`stillMoved`).
// Round one hundred and twenty-nine: the press also notes the tab's place in its pane's row of tabs, and Undo asks the Browser
// to put it back there (`placeInRow`, the take-over params' `tabIndex`).
// Round one hundred and thirty-two: when no row of that pane says which tab is in front, the press reads it from the tab the
// Browser last showed among that pane's tabs (`frontOf`), and a pinned tab is put back among the pinned (`tabPinned`).
// Round one hundred and thirty-five: the press also notes the tab that pane showed right after the move (`shownAfter`); when
// the person brought another tab forward there since, Undo leaves their choice in front (`chosenSince`).
// Round one hundred and thirty-eight: all three may be tabs; when one Browser pane holds all three, the two further left each
// move to a new Browser view of their own (`tabsMoveFor`), and every Undo brings both back, each with its own record, both
// checked first (a tab no longer where the press put it stays; the other still comes back and the panes are still put back).
// Round one hundred and forty-one: when only one of the two comes back, its place counts only the tabs in that row then
// (`placeAmong`). Round one hundred and fifty-six: when both were sent and only one came back by the end of the wait, that
// one is sent its place again, without the other (`placeAgain`).
// Round one hundred and forty-seven: when two or more other windows show a Browser view, the window that holds the tab is
// the one whose views name the tab's view (browser windows tell each other their views' item ids on the window bus), and its
// title, as the window switcher shows it, is said on the line, the button and the tooltip (`tabAwayOf`'s `name`).
// Round one hundred and fifty: a window whose title is this window's own is not named either (`selfWindowTitle`).
// Round one hundred and fifty-three: from a chat or a note whose thread has three tabs, the three are still the row and two
// tabs, since a window shows three panes at most and the row keeps one; the tooltip and the palette now name the tab that
// stays in its Browser pane and say why (`threeStay`, `stayWords`).
// Round one hundred and sixty-five: Open beside is not offered for two tabs when either is in another window (`canOpenBeside`),
// as round one hundred and fourteen did for such a tab beside another app's row; the line's window button stays.
// Round one hundred and sixty-eight: a pane that was open already and that a stack's press asked to show a note or chat is
// asked again, on the stack's Undo, for the row it showed before (`ShownBefore`, `showBefore`), while it is on screen and
// still shows what the press asked for.
// Round one hundred and seventy-one: Open beside's own Undo does the same (`noteBefore`): a pane of another app than the Browser
// that was open already and that Open beside, or "Open 3 side by side", asked to show a row is asked again, on that press's
// Undo, for the row it showed before. Browser panes keep their own path (`bringTabBack`).
// Round one hundred and seventy-four: when the panes were already the ones on screen, so the press changed no layout, a pane it
// asked to show another row still gets a toast with Undo, which asks it for the row it showed before (`shownAlready`).
// Round one hundred and seventy-seven: a press that changed the layout and moved no tab is kept with its layout step too, so
// "Undo layout change" and the desk's own Undo ask those panes for their earlier rows, also once the toast is gone (`paneBackFirst`).
// Round one hundred and eighty: so does a stack's press that put its notes and chats beside it (`openBesideStack`,
// `keepPaneBack`); Undo layout change puts the panes back and asks those panes, and the stack stays, as before.
// Round one hundred and eighty-three: Undo layout change also takes that stack apart, as its toast does (`openBesideStack`'s
// `apart`, `STACK_APART_BACK`); the Browser still checks the group, so a stack changed since stays.
// Round two hundred and thirty-four: the window `showTabWindow` brings forward is also asked, over the window bus, to bring the
// tab itself to the front in the Browser view that holds it (`showTab`, ids only), so the person meets the page they pressed
// rather than whichever tab that window had in front. The asked window acts only with Kin on there (frame/sidebar/kinShowTab.ts).
import { kinMayShow } from "../../state/kinMayShow";
import { announce } from "../../state/announce";
import { recordLabUse } from "../../state/labUse";
import { columnSlots, type ShellLayout, type ViewItem } from "../../state/layout";
import { BROWSER_APP, labCustoms, labKin } from "../../state/labs";
import { KIN_THREE, kinThreePlan, threeNames } from "../../state/kinThree";
import { besideLayout, canPair, pairLayout, paneItemFor } from "../../state/pair";
import { besideOrder, frontEntryOf, type KinRelative } from "../../state/rooms";
import { currentRoom } from "../../state/roomsStore";
import { entries, isSynthetic } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { tabAdoptParams } from "../../state/tabDrop";
import { placePanes } from "../../state/gravityPlacePane";
import { showMainWindow } from "../../state/popWindows";
import { runtimeBus, type RuntimePeer } from "../../state/runtimeBus";
import { appById, deliverParams, focusView, focusedId, layout, layoutHistory, layoutUndoTaps, maxPanes, newItemId, peerWindows, replaceLayout, selfWindowTitle, toast, undoLayout, withPane } from "../../state/store";
import { layoutUndoFirst } from "../../state/layoutUndoFirst";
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
 * one is an open Browser tab and the other an open row of another app that can be a pane, or both are open rows of apps other
 * than the Browser that can be panes (one app or two). A tab whose Browser view is in another window (`tabAwayOf`) is never
 * one of them.
 */
export function canOpenBeside(row: SbEntry, rel: Pick<KinRelative, "entry" | "private">): boolean {
  if (!labKin.peek() || rel.private || !rel.entry || keyOf(rel.entry) === keyOf(row) || maxPanes.peek() < 2) return false;
  if (isOpenAppRow(row) && isOpenAppRow(rel.entry)) return true;
  if (!canPair(BROWSER_APP)) return false;
  // A tab beside another app's row goes in the Browser pane that holds it, so not while that pane is in another window
  // (round one hundred and fourteen: the press could only say so). Round one hundred and sixty-five: nor two tabs when either
  // is in another window, since a new view here would be asked to take that tab over from there (never tried), or the tab
  // here would leave its pane for a new view while the other stayed away.
  const here = (e: SbEntry) => !tabAwayOf(e);
  return (isOpenTab(row) && isOpenTab(rel.entry) && here(row) && here(rel.entry)) || (isOpenTab(row) && isOpenAppRow(rel.entry) && here(row)) || (isOpenAppRow(row) && isOpenTab(rel.entry) && here(rel.entry));
}

/** The views shown side by side now (two, or three beside a stack), as their ids, left first. */
const shownPair = () => { const l = layout.peek(); return l.mode >= 2 ? columnSlots(l, l.mode).map((c) => c?.id ?? "").join("|") : ""; };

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
  const pair = besideOrder(row, rel);
  if (!pair) return false;
  const [a, b] = pair;
  const opened = a.appId === BROWSER_APP && b.appId === BROWSER_APP ? tabsBeside(row, a, b)
    : a.appId === b.appId ? oneAppBeside(row, a, b)
    : a.appId === BROWSER_APP || b.appId === BROWSER_APP ? acrossApps(row, a, b)
    : twoAppsBeside(row, a, b);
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
  // Round one hundred and twenty: when `a` leaves the Browser pane here that holds both tabs, Undo brings it back there, as
  // round one hundred and seventeen's does (read before anything changes). A tab whose view is not here is let go, as before.
  const moved = own && left !== own ? [movedTab(a, own, left.id, [b])] : [];
  replaceLayout(pairLayout(layout.peek(), left, right), [], focus);
  const after = shownPair();
  void sidebarCommand(b, "activate");
  if (left === own) void sidebarCommand(a, "activate");
  undoToast(`${a.title} and ${b.title} side by side.`, after, moved);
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
    // The two panes are already the ones on screen: only the rows are brought to the front, as pressing them would. Round one
    // hundred and seventy-four: read first what the other app's pane shows in front, so a toast can offer to show it again.
    const before = noteBefore([{ row: other, pane: appPane }]);
    void sidebarCommand(tab, "activate");
    void showRow(other, appPane.id, rowPane, shownPair());
    shownAlready(words, shownPair(), before);
    return false;
  }
  // Round one hundred and seventy-one: read before any pane changes, what the other app's pane shows in front.
  const before = noteBefore([{ row: other, pane: appPane }]);
  replaceLayout(pairLayout(layout.peek(), left, right), [], rowPane);
  const after = shownPair();
  void sidebarCommand(tab, "activate");
  void showRow(other, appPane.id, rowPane, after);
  undoToast(words, after, [], before);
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
  return rowsBeside(row, a, b, left, right);
}

/**
 * Two rows of two different apps, neither the Browser (round ninety-nine): a note and the chat whose run made it, an Editor
 * file and its chat, a Terminal session and the chat it was started from. Each goes in a pane of its own app, `a` (further back
 * on the thread) on the left: the pane that already holds it, else that app's open pane (those on screen first), else a new
 * view of the app. Each pane is then asked to show its own row, and focus stays with the row whose thread is shown.
 */
function twoAppsBeside(row: SbEntry, a: SbEntry, b: SbEntry): boolean {
  const paneOf = (e: SbEntry) => ownPane(e) ?? appPanes(e.appId)[0] ?? newPane(e.appId) ?? undefined;
  const left = paneOf(a), right = paneOf(b);
  if (!left || !right || left.id === right.id) { announce(`${a.title} and ${b.title} cannot be shown side by side.`); return false; }
  return rowsBeside(row, a, b, left, right);
}

/**
 * Show `a` in pane `l` and `b` in pane `r`, side by side, `l` on the left: one layout change with Undo, each pane asked for its
 * own row only, then focus back on the row whose thread is shown. When the two panes are already the ones on screen in that
 * order, only the rows are brought forward (no layout change; round one hundred and seventy-four: a toast with Undo only when a
 * pane showed another row before, `shownAlready`) and it returns false.
 */
function rowsBeside(row: SbEntry, a: SbEntry, b: SbEntry, l: ViewItem, r: ViewItem): boolean {
  const rowPane = row === a ? l.id : r.id;
  const words = `${a.title} and ${b.title} side by side.`;
  const show = async (after: string) => {
    // One pane at a time: each is asked for its own row only, then focus goes back to the row whose thread is shown.
    await showRow(a, l.id, rowPane, after, true);
    await showRow(b, r.id, rowPane, after, true);
  };
  if (shownPair() === `${l.id}|${r.id}`) {
    // The two panes are already the ones on screen: only the rows are brought to the front, as pressing them would. Round one
    // hundred and seventy-four: read first what each pane shows in front, so a toast can offer to show it again.
    const before = noteBefore([{ row: a, pane: l }, { row: b, pane: r }]);
    void show(shownPair());
    shownAlready(words, shownPair(), before);
    return false;
  }
  // Round one hundred and seventy-one: read before any pane changes, what each pane shows in front.
  const before = noteBefore([{ row: a, pane: l }, { row: b, pane: r }]);
  replaceLayout(pairLayout(layout.peek(), l, r), [], rowPane);
  const after = shownPair();
  void show(after);
  undoToast(words, after, [], before);
  return true;
}

/** The Browser pane that holds one of these tabs (the first that has one), or undefined when none is in this window. */
export function stackPaneOf(tabs: readonly SbEntry[]): ViewItem | undefined {
  for (const t of tabs) { const p = browserPane(t.ownerInstance); if (p) return p; }
  return undefined;
}

/**
 * Kin round one hundred and sixty-eight: a pane that was open already when a stack's press asked it to show `asked`, and the
 * row it showed in front just before (`before`), both by key, so the stack's Undo can ask it for that row again. Round one
 * hundred and seventy-one: Open beside's press notes the same, in memory with its toast (and its tab record, `TabBack`).
 */
export interface ShownBefore { pane: string; asked: string; before: string }

/** What `openBesideStack` made: the rows it put beside the stack, and what the stack's Undo needs (`undoBesideStack`). */
export interface BesideStack {
  rows: SbEntry[];
  /** The columns it made (ids, left first), or null when they were already on screen (no layout change to undo). */
  after: string | null;
  /** The columns it showed, whether it made them or found them. */
  cols: string;
  /** Panes that were open already and showed another row before the press asked them for one. */
  before: ShownBefore[];
}

/**
 * The row `pane` shows in front, as the sidebar reads it (`paneEntries` in state/rooms.ts): its app's row that the view
 * published and marks active, or, with one view of the app and a row naming no view, that row. Never a private, redacted or
 * synthetic row, so none is ever asked for again.
 */
function paneFront(pane: ViewItem): SbEntry | undefined {
  const sameApp = layout.peek().items.filter((i) => i.appId === pane.appId).length;
  const front = entries.peek().find((e) => e.appId === pane.appId && !!e.state?.active && (e.ownerInstance ? e.ownerInstance === pane.id : sameApp === 1));
  return front && !front.private && !front.redacted && !isSynthetic(front) ? front : undefined;
}

/**
 * Round one hundred and sixty-eight, shared with Open beside in round one hundred and seventy-one: read before any pane changes,
 * the row each pane that is open already shows in front (`paneFront`), when that is not the row the press is about to ask it
 * for, by key only. Never a Browser pane (its tabs keep their own path, `bringTabBack`), a new pane, or a private, redacted or
 * synthetic row.
 */
function noteBefore(cols: readonly { row: SbEntry; pane: ViewItem }[]): ShownBefore[] {
  const items = layout.peek().items;
  return cols.flatMap(({ row, pane }) => {
    if (pane.appId === BROWSER_APP || row.appId === BROWSER_APP) return [];
    const front = items.some((i) => i.id === pane.id) ? paneFront(pane) : undefined;
    return front && keyOf(front) !== keyOf(row) ? [{ pane: pane.id, asked: keyOf(row), before: keyOf(front) }] : [];
  });
}

/**
 * Kin round eighty-seven: a stack's notes and chats beside it. A Browser group holds only tabs, so once the Browser has made
 * the stack, the thread's notes and Agent chats (`kinStackBeside`, at most two, never private or walled) go in panes of their
 * apps to the right of the stack's Browser pane, as Open beside puts rows (a row keeps the pane that holds it, else an open
 * pane of its app, else a new one), and each pane is asked to show its own row. Focus stays on the stack's pane. One layout
 * change, so Undo layout change steps it back. Returns the rows it put beside the stack, the columns it made (ids, left
 * first) for the stack's Undo (null when those columns were already on screen, so there is no layout change to undo), and
 * (round one hundred and sixty-eight) the row each pane that was open already showed before it was asked for another; or null
 * when it put nothing beside the stack. Round one hundred and eighty: a press that changed the layout is also kept with its
 * step (`keepPaneBack`), so every Undo through `undoLayoutStep` asks those panes for their earlier rows. Round one hundred and
 * eighty-three: `apart` asks the Browser to take the stack apart (null once asked); a press that changed the layout is kept
 * with it even when no pane showed another row, so those Undos take the stack apart too.
 */
export function openBesideStack(tabs: readonly SbEntry[], rows: readonly SbEntry[], apart?: StackApart): BesideStack | null {
  if (!labKin.peek() || !rows.length) return null;
  const tabPane = stackPaneOf(tabs);
  const n = Math.min(rows.length, maxPanes.peek() - 1);
  if (!tabPane || n < 1) return null;
  const taken = new Set<string>([tabPane.id]);
  const cols: { row: SbEntry; pane: ViewItem }[] = [];
  for (const row of rows.slice(0, n)) {
    if (!isOpenAppRow(row)) continue;
    const own = ownPane(row);
    const pane = own && !taken.has(own.id) ? own : appPanes(row.appId).find((i) => !taken.has(i.id)) ?? newPane(row.appId);
    if (!pane || taken.has(pane.id)) continue;
    taken.add(pane.id);
    cols.push({ row, pane });
  }
  if (!cols.length) return null;
  // Read before any pane changes: what each pane that is open already shows in front, when that is not the row it is asked for.
  const before = noteBefore(cols);
  const want = [tabPane.id, ...cols.map((c) => c.pane.id)].join("|");
  // Already the columns on screen: only the rows are brought forward, and there is no layout change to undo.
  const already = shownPair() === want;
  if (!already) replaceLayout(besideLayout(layout.peek(), [tabPane, ...cols.map((c) => c.pane)]), [], tabPane.id);
  const after = shownPair();
  if (after !== want) return null;
  // Round one hundred and eighty: a press that changed the layout is kept with its step, so "Undo layout change" and the
  // desk's own Undo ask a pane that was open already for its earlier row too, as the stack's toast does (`paneBackFirst`).
  if (!already) keepPaneBack(before, after, STACK_PANES_BACK, apart);
  void (async () => {
    // One pane at a time, each asked for its own row only; focus goes back to the stack's pane.
    for (const c of cols) await showRow(c.row, c.pane.id, tabPane.id, after, true);
  })();
  return { rows: cols.map((c) => c.row), after: already ? null : after, cols: want, before };
}

/** Is this pane on screen now: a column the window shows, or the dock? */
const onScreen = (id: string): boolean => {
  const l = layout.peek();
  return columnSlots(l, l.mode).some((c) => c?.id === id) || l.items.some((i) => i.id === id && i.slot === "dock");
};

/**
 * Round one hundred and sixty-eight: ask each pane that was open already for the row it showed before the press, one pane at a
 * time and only that pane, while it is on screen, still shows the row the press asked for (the person picked nothing else
 * there since) and that row is still one; focus is left where it is. True when it asked any. Round one hundred and
 * seventy-one: Open beside's Undo asks the same way; nothing with Kin off.
 */
function showBefore(list: readonly ShownBefore[]): boolean {
  if (!labKin.peek()) return false;
  const asks = list.flatMap((b) => {
    const pane = layout.peek().items.find((i) => i.id === b.pane);
    const front = pane && onScreen(pane.id) ? paneFront(pane) : undefined;
    const row = front && keyOf(front) === b.asked ? entries.peek().find((e) => keyOf(e) === b.before) : undefined;
    return pane && row && !row.private && !row.redacted && !isSynthetic(row) ? [{ pane: pane.id, row }] : [];
  });
  if (!asks.length) return false;
  void (async () => {
    for (const a of asks) {
      const focus = focusedId.peek();
      await sidebarCommand(a.row, "activate", {}, a.pane);
      // Showing the row focuses its pane; focus goes back to where it was, unless the person moved it meanwhile.
      if (focus && focus !== a.pane && focusedId.peek() === a.pane && layout.peek().items.some((i) => i.id === focus)) focusView(focus);
    }
  })();
  return true;
}

/**
 * Undo for `openBesideStack`, only while the columns are still the ones it showed: the layout as it was when it made them, and
 * (round one hundred and sixty-eight) each pane that was open already asked again for the row it showed before. True when it
 * put anything back.
 */
export function undoBesideStack(made: BesideStack): boolean {
  if (shownPair() !== made.cols) return false;
  if (made.after !== null && !undoLayout()) return false;
  return showBefore(made.before) || made.after !== null;
}

/** With Customs on, a relative in another Room than this window's (or in any Room from the hallway) is walled off. */
const walledHere = (r: KinRelative): boolean => labCustoms.peek() && !!r.room && r.room.id !== currentRoom.peek()?.id;

/**
 * The Browser pane in this window that holds the open tab `e` and can be a column, or undefined (round one hundred and eight).
 * Only that pane: a new Browser view would not hold the tab, so a tab with none here is never one of the three.
 */
function tabPaneOf(e: SbEntry): ViewItem | undefined {
  if (!isOpenTab(e) || !canPair(BROWSER_APP) || !e.ownerInstance) return undefined;
  return appPanes(BROWSER_APP).find((i) => i.id === e.ownerInstance);
}

/** Where an open tab is when its Browser view is in another window (round one hundred and fourteen). */
export interface TabAway {
  tab: SbEntry;
  /**
   * The window that holds it, when the shell can tell: the other window whose views name the tab's view (round one hundred
   * and forty-seven), else the only other window that says it shows a Browser view.
   */
  window: RuntimePeer | null;
  /**
   * Round one hundred and forty-seven: that window's title, as the window switcher shows it, when the words should name it:
   * two or more other windows show a Browser view, so "another window" would not say which, and no other of them has that
   * title, nor has this window (round one hundred and fifty). Null otherwise (the words say "another window", as before).
   */
  name: string | null;
}

/** Does the window `p` say it shows the Browser view `id`. */
const showsView = (p: RuntimePeer, id: string): boolean => p.views.some((v) => v.appId === BROWSER_APP && v.id === id);

/**
 * Round one hundred and fourteen: is the open tab `e` in another window. Yes when the Browser view that published it (its
 * `ownerInstance`) is not a view of this window and another window says it shows a Browser view. Which window: round one
 * hundred and forty-seven, the one whose views name that view (browser windows tell each other their views' item ids; the
 * desktop's windows push names apps, not views, and lists none for the main window); else, as before, the only other window
 * showing a Browser view; with two or more and none naming the view, the tab is still in another window, but which one is not
 * known. Null for anything else: not a tab, private, redacted, naming no view, held here, or no other window showing a Browser
 * view (a view that closed, or an older window).
 */
export function tabAwayOf(e: SbEntry | null | undefined): TabAway | null {
  if (!isOpenTab(e) || !e.ownerInstance || layout.peek().items.some((i) => i.id === e.ownerInstance)) return null;
  const peers = peerWindows.peek();
  const withBrowser = peers.filter((p) => p.views.some((v) => v.appId === BROWSER_APP));
  if (!withBrowser.length) return null;
  const view = e.ownerInstance;
  const holds = withBrowser.find((p) => showsView(p, view));
  if (holds && withBrowser.length > 1) {
    const title = holds.title.trim();
    // Round one hundred and fifty: this window's own title counts as one more window with that title.
    const unique = !!title && selfWindowTitle.peek().trim() !== title && !peers.some((p) => p !== holds && p.title.trim() === title);
    return { tab: e, window: holds, name: unique ? title : null };
  }
  return { tab: e, window: holds ?? (withBrowser.length === 1 ? withBrowser[0] ?? null : null), name: null };
}

/**
 * Round two hundred and ninety-one: the one phrase for bringing forward the window that holds a related tab, "Show Durable
 * queues in the window Queues" (or "… in another window" when its title would not say which), used alike by the pulled
 * thread's window button (its tooltip and its name), the palette's window row, a cited page's row and button in another
 * window (kinFoundPage.ts `foundPageWords`), and, as `kinWindowShown`, the status line after the press.
 */
export const kinWindowWords = (name: string, window: string | null | undefined): string =>
  `Show ${name} ${window ? `in the window ${window}` : "in another window"}`;
/** What the polite status line says once that window was brought forward: "Showing Durable queues in the window Queues." */
export const kinWindowShown = (name: string, window: string | null | undefined): string =>
  `Showing ${name} ${window ? `in the window ${window}` : "in another window"}.`;
/**
 * Round two hundred and ninety-one: the one phrase for Open beside on a relative, "Open Retry plan beside this", used alike by the
 * pulled thread's button (its tooltip and its name; the thread calls its own row "this tab" or "this one") and the palette's row.
 */
export const kinBesideWords = (name: string): string => `Open ${name} beside this`;

/** Round one hundred and forty-seven: the title of the window that holds the tab `e`, when the words name it, else null. */
export const awayWindowName = (e: SbEntry): string | null => tabAwayOf(e)?.name ?? null;

/**
 * Bring forward the window that holds the tab `e` (round one hundred and fourteen), as the window switcher's Focus does: the
 * main window shown again when it is hidden, else the window bus asked to focus it. Only when the shell knows which window
 * (`tabAwayOf`); otherwise it only says where to look. Round one hundred and forty-seven: the window is named when the words
 * name it. Nothing moves between windows and nothing is stored. Round two hundred and twenty-eight: `name` is what the words
 * call the tab (a found page's press names the page as its row does), the tab's own title by default. Round two hundred and
 * thirty-four: that window is also asked to bring the tab to the front in its Browser view (`RuntimeBus.showTab`, ids only).
 */
export function showTabWindow(e: SbEntry, name: string = e.title): boolean {
  if (!labKin.peek()) return false;
  const away = tabAwayOf(e);
  if (!away) return false;
  const w = away.window;
  if (!w) { announce(`${name} is in another window. Switch to it from your window list.`); return false; }
  const bus = runtimeBus();
  if (w.main && w.hidden) showMainWindow(); else bus.focus(w.windowId);
  // Round two hundred and thirty-four: that window is also asked to bring the tab itself to the front in the Browser view that
  // holds it (ids only; browser windows, as the desktop's IPC cannot carry it). Never a tab Kin may not show now (`kinMayShow`).
  if (e.ownerInstance && kinMayShow(e)) bus.showTab?.(w.windowId, { view: e.ownerInstance, id: e.id });
  // Round two hundred and ninety-one: in the words of the button and the palette row that asked for it.
  announce(kinWindowShown(name, away.name));
  recordLabUse("kin");
  return true;
}

/** A row "Open 3 side by side" can show: an open row of an app other than the Browser, or an open tab in a Browser pane here. */
const canBeOneOfThree = (e: SbEntry): boolean => (e.kind === "tab" ? !!tabPaneOf(e) : isOpenAppRow(e));

/**
 * At most this many Browser tabs among the three (round one hundred and eleven: two; round one hundred and thirty-eight: all
 * three, two of them moving to new Browser views when one pane holds all three).
 */
const KIN_THREE_TABS = KIN_THREE;

/**
 * Round one hundred and eleven: which of the three rows (left first, `threeBesideFor`) are tabs that move to a new Browser view
 * on the press, each because a tab further right is held by the same Browser pane. One pane shows one tab, so of two tabs in
 * one view the one further left moves, as Open beside moves the left of two tabs; the tab and its page move, nothing closes.
 * Round one hundred and thirty-eight: of three tabs in one view, the two further left move, each to a new view of its own, and
 * the one furthest right stays. Tabs in Browser panes of their own here keep their panes. Empty when nothing moves.
 */
export function tabsMoveFor(rows: readonly SbEntry[]): SbEntry[] {
  const panes = rows.map((e) => (e.kind === "tab" ? tabPaneOf(e)?.id : undefined));
  return rows.filter((_, at) => { const p = panes[at]; return !!p && panes.indexOf(p, at + 1) > at; });
}

/** The first (left-most) tab `tabsMoveFor` moves, or null when nothing moves (round one hundred and eleven's single tab). */
export const tabMovesFor = (rows: readonly SbEntry[]): SbEntry | null => tabsMoveFor(rows)[0] ?? null;

/** What the button's tooltip says before the press about the tabs that move (round one hundred and thirty-eight: one or two). */
export const movesWords = (tabs: readonly { title: string }[]): string =>
  tabs.length === 1 ? `${tabs[0]?.title ?? ""} moves to a new Browser pane` : tabs.length ? `${threeNames(tabs)} move to new Browser panes` : "";

/** What the toast and the announcement say after the press about the tabs that moved. */
const movedWords = (tabs: readonly { title: string }[]): string =>
  tabs.length === 1 ? `${tabs[0]?.title ?? ""} moved to a new Browser pane.` : tabs.length ? `${threeNames(tabs)} moved to new Browser panes.` : "";

/** A new Browser view that takes `tab` over from the Browser pane holding it (the Panes tab drop's params). */
const adoptingPane = (tab: SbEntry): ViewItem => ({ id: newItemId(), appId: BROWSER_APP, viewId: "main", slot: "pane", params: tabAdoptParams(tabOf(tab)) });

/**
 * Kin round one hundred and two: the three rows "Open 3 side by side" would show on the thread `list` of `row` (left first,
 * `kinThreePlan`), or null when it is not offered: the lab is off, the window has no room for three panes, or the row and two
 * of its listed relatives are not rows that can be panes (never private, redacted, a session no view published, or walled in
 * another Room by Customs). Round one hundred and eight: one of the three may be an open Browser tab, only while a Browser
 * pane in this window holds it. Round one hundred and eleven: up to two tabs (`tabMovesFor`: of two in one Browser pane, the one
 * further left moves to a new Browser view on the press). Round one hundred and thirty-eight: all three may be tabs (of three
 * in one Browser pane, the two further left each move to a new Browser view).
 */
export function threeBesideFor(row: SbEntry, list: readonly KinRelative[]): SbEntry[] | null {
  if (!labKin.peek() || maxPanes.peek() < KIN_THREE) return null;
  // A tab is the Browser's row however its app is named: `isOpenTab` asks for the Browser too.
  return kinThreePlan(row, list, { canRow: canBeOneOfThree, once: (e) => e.kind === "tab", onceMost: KIN_THREE_TABS, walled: walledHere });
}

/**
 * Round one hundred and fourteen: the tabs on the thread `list` of `row` that "Open 3 side by side" would have picked if their
 * Browser view were in this window (`tabAwayOf`), so its tooltip can say why they are not among the three. Empty when there are
 * none, or when it would not be offered anyway (the lab off, too narrow).
 */
export function threeAway(row: SbEntry, list: readonly KinRelative[]): SbEntry[] {
  if (!labKin.peek() || maxPanes.peek() < KIN_THREE) return [];
  const canRow = (e: SbEntry) => canBeOneOfThree(e) || !!tabAwayOf(e);
  const rows = kinThreePlan(row, list, { canRow, once: (e) => e.kind === "tab", onceMost: KIN_THREE_TABS, walled: walledHere });
  return rows?.filter((e) => e !== row && !canBeOneOfThree(e)) ?? [];
}

/**
 * What the tooltip and the palette say about tabs left out of the three because they are in another window. Round one hundred
 * and forty-seven: one tab's window is named when `nameOf` names it (`awayWindowName`).
 */
export const awayWords = <T extends { title: string }>(rows: readonly T[], nameOf: (row: T) => string | null = () => null): string => {
  const one = rows.length === 1 ? rows[0] : undefined;
  if (one) { const name = nameOf(one); return `${one.title} is in ${name ? `the window ${name}` : "another window"}, so it is not one of the three`; }
  return rows.length ? `${threeNames(rows)} are not in this window, so they are not among the three` : "";
};

/**
 * Round one hundred and fifty-three: the open tabs here that "Open 3 side by side" leaves where they are because the row whose
 * thread is shown keeps a pane of its own. A window shows three panes at most (`ShellLayout.mode`), and the row is always one
 * of the three (`kinThreePlan`; focus stays with it, and from the palette it is the pane in front), so from a chat or a note
 * whose thread has three tabs only two can come: taking the third would push the chat or note itself off the screen. Empty
 * unless the row is not a tab and the other two of the three are tabs; never a private, redacted or walled tab, or one in
 * another window (`threeAway` says those), each tab once, in the thread's order.
 */
export function threeStay(row: SbEntry, list: readonly KinRelative[]): SbEntry[] {
  const rows = threeBesideFor(row, list);
  if (!rows || row.kind === "tab" || rows.some((e) => e !== row && e.kind !== "tab")) return [];
  const taken = new Set(rows.map(keyOf));
  const stay: SbEntry[] = [];
  for (const r of list) {
    const e = r.entry;
    if (!e || r.private || e.kind !== "tab" || walledHere(r) || taken.has(keyOf(e)) || !tabPaneOf(e)) continue;
    taken.add(keyOf(e));
    stay.push(e);
  }
  return stay;
}

/** What the tooltip and the palette say about the tabs `threeStay` leaves where they are, and why (`keeper`: the row itself). */
export const stayWords = (tabs: readonly { title: string }[], keeper: { title: string } | undefined): string => {
  if (!tabs.length || !keeper) return "";
  const why = `since a window shows three panes at most and ${keeper.title} keeps one of them`;
  return tabs.length === 1 ? `${tabs[0]?.title ?? ""} stays in its Browser pane, ${why}` : `${threeNames(tabs)} stay in their Browser panes, ${why}`;
};

/**
 * Put the three rows of `threeBesideFor(row, list)` side by side, left first, on the person's press: each in a pane of its own
 * app, the one that already holds it (the view that published it, or with Gravity the pane that says it shows it), else an
 * open pane of its app not taken by another of the three (those on screen first), else a new view of the app. A tab goes only
 * in the Browser pane that holds it (round one hundred and eight), and is brought to the front there; of two tabs that pane
 * holds, the one further left moves to a new Browser view instead (round one hundred and eleven, `tabMovesFor`). Nothing closes:
 * a pane that leaves the screen stays a hidden column. One layout change, so Undo layout change steps it back, and a toast
 * offers Undo for ten seconds while those three panes are still the ones on screen. Each pane is asked to show its own row
 * only, once its frame is up, and focus stays with the row whose thread is shown. When the three panes are already on screen
 * in that order, only the rows are brought forward (no layout change; a toast with Undo only when a pane of another app showed
 * another row before, round one hundred and seventy-four's `shownAlready`) and it returns false. Round one hundred and
 * seventeen: when a tab moved, the toast's Undo brings it back into the pane it left first (`bringTabBack`). Round one hundred
 * and thirty-eight: of three tabs one Browser pane holds, the two further left each go in a new Browser view of their own, and
 * Undo brings both back.
 */
export function openThreeBeside(row: SbEntry, list: readonly KinRelative[]): boolean {
  const rows = threeBesideFor(row, list);
  if (!rows) return false;
  // A pane that already holds one of the three is kept for that row, so another row of its app never takes it.
  const own = rows.map((e) => ownPane(e));
  const held = new Set(own.flatMap((p) => (p ? [p.id] : [])));
  // Round one hundred and eleven: of two tabs one Browser pane holds, the one further left goes in a new Browser view of its own.
  // Round one hundred and thirty-eight: of three, the two further left, each in a new view of its own.
  const moves = tabsMoveFor(rows);
  const used = new Set<string>();
  const panes: ViewItem[] = [];
  for (const [i, e] of rows.entries()) {
    const o = own[i];
    const pane = moves.includes(e) ? adoptingPane(e) : e.kind === "tab" ? tabPaneOf(e)
      : (o && !used.has(o.id) ? o : undefined) ?? appPanes(e.appId).find((p) => !held.has(p.id) && !used.has(p.id)) ?? newPane(e.appId);
    if (!pane || used.has(pane.id)) { announce(`${threeNames(rows)} cannot be shown side by side.`); return false; }
    used.add(pane.id);
    panes.push(pane);
  }
  const rowPane = panes[rows.indexOf(row)]?.id ?? panes[0]?.id ?? "";
  const words = `${threeNames(rows)} side by side.${moves.length ? ` ${movedWords(moves)}` : ""}`;
  const want = panes.map((p) => p.id).join("|");
  const show = async (after: string) => {
    // One pane at a time: each is asked for its own row only, then focus goes back to the row whose thread is shown. A tab
    // that moves is not asked: its new view takes it over and shows it, and asking would go to the pane it is leaving.
    for (const [i, e] of rows.entries()) { const p = panes[i]; if (p && !moves.includes(e)) await showRow(e, p.id, rowPane, after, true); }
  };
  if (shownPair() === want) {
    // Round one hundred and seventy-four: read first what each pane of another app than the Browser shows in front, so a toast
    // can offer to show it again.
    const before = noteBefore(rows.flatMap((e, i) => { const p = panes[i]; return p && e.kind !== "tab" ? [{ row: e, pane: p }] : []; }));
    void show(want);
    shownAlready(words, want, before);
    return false;
  }
  // Round one hundred and seventeen: what Undo needs to bring a moved tab back, read before anything changes: the pane it
  // leaves, the view it moves to, and the tab that pane showed in front. Round one hundred and thirty-eight: one record for
  // each tab that moves, all read before anything changes, so each notes its own place in the row it leaves.
  const stays = rows.filter((e) => !moves.includes(e));
  const moved = moves.flatMap((e) => {
    const home = tabPaneOf(e);
    const to = panes[rows.indexOf(e)]?.id;
    return home && to ? [movedTab(e, home, to, stays)] : [];
  });
  // Round one hundred and seventy-one: what each pane of another app than the Browser shows in front, read before any pane changes.
  const before = noteBefore(rows.flatMap((e, i) => { const p = panes[i]; return p && e.kind !== "tab" ? [{ row: e, pane: p }] : []; }));
  replaceLayout(besideLayout(layout.peek(), panes), [], rowPane);
  const after = shownPair();
  void show(after);
  undoToast(words, after, moved, before);
  recordLabUse("kin");
  return true;
}

/** A tab "Open 3 side by side" moved out of a Browser pane (round one hundred and seventeen), for the toast's Undo. */
interface MovedTab {
  tab: SbEntry;
  /** The Browser pane it left, which keeps the other tab. */
  home: ViewItem;
  /** The new Browser view it moved to. */
  to: string;
  /**
   * The tab `home` showed in front before the press, when its row said so; round one hundred and thirty-two: else the tab the
   * Browser last showed among `home`'s tabs (`frontOf`).
   */
  front: SbEntry | undefined;
  /**
   * Round one hundred and twenty-nine: where the tab was in `home`'s row of tabs before the press (0 first), when the row
   * said so (every tab of that pane with its place in the Browser's list); Undo asks the Browser to put it back there.
   */
  place: number | undefined;
  /** Round one hundred and thirty-two: the tab was pinned before the press; Undo asks the Browser to put it back among the pinned. */
  pinned: boolean;
  /**
   * Round one hundred and thirty-five: the tab `home` showed right after the move (`shownAfter`), so Undo can tell whether the
   * person brought another tab forward there since; undefined when the press could not tell.
   */
  shown: SbEntry | undefined;
}

/**
 * Round one hundred and twenty-nine: the place of `tab` in the row of tabs the Browser pane `home` holds (the Browser's tab
 * rows that name `home` as their view, in the Browser's own order), or undefined when the row does not say: a row of that
 * pane without its place, or the tab not in it.
 */
function placeInRow(tab: SbEntry, home: ViewItem): number | undefined {
  const row = entries.peek().filter((e) => e.appId === BROWSER_APP && e.kind === "tab" && e.ownerInstance === home.id);
  if (!row.every((e) => typeof e.order === "number" && Number.isFinite(e.order))) return undefined;
  const at = [...row].sort((x, y) => (x.order ?? 0) - (y.order ?? 0)).findIndex((e) => keyOf(e) === keyOf(tab));
  return at >= 0 ? at : undefined;
}

/**
 * The tab the Browser pane `home` shows in front: the one its row says is in front; round one hundred and thirty-two: when no
 * row of that pane says so (each Browser view marks only its own front tab, and the last to publish wins), the one of its tabs
 * the Browser showed last (`lastActiveAt`, which the Browser sets whenever a view brings a tab forward, so the newest of a
 * view's tabs is the one it shows). Undefined when that does not say either (a row of that pane without the time, two with the
 * same newest time), or when that tab is private.
 */
function frontOf(home: ViewItem, without?: SbEntry): SbEntry | undefined {
  const row = entries.peek().filter((e) => e.appId === BROWSER_APP && e.kind === "tab" && e.ownerInstance === home.id && (!without || keyOf(e) !== keyOf(without)));
  const said = row.find((e) => e.state?.active);
  if (said) return isOpenTab(said) ? said : undefined;
  if (!row.every((e) => typeof e.lastActiveAt === "number" && Number.isFinite(e.lastActiveAt))) return undefined;
  const [last, next] = [...row].sort((x, y) => (y.lastActiveAt ?? 0) - (x.lastActiveAt ?? 0));
  return last && next?.lastActiveAt !== last.lastActiveAt && isOpenTab(last) ? last : undefined;
}

/**
 * Round one hundred and thirty-five: the tab the Browser pane `home` shows right after `tab` leaves it. When the press itself
 * brings one of `brought` forward in that pane (the other tab of Open beside, or of "Open 3 side by side"), that one, as its
 * row is now (undefined when it is private); else, from the same data `frontOf` reads, the front of that pane's other tabs.
 */
function shownAfter(tab: SbEntry, home: ViewItem, brought: readonly SbEntry[]): SbEntry | undefined {
  const rows = brought.map((e) => entries.peek().find((x) => keyOf(x) === keyOf(e)) ?? e);
  const there = rows.find((e) => e.appId === BROWSER_APP && e.kind === "tab" && e.ownerInstance === home.id && keyOf(e) !== keyOf(tab));
  if (there) return isOpenTab(there) ? there : undefined;
  return frontOf(home, tab);
}

/**
 * `tab` leaves the Browser pane `home` for the new view `to` (the press brings `brought` forward): what Undo needs, with the
 * tab `home` shows in front now, the tab's place in its row, whether it is pinned, and the tab `home` shows after the move.
 */
const movedTab = (tab: SbEntry, home: ViewItem, to: string, brought: readonly SbEntry[]): MovedTab =>
  ({ tab, home, to, front: frontOf(home), place: placeInRow(tab, home), pinned: (entries.peek().find((e) => keyOf(e) === keyOf(tab)) ?? tab).pinned === true, shown: shownAfter(tab, home, brought) });

/**
 * Round one hundred and thirty-five: the tab the person brought forward in the pane `m.home` since the press, read from the
 * same data as `frontOf`: that pane's front now, when it is another tab than the one it showed right after the move and than
 * the one noted on the press. Undefined when nothing changed, or when it cannot tell (no tab noted after the move, the front
 * now not known, private, or the moved tab itself, as when the Browser has not yet said the tab left).
 */
function chosenSince(m: MovedTab, moved: readonly MovedTab[] = [m]): SbEntry | undefined {
  if (!m.shown) return undefined;
  const now = frontOf(m.home);
  // Round one hundred and thirty-eight: any tab the same press moved counts as the moved tab itself.
  if (!now || moved.some((x) => keyOf(x.tab) === keyOf(now)) || keyOf(now) === keyOf(m.shown) || (m.front && keyOf(now) === keyOf(m.front))) return undefined;
  return now;
}

/**
 * Round one hundred and forty-one: the place to send for `m` in its pane's row: its place on the press (`placeInRow`, which
 * counted every tab of that row, the others the press moved included), less each tab the same press moved (`press`) from
 * further left in that row that does not come back with it (not in `back`), so the place counts only the tabs that stayed in
 * the pane and the ones taken back before it. With every tab of the press coming back it is the place noted on the press, as
 * before. Undefined when the press did not note its place.
 */
function placeAmong(m: MovedTab, press: readonly MovedTab[], back: readonly MovedTab[]): number | undefined {
  const at = m.place;
  if (at === undefined) return undefined;
  return at - press.filter((x) => x !== m && x.place !== undefined && x.place < at && !back.includes(x)).length;
}

/**
 * Round one hundred and fifty-six: the place `m` should have now that it is back in its pane and another tab of the press is
 * not (`there`: the tabs of the press that pane's row says it holds now), when that differs from the place `sent` with its
 * take; undefined when it is the same, or when no place was sent.
 */
function placeAgain(m: MovedTab, press: readonly MovedTab[], there: readonly MovedTab[], sent: number | undefined): number | undefined {
  if (sent === undefined) return undefined;
  const place = placeAmong(m, press, there);
  return place === undefined || place === sent ? undefined : place;
}

/** Round one hundred and fifty-nine: one tab of a Browser pane's row, as its row is published (its key and its pin). */
interface RowTab {
  key: string;
  pinned: boolean;
}

/**
 * Round one hundred and fifty-nine: the tabs the Browser pane `home` holds, in the order of its row (the Browser's list), or
 * undefined when a tab of that pane has no place in the list, so the row's order cannot be read.
 */
function paneRow(home: string): RowTab[] | undefined {
  const row = entries.peek().filter((e) => e.appId === BROWSER_APP && e.kind === "tab" && e.ownerInstance === home);
  if (!row.every((e) => typeof e.order === "number" && Number.isFinite(e.order))) return undefined;
  return [...row].sort((x, y) => (x.order ?? 0) - (y.order ?? 0)).map((e) => ({ key: keyOf(e), pinned: e.pinned === true }));
}

/**
 * Round one hundred and fifty-nine: whether the pane's row `now` is exactly the row `before` (as it was when the take-over
 * params were sent) with the tab `landed` put at the place `sent` with them, clamped as the Browser clamps it (`rowOrder`: to
 * the row's pinned tabs for a pinned tab, to the rest for any other). False when anything else changed since: the person moved
 * a tab within that row, or a tab was added to or closed in that pane, or a row is not known; round one hundred and
 * sixty-two: or the pin of another tab of that row changed, even with the order unchanged. Pure.
 */
function rowAsSent(before: readonly RowTab[] | undefined, now: readonly RowTab[] | undefined, landed: string, sent: number): boolean {
  if (!before || !now) return false;
  const tab = now.find((t) => t.key === landed);
  if (!tab) return false;
  const base = before.filter((t) => t.key !== landed);
  const lead = base.filter((t) => t.pinned).length;
  const [lo, hi] = tab.pinned ? [0, lead] : [lead, base.length];
  const at = Math.max(lo, Math.min(hi, Math.floor(sent)));
  const expected = [...base.slice(0, at).map((t) => t.key), landed, ...base.slice(at).map((t) => t.key)];
  // Round one hundred and sixty-two: a pin the person changed on another tab of that row, even with the order unchanged, is
  // something they did there too.
  const pinWas = new Map(base.map((t) => [t.key, t.pinned]));
  return now.length === expected.length && now.every((t, i) => t.key === expected[i] && (t.key === landed || pinWas.get(t.key) === t.pinned));
}

/**
 * Round one hundred and sixty-two: the tab the person brought forward in the pane `m.home` during the wait, read from the same
 * data as `frontOf`: that pane's front now, when it is another tab than `m` (the one that is back, which the place sent again
 * brings forward), than `asked` (the tab the first send asked to have in front) and than `atSend` (that pane's front when the
 * take-over params went out). Undefined when nothing changed, or when it cannot tell (the front now not known, or private).
 */
function pickedDuring(m: MovedTab, asked: SbEntry | undefined, atSend: SbEntry | undefined): SbEntry | undefined {
  const now = frontOf(m.home);
  if (!now || keyOf(now) === keyOf(m.tab) || (asked && keyOf(now) === keyOf(asked)) || (atSend && keyOf(now) === keyOf(atSend))) return undefined;
  return now;
}

/** The take-over params that bring `m` back to its pane, with its place (and its pin) when one is given. */
function backParams(m: MovedTab, place: number | undefined): Record<string, unknown> {
  const adopt = tabAdoptParams({ tabId: m.tab.id, sourceInstance: m.to });
  return place === undefined ? adopt : m.pinned ? { ...adopt, tabIndex: place, tabPinned: true } : { ...adopt, tabIndex: place };
}

/** The moved tabs' names, as the toast says them ("a and b"). */
const tabNames = (ms: readonly MovedTab[]): string => threeNames(ms.map((m) => m.tab));
const itThem = (ms: readonly unknown[]): string => (ms.length > 1 ? "them" : "it");

/** How long Undo waits for the Browser to say the tab is back in its pane before it puts the panes back anyway. */
export const TAB_BACK_WAIT_MS = 4000;

/**
 * Round one hundred and seventeen: Undo for a press that moved a tab to a new Browser view. Before that view closes, the pane
 * the tab left is sent the same take-over params a tab drop sends (`tabAdoptParams`, now from the new view), so the Browser
 * moves the tab and its page back there; then, if another tab was in front there, that pane is asked to show it again (a
 * plain `tabId`, which the Browser only brings forward). Both go to that pane's frame only, in order, and change no layout.
 * Once the tab's row says that pane holds it again (or after `TAB_BACK_WAIT_MS`), the panes are put back, only while they are
 * still the ones the press made. When the pane's frame is not up, nothing is sent and the toast says where the tab stays.
 * Round one hundred and twenty: also for Open beside's two tabs of one view, and from Undo layout change. Round one hundred
 * and twenty-nine: the take-over params also carry the tab's old place in that pane's row (`tabIndex`), when the row said it.
 * Round one hundred and thirty-two: and `tabPinned: true` beside it when the tab was pinned; the tab in front is the one
 * `frontOf` read on the press. Round one hundred and thirty-five: unless the person brought another tab forward in that pane
 * since the press (`chosenSince`): then that tab is shown again after the take instead (the Browser brings a tab it takes
 * forward), so their choice stays in front. True when the panes were put back.
 * Round one hundred and thirty-eight: `all` may hold two tabs one press moved (three tabs of one Browser view), each with its
 * own record: each is sent back in the order they stood in the row they left, so each place counts the tabs already back, and
 * the tab in front is shown once, after the last. `stays`: tabs of the same press that are no longer where it put them (the
 * later Undo's check, `stillMoved`); nothing is sent for them, the Browser keeps them where they are, and the words say so.
 * Round one hundred and forty-one: each place then counts only the tabs of the press that are in that row when it arrives
 * (`placeAmong`), so a tab that stays, or whose row is gone, no longer puts the other one place off.
 * Round one hundred and fifty-six: when both are sent and, once the wait ends, only one is back, that one is sent its place
 * again, counted without the other (`placeAgain`), so a take that failed or came too late no longer puts it one place off.
 * Round one hundred and fifty-nine: only when that pane's row is still the one it was sent to with that tab at the place sent
 * (`rowAsSent`), and the tab in front again only while it is still the one sent, so what the person did there during the wait
 * is left as they left it.
 * Round one hundred and sixty-two: a tab the person brought forward there during the wait is shown again after the place sent
 * again (`pickedDuring`), and a pin they changed in that row, with its order unchanged, stops the place going out again.
 */
async function bringTabBack(all: readonly MovedTab[], after: string, stays: readonly MovedTab[] = []): Promise<boolean> {
  const order = (m: MovedTab) => m.place ?? Number.MAX_SAFE_INTEGER;
  const ms = [...all].sort((x, y) => order(x) - order(y));
  const first = ms[0];
  const last = ms[ms.length - 1];
  if (!first || !last) return false;
  const isHome = (m: MovedTab) => entries.peek().some((e) => keyOf(e) === keyOf(m.tab) && e.ownerInstance === m.home.id);
  const stayWords = stays.length ? ` ${tabNames(stays)} ${stays.length > 1 ? "are no longer where the press put them, so they stay where they are" : "is no longer where the press put it, so it stays where it is"}.` : "";
  if (ms.some((m) => !frameById(m.home.id)?.ready)) {
    const undone = undoLayout();
    if (undone) announce(`Panes put back as they were. ${tabNames(ms)} could not be moved back, so the Browser keeps ${itThem(ms)} open where it can.${stayWords}`);
    return undone;
  }
  // Round one hundred and twenty-nine: with the tab's old place in that pane's row when the row said it (`tabIndex`, which the
  // Browser clamps to the row it has now; an older Browser ignores it and puts the tab where it puts a dropped one).
  // Round one hundred and thirty-two: a pinned tab also says so (`tabPinned`), so the Browser puts it back among the pinned.
  // Round one hundred and thirty-five: read before the take, which brings the tab forward in that pane.
  const front = chosenSince(first, [...all, ...stays]) ?? first.front;
  // Round one hundred and forty-one: each place counts only the tabs of the press that are in that pane's row when it comes
  // back (`placeAmong`): the ones sent back with it, not one whose row is gone (closed since, so its take cannot go through),
  // and of those that stay where they are, only one the row already says that pane holds again.
  const press = [...all, ...stays];
  const there = [...ms.filter((m) => entries.peek().some((e) => keyOf(e) === keyOf(m.tab))), ...stays.filter(isHome)];
  const sentPlace = new Map<MovedTab, number | undefined>();
  // Round one hundred and fifty-nine: the row of that pane as it is when the take-over params go out, so the place sent again
  // below goes out only when nothing but the take changed it since.
  const rowSent = new Map(ms.map((m) => [m.home.id, paneRow(m.home.id)]));
  // Round one hundred and sixty-two: and that pane's front then, so a tab the person brings forward during the wait is told
  // apart from the one it showed before Undo sent anything.
  const frontAtSend = frontOf(first.home);
  for (const m of ms) {
    const place = placeAmong(m, press, there);
    sentPlace.set(m, place);
    deliverParams(m.home.id, backParams(m, place));
  }
  // The Browser brings forward the tab it takes last, so the tab that was in front is sent only when it is another one; never a
  // tab of this press that stays where it is now, since that one is not coming back to this pane.
  const staying = !!front && stays.some((s) => keyOf(s.tab) === keyOf(front));
  const frontSent = front && !staying && keyOf(front) !== keyOf(last.tab) ? front : undefined;
  if (frontSent) deliverParams(first.home.id, { tabId: frontSent.id });
  for (let i = 0; i < TAB_BACK_WAIT_MS / 50 && !ms.every(isHome); i++) await new Promise((r) => setTimeout(r, 50));
  const back = ms.filter(isHome);
  const late = ms.filter((m) => !back.includes(m));
  // Round one hundred and fifty-six: both were sent and only one is back by the end of the wait (the other's take failed or
  // did not finish in time, or its row is gone), so the place sent for the one that is back may have counted the other. Only
  // while the panes are still the ones the press made and that pane's frame is up, the one that is back is sent the same
  // take-over params again with its place counted without the other (the Browser holds it already, so it only brings it
  // forward and puts it at that place in its row), and then the tab in front again when one was sent. Nothing waits for it.
  // Round one hundred and fifty-nine: only when that pane's row is the one the params were sent to with the tab put at the place
  // sent (`rowAsSent`): a tab the person moved within it, or added to or closed in it, during the wait is left where it is, and
  // nothing is sent again. The tab in front goes again only while it is still the one sent: one the person brought forward
  // during the wait is not put behind it by that send. Round one hundred and sixty-two: that one is sent after the place
  // instead (`pickedDuring`), and a pin the person changed in that row also counts as something they did there.
  const landed = ms.length === 2 && back.length === 1 ? back[0] : undefined;
  const sentLanded = landed ? sentPlace.get(landed) : undefined;
  if (landed && sentLanded !== undefined && shownPair() === after && frameById(landed.home.id)?.ready && rowAsSent(rowSent.get(landed.home.id), paneRow(landed.home.id), keyOf(landed.tab), sentLanded)) {
    const again = placeAgain(landed, press, [...back, ...stays.filter(isHome)], sentLanded);
    if (again !== undefined) {
      const frontNow = frontOf(landed.home);
      const frontStill = !!frontSent && !!frontNow && keyOf(frontNow) === keyOf(frontSent);
      const askedFront = frontSent && !late.some((m) => keyOf(m.tab) === keyOf(frontSent)) ? frontSent : undefined;
      const picked = pickedDuring(landed, askedFront, frontAtSend);
      deliverParams(landed.home.id, backParams(landed, again));
      if (frontSent && frontStill && keyOf(frontSent) !== keyOf(landed.tab) && askedFront) deliverParams(landed.home.id, { tabId: frontSent.id });
      // Round one hundred and sixty-two: the place sent again brings the tab that is back forward (the take-over params say
      // nothing of the front), so a tab the person brought forward during the wait is sent after it, as a plain `tabId` that
      // the Browser only brings forward, and ends in front again.
      else if (picked) deliverParams(landed.home.id, { tabId: picked.id });
    }
  }
  const backWords = back.length ? ` ${tabNames(back)} ${back.length > 1 ? "are back in their Browser pane" : "is back in its Browser pane"}.` : "";
  if (shownPair() !== after) {
    announce(back.length ? `${backWords.trim()} The panes changed since, so they were not put back.` : "The panes changed since, so nothing was put back.");
    return false;
  }
  if (!undoLayout()) return false;
  const lateWords = late.length ? ` ${tabNames(late)} did not come back in time, so the Browser keeps ${itThem(late)} open where it can.` : "";
  announce(`Panes put back as they were.${backWords}${lateWords}${stayWords}`);
  return true;
}


/** What "Open side by side from this thread" in the palette would do for a row (round one hundred and five). */
export type KinBesidePlan =
  | { kind: "three"; rows: SbEntry[]; away?: SbEntry[]; stay?: SbEntry[] }
  | { kind: "two"; rel: KinRelative; rows: [SbEntry, SbEntry] };

/**
 * Kin round one hundred and five: what the palette's "Open side by side from this thread" would put on screen for `row` (the
 * row the focused pane shows) and its listed thread `list`, without pulling the thread. The thread's own "Open 3 side by
 * side" when it would be offered (`threeBesideFor`); else the nearest listed relative its "Open beside" would be offered for
 * (`canOpenBeside`: fewest steps from the row first, a relative listed earlier winning a tie), never one walled in another Room
 * with Customs on, since the palette shows no thread to say where it is. Null when neither is offered (the lab off, a private
 * row, no relative that can go beside it, too narrow). Only the links the apps published are read: nothing is inferred.
 */
export function kinBesidePlan(row: SbEntry, list: readonly KinRelative[]): KinBesidePlan | null {
  if (!labKin.peek() || row.private || row.redacted) return null;
  const rows = threeBesideFor(row, list);
  if (rows) {
    // Round one hundred and fifty-three: a tab left where it is because the row keeps a pane of its own (`threeStay`).
    const away = threeAway(row, list);
    const stay = threeStay(row, list);
    return { kind: "three", rows, ...(away.length ? { away } : {}), ...(stay.length ? { stay } : {}) };
  }
  const near = besideNearestFirst(row, list)[0];
  const pair = near ? besideOrder(row, near) : null;
  return near && pair ? { kind: "two", rel: near, rows: pair } : null;
}

/** The listed relatives "Open beside" would be offered for, never one walled in another Room, nearest first (fewest steps, then listed earlier). */
function besideNearestFirst(row: SbEntry, list: readonly KinRelative[]): KinRelative[] {
  return list
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !walledHere(r) && canOpenBeside(row, r))
    .sort((x, y) => (x.r.depth ?? 1) - (y.r.depth ?? 1) || x.i - y.i)
    .map(({ r }) => r);
}

/**
 * Kin, round two hundred and eighty-two: the listed relatives of `row` that the thread's own "Open beside" would be offered
 * for, other than the nearest one the palette's "Open 2 side by side from this thread" already opens (`kinBesidePlan`), nearest
 * first, so the palette can offer "Open beside: Lunch menu" for each without pulling the thread. While that row opens three
 * side by side instead, none of them is the nearest's own Open beside, so all are listed. Empty with the lab off or for a
 * private row; never one walled in another Room with Customs on. Only the links the apps published are read.
 */
export function kinBesideOthers(row: SbEntry, list: readonly KinRelative[]): KinRelative[] {
  if (!labKin.peek() || row.private || row.redacted) return [];
  const plan = kinBesidePlan(row, list);
  const near = plan?.kind === "two" ? plan.rel : null;
  return besideNearestFirst(row, list).filter((r) => r !== near && besideOrder(row, r));
}

/** Run a plan from `kinBesidePlan`: the same press as the thread's "Open 3 side by side", or its relative's "Open beside". */
export function openKinBesidePlan(row: SbEntry, list: readonly KinRelative[]): boolean {
  const plan = kinBesidePlan(row, list);
  if (!plan) return false;
  return plan.kind === "three" ? openThreeBeside(row, list) : openKinBeside(row, plan.rel);
}

/**
 * A press that moved a tab (round one hundred and twenty): the layout step it made (`step`, the history right after the press,
 * so the shell's own Undo layout change can tell it is undoing that press while the toast is up), and the one bring-back the
 * toast and the command share. Round one hundred and twenty-six: also the arrangement the press pushed onto the history
 * (`entry`), which stays the newest one whenever the undo about to run is the one that reverts that press, even after the
 * toast is gone or once later changes have been stepped back, so Undo layout change can still bring the tab back then.
 * Round one hundred and thirty-eight: one record per press, holding one moved-tab record for each tab it moved (two when three
 * tabs of one Browser view were put side by side), so the last presses are kept however many tabs each moved.
 */
interface TabBack { moved: MovedTab[]; before: ShownBefore[]; after: string; step: ReturnType<typeof layoutHistory.peek>; entry: ShellLayout | undefined; until: number; undoing: Promise<boolean> | null }
/** Round one hundred and twenty-six: how many presses that moved a tab are remembered (in memory only), newest last. */
export const TAB_BACK_KEEP = 3;
const tabBacks: TabBack[] = [];
const forget = (t: TabBack) => { const at = tabBacks.indexOf(t); if (at >= 0) tabBacks.splice(at, 1); };

/**
 * Bring the tabs back once, whichever Undo asks first; a second ask while it waits sends nothing more. `only`: the tabs of the
 * press that may still come back (round one hundred and thirty-eight); the others stay where they are.
 */
function undoTabBack(t: TabBack, only: readonly MovedTab[] = t.moved): Promise<boolean> {
  // Round one hundred and seventy-one: once the panes are put back, each pane of another app that was open already is asked
  // for the row it showed before the press (`showBefore`), as the toast's Undo does for a press that moved no tab.
  if (!t.undoing) t.undoing = bringTabBack(only, t.after, t.moved.filter((m) => !only.includes(m))).then((ok) => { if (ok) showBefore(t.before); return ok; }).finally(() => forget(t));
  return t.undoing;
}

/** The newest arrangement on the layout history: the one the next undo puts back. */
const newestStep = (): ShellLayout | undefined => { const past = layoutHistory.peek().past; return past[past.length - 1]; };

/**
 * Round one hundred and twenty-six: may the tab still be brought back once the toast is gone, or after later changes were
 * stepped back. Only while nothing changed since the press: its panes are the ones on screen, both Browser views are still
 * here, and the tab's row still says the new view holds it. Otherwise the step is undone as any other, and nothing is sent.
 * Round one hundred and thirty-eight: each moved tab is checked on its own; the ones that pass (none when the panes changed).
 */
function stillMoved(t: TabBack): MovedTab[] {
  if (shownPair() !== t.after) return [];
  const items = layout.peek().items;
  return t.moved.filter(({ tab, home, to }) => items.some((i) => i.id === home.id) && items.some((i) => i.id === to)
    && entries.peek().some((e) => isOpenTab(e) && keyOf(e) === keyOf(tab) && e.ownerInstance === to));
}

/**
 * Round one hundred and twenty: "Undo layout change" (frame/paneCommands.ts) asks this first; round one hundred and
 * twenty-three: so does every Undo through the store's `undoLayoutStep`. While the toast of a press that
 * moved a tab is up, and the step it would undo is that press's own with its panes still on screen, the tab goes back first
 * (`bringTabBack`, the same fallbacks and words). Round one hundred and twenty-six: the same once the toast is gone, or when
 * the undo reaches that press's step by stepping back past later changes, only while nothing changed since the press
 * (`stillMoved`). Anything else (another change's step, the press changed since, the lab off) is undone as before.
 * Round one hundred and thirty-eight: a press that moved two tabs brings back those that pass the check; one that fails stays
 * where it is, and the step is still undone. Only when none passes is the press forgotten and the step undone as any other.
 */
function tabBackFirst(): Promise<boolean> | null {
  if (!labKin.peek()) return null;
  const busy = tabBacks.find((x) => x.undoing);
  if (busy?.undoing) return busy.undoing.then(() => false);
  // A press whose step is no longer on the history (stepped back by other means, or a new workspace) is let go.
  const past = layoutHistory.peek().past;
  for (const x of [...tabBacks]) if (!x.entry || !past.includes(x.entry)) forget(x);
  const top = newestStep();
  const t = top ? [...tabBacks].reverse().find((x) => x.entry === top) : undefined;
  if (!t) return null;
  if (Date.now() <= t.until && layoutHistory.peek() === t.step && shownPair() === t.after) return undoTabBack(t);
  const ok = stillMoved(t);
  if (!ok.length) { forget(t); return null; }
  return undoTabBack(t, ok);
}
layoutUndoFirst.add(tabBackFirst);
// Round one hundred and twenty-six: once a press's step is undone without its tab (an Undo that does not ask first, or after
// `stillMoved` said no), the press is forgotten, so a later step can never be taken for it.
layoutUndoTaps.add((h) => {
  const popped = h.past[h.past.length - 1];
  for (const x of [...tabBacks]) if (x.entry === popped && !x.undoing) forget(x);
  for (const x of [...paneBacks]) if (x.entry === popped) forgetPane(x);
});

/**
 * Round one hundred and seventy-seven: a press that changed the layout and moved no tab, but asked a pane of another app than
 * the Browser that was open already to show another row (`before`, noted by `noteBefore`). Kept with its layout step (`entry`,
 * the arrangement it pushed onto the history), in memory only and the last few, so "Undo layout change" and the desk's own
 * Undo, also once the toast is gone or after later changes were stepped back, ask those panes for their earlier rows as the
 * toast's Undo does.
 */
interface PaneBack { before: ShownBefore[]; after: string; entry: ShellLayout; words: string; apart?: StackApart }
/**
 * Round one hundred and eighty-three: asks the Browser to take a stack apart, as the stack's toast does, resolving true when it
 * did (it checks the group still holds exactly the press's tabs); null once that stack was asked already, by the toast or here.
 */
export type StackApart = () => Promise<boolean> | null;
const paneBacks: PaneBack[] = [];
const forgetPane = (p: PaneBack) => { const at = paneBacks.indexOf(p); if (at >= 0) paneBacks.splice(at, 1); };
/** What Undo layout change says once it put a kept press's panes back. */
const PANES_BACK = "Panes put back as they were.";
/** Round one hundred and eighty: the same for a stack's press when the Browser did not take the stack apart. */
export const STACK_PANES_BACK = "Panes put back as they were. The stack stays.";
/** Round one hundred and eighty-three: the same for a stack's press once the Browser took the stack apart, as its toast says. */
export const STACK_APART_BACK = "The stack was taken apart and the panes put back as they were. Its tabs are loose again.";

/**
 * Keep a press that changed the layout and noted panes that were open already (`before`) with its step, the newest on the
 * history now, so `paneBackFirst` can ask them for their earlier rows (round one hundred and seventy-seven). The last few
 * only. Round one hundred and eighty: a stack's notes and chats beside it are kept the same way (`openBesideStack`). Round one
 * hundred and eighty-three: a stack's press is kept with `apart` even when no pane showed another row.
 */
function keepPaneBack(before: readonly ShownBefore[], after: string, words: string = PANES_BACK, apart?: StackApart): void {
  const entry = newestStep();
  if ((!before.length && !apart) || !entry) return;
  paneBacks.push({ before: [...before], after, entry, words, ...(apart ? { apart } : {}) });
  paneBacks.splice(0, Math.max(0, paneBacks.length - TAB_BACK_KEEP));
}

/**
 * Round one hundred and seventy-seven: every Undo through the store's `undoLayoutStep` asks this first (after `tabBackFirst`).
 * When the step about to be undone is a kept press's own and its panes are still the ones it made, the panes are put back and
 * each noted pane is then asked, one at a time and only that pane, for the row it showed before (`showBefore`: only while it
 * is on screen, still shows what the press asked for and that row is still one). Anything else (another change's step, the
 * panes changed since, the lab off) is undone as before, and a press whose step is gone is let go. Round one hundred and
 * eighty-three: a stack's press then also asks the Browser to take the stack apart (`apart`), after the panes, and says what
 * became of it; a stack its toast already asked about is not asked again.
 */
function paneBackFirst(): Promise<boolean> | null {
  if (!labKin.peek()) return null;
  const past = layoutHistory.peek().past;
  for (const x of [...paneBacks]) if (!past.includes(x.entry)) forgetPane(x);
  const top = newestStep();
  const p = top ? paneBacks.find((x) => x.entry === top) : undefined;
  if (!p) return null;
  forgetPane(p);
  if (shownPair() !== p.after || !undoLayout()) return null;
  showBefore(p.before);
  const gone = p.apart?.() ?? null;
  if (!gone) { announce(p.apart ? PANES_BACK : p.words); return Promise.resolve(true); }
  return gone.then((ok) => ok, () => false).then((ok) => { announce(ok ? STACK_APART_BACK : p.words); return true; });
}
layoutUndoFirst.add(paneBackFirst);

/**
 * Round one hundred and seventy-four: the panes were already the ones on screen, so the press changed no layout and only brought
 * the rows forward, but it may have asked a pane of another app than the Browser that was open already to show another row
 * than the one it showed (`before`, noted by `noteBefore` before any pane was asked). Then a toast offers Undo for ten seconds,
 * which, while those panes are still the ones on screen, asks each such pane, one at a time and only that pane, for the row it
 * showed before (`showBefore`: only while it is on screen, still shows what the press asked for and that row is still one),
 * with no layout change, and gives focus back to where it was. When no pane showed another row there is nothing to undo, so
 * only the words are said, as before.
 */
function shownAlready(words: string, after: string, before: readonly ShownBefore[]): void {
  announce(words);
  if (!before.length) return;
  // Round two hundred and ninety-four: quiet, since the status line has just said the same words (said once, not twice).
  toast(words, {
    action: "Undo", ttl: BESIDE_UNDO_MS, icon: "beside", undo: true, quiet: true,
    onAction: () => {
      if (shownPair() !== after) { announce("The panes changed since, so nothing was put back."); return; }
      announce(showBefore(before) ? "The panes show what they showed before." : "Nothing was put back, since the panes show other rows now.");
    },
  });
}

function undoToast(words: string, after: string, moved: readonly MovedTab[] = [], before: readonly ShownBefore[] = []): void {
  announce(words);
  const t: TabBack | null = moved.length ? { moved: [...moved], before: [...before], after, step: layoutHistory.peek(), entry: newestStep(), until: Date.now() + BESIDE_UNDO_MS, undoing: null } : null;
  if (t) {
    tabBacks.push(t);
    // Bounded: only the last few presses that moved a tab are kept, oldest let go first (unless one is on its way back).
    for (const x of tabBacks.filter((y) => !y.undoing).slice(0, Math.max(0, tabBacks.length - TAB_BACK_KEEP))) forget(x);
  }
  // Round one hundred and seventy-seven: a press that moved no tab but asked a pane that was open already for another row is
  // kept with its step too, so Undo layout change asks that pane for its earlier row (`paneBackFirst`). The last few only.
  if (!t) keepPaneBack(before, after);
  // Round two hundred and ninety-four: the toast carries Undo but is quiet (the kit's `quiet`: shown, not said), since the status
  // line has just said the same words; a toast that is not quiet is a polite status of its own, so the press was heard twice.
  toast(words, {
    action: "Undo", ttl: BESIDE_UNDO_MS, icon: "beside", undo: true, quiet: true,
    onAction: () => {
      // Only while the panes are still the two this press made: an Undo must never step back a change made since.
      if (shownPair() !== after) { announce("The panes changed since, so nothing was put back."); return; }
      if (t) { void undoTabBack(t); return; }
      if (!undoLayout()) return;
      // Round one hundred and seventy-one: then each pane of another app that was open already is asked, one at a time, for
      // the row it showed before the press, while it is on screen and still shows what the press asked for.
      showBefore(before);
      announce(PANES_BACK);
    },
  });
}
