// Rooms in the palette (ROOMS-SPEC.md 4.8): palette-only in v1, no new chords. Spread into frame/commands.ts.
import type { Mode } from "../state/layout";
import { driftShown, driftSortPref, setDriftSort } from "../state/driftStore";
import { labKin } from "../state/labs";
import type { LooseThread } from "../state/kinLoose";
import type { KinStackPlan } from "../state/kinStack";
import { besideOrder, frontEntryOf, kinGraph, kinName, kinThreadListed, type KinRelative } from "../state/rooms";
import { currentRoom, hiddenKinKeys, hideKin, kinSeenNames, kinShowsAll, kinShown, leaveRoom, roomEntries, roomLayoutEntries, rooms, roomsFlat, roomsState, saveAsRoom, setKinAll, setRoomsFlat, stepRoom, toggleKin } from "../state/roomsStore";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { canShareRoom, shareRoom } from "./sidebar/roomShare";
import { looseOfferLabels, looseOffersNow, notNowLoose } from "./sidebar/kinLoose";
import { kinStackTitle, stackPlanFor, stackTabs } from "./sidebar/kinStack";
import { awayWindowName, awayWords, kinBesideOthers, kinBesideWords, kinWindowWords, kinBesidePlan, openKinBeside, openKinBesidePlan, showTabWindow, stayWords, tabAwayOf, type KinBesidePlan } from "./sidebar/kinBeside";
import { foundPageMenu, foundPageOf, foundPagesOf, foundPageTab } from "./sidebar/kinFoundPage";
import { checkFoundFiles, foundFileGone, foundFileMenu, foundFilesOf } from "./sidebar/kinFoundFile";
import { foundNoteMenu, foundNotesOf, foundNoteWords } from "./sidebar/kinFoundNote";
import { foundChatOf, openFoundChat, type FoundChat } from "./sidebar/kinFoundChat";
import { foundKindOf, heldFoundRow, type FoundKind } from "./sidebar/kinFoundFocus";
import { askKinKeptAtOpen, askKinThereAtOpen, canOpenNote, canReopen, kinReopenWords, knownInTrash, knownNotKept, knownNotThere, openKinNote, reopenKin } from "./sidebar/kinReopen";
import { sideBySideTitle, threeNames } from "../state/kinThree";
import { announce } from "../state/announce";
import { focusedId, layout, maxPanes, paletteOpen, sidebarSheet, sidebarShown } from "../state/store";

const hasPanes = () => layout.value.items.some((i) => i.slot === "pane" || i.slot === "dock");
const close = () => { paletteOpen.value = false; };
/**
 * Kin, round two hundred and seventy-three: a Kin row run when it is no longer offered (a key recorded for it in Settings ›
 * Shortcuts, or what is in front changed while the palette was open) says so in the polite status line, as "Open side by side"
 * already did, rather than nothing. Nothing at all with the lab off. Always false, for the callers that answer.
 */
function notOffered(words: string): false {
  if (labKin.peek()) announce(words);
  return false;
}
/** The title of a live row by its id, for words about a row the palette no longer offers; "" when it has none. */
function titleOf(name: string, prefix: string): string {
  let id = "";
  try { id = decodeURIComponent(name.slice(prefix.length)); } catch { id = ""; }
  const row = id ? roomEntries.peek().find((x) => x.id === id) : undefined;
  return typeof row?.title === "string" ? row.title.trim() : "";
}

/**
 * Kin (labs.kin, ROOMS-SPEC.md 3.8): the row the focused pane shows, when it has kin to show in the sidebar (Rooms, or the
 * default Thread + Lens). Null with the lab off, in another sidebar layout, or when that row has no relatives.
 */
export const kinLayout = (): boolean => sidebarLayout.value === "rooms" || sidebarLayout.value === "thread";
function kinFront(): { key: string; entry: SbEntry; list: KinRelative[] } | null {
  if (!labKin.value || !kinLayout()) return null;
  const live = roomEntries.value;
  const front = frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode);
  if (!front) return null;
  const key = keyOf(front);
  // While this row's thread is pulled, what it lists now (all of it after "Show all"), so the palette's stack gathers the same.
  // Round two hundred and seventy-three: a relative that has gone is called by the name it had when last seen, as the pulled
  // thread calls it (state/kinSeen.ts), so the palette's "Reopen …" names it the same way.
  const list = kinThreadListed(kinGraph(live, roomsState.value.rooms, undefined, kinSeenNames.value), key, kinShowsAll(key)).list;
  return list.length ? { key, entry: front, list } : null;
}
export function kinTarget(): string | null {
  return kinFront()?.key ?? null;
}
/**
 * Kin, round two hundred and eighty-eight: a thread lists what it came from drawn from where it started (the farthest back
 * first), then what came from it. The palette's rows for single relatives go nearest first instead (fewest steps, then as the
 * thread lists them), as the thread's own Open beside picks its nearest (kinBeside.ts `besideNearestFirst`), so the closest
 * relatives are the ones a short list keeps.
 */
function nearestFirst(list: readonly KinRelative[]): KinRelative[] {
  return list.map((r, i) => ({ r, i })).sort((x, y) => (x.r.depth ?? 1) - (y.r.depth ?? 1) || x.i - y.i).map(({ r }) => r);
}
/**
 * "Stack N tabs from this thread": what the pulled thread's own "Stack N tabs" would gather for the tab in front, without
 * pulling the thread first. Null when it is not offered (the lab off, another layout, a private tab, no kin, fewer than two
 * tabs that can stack).
 */
export function kinStackTarget(): KinStackPlan | null {
  const f = kinFront();
  return f ? stackPlanFor(f.entry, f.list) : null;
}
/**
 * "Open 3 side by side from this thread" (round one hundred and five): what the pulled thread's own "Open 3 side by side", or
 * else its nearest relative's "Open beside", would put on screen for the row in front, without pulling the thread first. Null
 * when neither is offered (the lab off, another layout, a private row, no kin, nothing that can go beside it, too narrow).
 */
export function kinBesideTarget(): KinBesidePlan | null {
  const f = kinFront();
  return f ? kinBesidePlan(f.entry, f.list) : null;
}
/** The palette row's title for a plan, by how many rows it puts side by side. */
export const kinBesideTitle = (p: KinBesidePlan | null): string => (p ? sideBySideTitle(p.rows.length) : "Open this thread side by side");
/**
 * Its second line: the rows by name, left first, as the toast will say them, and (round one hundred and fourteen) a tab the
 * three would have taken that is in another window (round one hundred and forty-seven: that window named when the shell can
 * tell which of two or more it is). Round one hundred and fifty-three: a tab that stays in its Browser pane because the row in
 * front keeps one of the three panes, and why.
 */
export const kinBesideSub = (p: KinBesidePlan | null): string =>
  p ? `${threeNames(p.rows)}, each in a pane of its own, with Undo${p.kind === "three" && p.away?.length ? `. ${awayWords(p.away, awayWindowName)}` : ""}${
    p.kind === "three" && p.stay?.length ? `. ${stayWords(p.stay, p.rows.find((e) => e.kind !== "tab"))}` : ""}`
    : "What you are looking at and what it is related to, each in a pane of its own, with Undo";
/**
 * Run it for the row in front now, looked for again (so a press after the panes changed never acts on an older plan). A key
 * recorded for it in Settings › Shortcuts runs it even when the palette would not list it: then it only says so (nothing at
 * all with the lab off).
 */
function openKinBesideNow(): void {
  close();
  const f = kinFront();
  if (f && kinBesidePlan(f.entry, f.list)) { openKinBesidePlan(f.entry, f.list); return; }
  if (labKin.peek()) announce("Nothing related to what is in front can open side by side here.");
}
/**
 * Kin, round two hundred and eighty-two: "Open beside: Lunch menu" for each relative of the row in front, other than the nearest,
 * that the pulled thread's own "Open beside" would be offered for (kinBeside.ts `kinBesideOthers`), at most
 * `KIN_BESIDE_PALETTE_MAX`, nearest first, in the Rooms sidebar and Thread + Lens. The press is the thread's own
 * (`openKinBeside`: the same panes, words, toast and Undo), looked for again by the relative's key. Empty with the lab off.
 */
export const KIN_BESIDE_PALETTE_MAX = 3;
/** Names of the palette's Open beside rows start with this, then the relative's own key. */
export const KIN_BESIDE_PREFIX = "rooms.kinBesideOne:";
export const kinBesideName = (r: Pick<KinRelative, "key">): string => `${KIN_BESIDE_PREFIX}${encodeURIComponent(r.key)}`;
function besideTargets(): { entry: SbEntry; list: KinRelative[] } | null {
  const f = kinFront();
  if (!f) return null;
  const list = kinBesideOthers(f.entry, f.list).slice(0, KIN_BESIDE_PALETTE_MAX);
  return list.length ? { entry: f.entry, list } : null;
}
/** The palette's Open beside rows for what is in front (none with Kin off). commands.ts lists them. */
export function kinBesidePaletteCommands(): PaletteRow[] {
  const t = besideTargets();
  if (!t) return [];
  return t.list.map((r) => {
    const name = kinBesideName(r);
    // Round two hundred and ninety-four: the second line names the two it puts side by side, left first, in the words of the
    // row "Open 2 side by side from this thread" (`kinBesideSub`) and of the toast the press shows ("Retry plan and Back
    // pressure side by side."); it was "Something related to what is in front, in a pane beside it, with Undo".
    const pair = besideOrder(t.entry, r);
    return {
      // Round two hundred and eighty-eight: the verb, then the relative's name, then where, as "Open Old plan in Notes" and the
      // thread's own button ("Open Retry plan beside Back pressure") say it; it was "Open beside: Retry plan". Round two hundred
      // and ninety-one: one phrase for the thread's button and this row (kinBeside.ts `kinBesideWords`).
      name, title: kinBesideWords(kinName(r)), sub: pair ? kinBesideSub({ kind: "two", rel: r, rows: pair }) : kinBesideSub(null),
      keywords: ["kin", "related", "beside", "side by side", "split", "pane", "thread", ...kinName(r).toLowerCase().split(/\s+/).filter(Boolean)],
      icon: "beside", available: () => !!besideTargets()?.list.some((x) => kinBesideName(x) === name),
    };
  });
}
/** Run an Open beside row: the relative is looked for again by its key, and opened beside only while it is still offered. */
export function runKinBesideCommand(name: string): boolean {
  if (!name.startsWith(KIN_BESIDE_PREFIX)) return false;
  close();
  const t = besideTargets();
  const r = t?.list.find((x) => kinBesideName(x) === name);
  if (!t || !r) return notOffered("That is no longer related to what is in front, or can't open beside it here, so nothing changed.");
  return openKinBeside(t.entry, r);
}
/**
 * Kin, round two hundred and eighty-five: "Show the window with Durable queues" for each open tab related to the row in front
 * whose Browser view is in another of Mini's windows, when the shell can tell which window holds it (kinBeside.ts `tabAwayOf`),
 * so it is reached from the palette as the pulled thread's own window button reaches it. At most `KIN_WINDOW_PALETTE_MAX`, in
 * the thread's order, in the Rooms sidebar and Thread + Lens. Never a private relative (`tabAwayOf` reads no private or
 * redacted row), so a tab is named by its own title, as the thread names it. The press is the thread's own (`showTabWindow`):
 * that window brought forward, asked by ids only to bring the tab to the front, and said in the status line. Empty with the lab
 * off; nothing is asked of any window to list them (the windows already tell each other their views).
 */
export const KIN_WINDOW_PALETTE_MAX = 3;
/** Names of the palette's window rows start with this, then the relative's own key. */
export const KIN_WINDOW_PREFIX = "rooms.kinWindow:";
export const kinWindowName = (r: Pick<KinRelative, "key">): string => `${KIN_WINDOW_PREFIX}${encodeURIComponent(r.key)}`;
type WindowTarget = { r: KinRelative; tab: SbEntry; window: string | null };
function windowTargets(): WindowTarget[] {
  const f = kinFront();
  if (!f) return [];
  // Round two hundred and eighty-eight: a tab that a page the chat in front cited already brings forward ("Show Durable queues
  // in the window Queues", kinPagePaletteCommands) is left out here, so one act is offered once.
  const cited = citedAwayTabs();
  const out: WindowTarget[] = [];
  for (const r of nearestFirst(f.list)) {
    if (out.length >= KIN_WINDOW_PALETTE_MAX) break;
    // As the thread's window button: never a private relative, and only when the shell knows which window holds the tab.
    const away = r.private || !r.entry ? null : tabAwayOf(r.entry);
    if (away?.window && !cited.has(keyOf(away.tab))) out.push({ r, tab: away.tab, window: away.name });
  }
  return out;
}
/** The tabs in other windows that the palette's cited-page rows bring forward (round two hundred and twenty-eight), by key. */
function citedAwayTabs(): Set<string> {
  const out = new Set<string>();
  for (const e of kinPageTargets()) {
    const url = foundPageOf({ entry: e, private: false });
    const found = url ? foundPageTab(url) : null;
    if (found?.away) out.add(keyOf(found.tab));
  }
  return out;
}
/** The palette's rows for related tabs in other windows (none with Kin off). commands.ts lists them. */
export function kinWindowPaletteCommands(): PaletteRow[] {
  return windowTargets().map(({ r, window }) => {
    const name = kinWindowName(r);
    return {
      // Round two hundred and eighty-eight: the same words as a cited page's row for the same act (kinFoundPage.ts
      // `foundPageWords`), with the tab's name right after the verb; it was "Show the window with Durable queues".
      name, title: kinWindowWords(kinName(r), window),
      sub: "A related tab in another window, brought to the front",
      keywords: ["kin", "related", "window", "other window", "show", "switch", "tab", "thread", ...nameWords(kinName(r)), ...(window ? nameWords(window) : [])],
      icon: "window", available: () => windowTargets().some((x) => kinWindowName(x.r) === name),
    };
  });
}
/** Run a window row: the tab is looked for again by its key, and its window brought forward only while it is still offered. */
export function runKinWindowCommand(name: string): boolean {
  if (!name.startsWith(KIN_WINDOW_PREFIX)) return false;
  close();
  const t = windowTargets().find((x) => kinWindowName(x.r) === name);
  if (!t) return notOffered("That tab is no longer related to what is in front, or no longer in another window, so no window was shown.");
  return showTabWindow(t.tab, kinName(t.r));
}
/**
 * "Stack 3 tabs from the … thread": the sets of loose tabs that came from one another (kinLoose.tsx `looseOffersNow`), in the
 * order the loose tray lists them, in any sidebar layout. Each is left out when it is not offered, or when "Stack N tabs from
 * this thread" would gather the same tabs.
 */
export function kinLooseTargets(): LooseThread[] {
  const sets = looseOffersNow();
  if (!sets.length) return [];
  const front = kinStackTarget();
  if (!front) return sets;
  const ids = new Set(front.tabs.map((x) => x.id));
  return sets.filter((t) => !(ids.size === t.tabs.length && t.tabs.every((x) => ids.has(x.id))));
}
/** The first of them. `rooms.kinLoose` runs it, for a menu or shortcut that still sends that name; the palette lists each set by its own name. */
export function kinLooseTarget(): LooseThread | null {
  return kinLooseTargets()[0] ?? null;
}
/** Names of the palette's loose-set rows start with this, then the set's own key (its anchor's, as the tray keys it). */
export const KIN_LOOSE_PREFIX = "rooms.kinLoose:";
/** The palette name of a set: by its key, never by its place, so a press after the list changed never reaches another set. */
export const kinLooseName = (t: LooseThread) => `${KIN_LOOSE_PREFIX}${encodeURIComponent(t.id)}`;

type PaletteRow = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string };

/** The palette's rows for the loose sets now, one each in the tray's order (none with Kin off). commands.ts lists them. */
export function kinLoosePaletteCommands(): PaletteRow[] {
  const sets = kinLooseTargets();
  const labels = looseOfferLabels(sets);
  return sets.map((t, i) => {
    const name = kinLooseName(t);
    return {
      name, title: labels[i] ?? "Stack loose tabs from one thread", sub: "Loose tabs that came from one another, in one new stack, with Undo",
      keywords: ["kin", "stack", "loose", "tidy", "group", "thread", "tabs", "related"], icon: "layers",
      available: () => kinLooseTargets().some((x) => kinLooseName(x) === name),
    };
  });
}

/**
 * Run a loose set's row: the set is looked for again by its name, and stacked only while it is still offered (with the tabs
 * it gathers now). False for a name that is not one, or when that set is no longer offered.
 */
export function runKinLooseCommand(name: string): boolean {
  if (!name.startsWith(KIN_LOOSE_PREFIX)) return false;
  close();
  const t = kinLooseTargets().find((x) => kinLooseName(x) === name);
  if (!t) return notOffered("Those tabs are no longer loose together, so no stack was made.");
  void stackTabs(t);
  return true;
}
/**
 * Kin, round two hundred and seventy-six: the loose tray's "Not now" from the palette, one row per set the palette offers to
 * stack, named by the same words with "Not now: " before them, so a set can be put away without reaching the tray. The press
 * is the tray's own (kinLoose.tsx `notNowLoose`): hidden for this session, said, and a toast with Undo for ten seconds; nothing
 * is sent or stored. Names start with this, then the set's key, as the stack rows' do.
 */
export const KIN_NOT_NOW_PREFIX = "rooms.kinNotNow:";
/** The palette name of a set's Not now: by its key, never by its place. */
export const kinNotNowName = (t: LooseThread) => `${KIN_NOT_NOW_PREFIX}${encodeURIComponent(t.id)}`;

/** The palette's Not now rows, one per loose set offered now, in the tray's order (none with Kin off). commands.ts lists them. */
export function kinNotNowPaletteCommands(): PaletteRow[] {
  const sets = kinLooseTargets();
  const labels = looseOfferLabels(sets);
  return sets.map((t, i) => {
    const name = kinNotNowName(t);
    return {
      name, title: `Not now: ${labels[i] ?? "Stack loose tabs from one thread"}`, sub: "Stop offering to stack these tabs for now, with Undo",
      keywords: ["not now", "later", "dismiss", "hide", "keep loose", "loose", "stack", "tidy", "tabs", "related", "kin"], icon: "x",
      available: () => kinLooseTargets().some((x) => kinNotNowName(x) === name),
    };
  });
}
/**
 * Run a set's Not now row: the set is looked for again by its name, and put away only while it is still offered. False for a
 * name that is not one, or when that set is no longer offered (then it says so, with the lab on).
 */
export function runKinNotNowCommand(name: string): boolean {
  if (!name.startsWith(KIN_NOT_NOW_PREFIX)) return false;
  close();
  const t = kinLooseTargets().find((x) => kinNotNowName(x) === name);
  if (!t) return notOffered("Those tabs are no longer offered as a stack, so nothing changed.");
  notNowLoose(t);
  return true;
}
/**
 * Kin, round two hundred and seventy-three: the closed relatives of the row in front, reached from the palette as its pulled
 * thread's buttons reach them, so they are found by their words without pulling the thread first: "Reopen Ring buffers" for a
 * closed Browser tab the Browser may still keep (kinReopen.ts `canReopen`) and "Open Queue notes in Notes" for a note that has
 * no row now (`canOpenNote`), each in the thread's order, at most `KIN_CLOSED_PALETTE_MAX`, in the Rooms sidebar and Thread +
 * Lens. The press is the thread's own (`reopenKin`, `openKinNote`): ids only, the same words, toast and Undo. Empty with the
 * lab off, in another layout, or with no such relative; nothing is asked of any app to list them.
 */
export const KIN_CLOSED_PALETTE_MAX = 3;
/** Names of the palette's closed-tab rows start with this, then the relative's own key; closed notes' with the next. */
export const KIN_REOPEN_PREFIX = "rooms.kinReopen:";
export const KIN_CLOSED_NOTE_PREFIX = "rooms.kinClosedNote:";
type ClosedKind = "tab" | "note";
function closedTargets(kind: ClosedKind): KinRelative[] {
  const f = kinFront();
  if (!f) return [];
  // Round two hundred and eighty-eight: nearest first, so a short list keeps the closest.
  return nearestFirst(f.list).filter((r) => (kind === "tab" ? canReopen(r) : canOpenNote(r))).slice(0, KIN_CLOSED_PALETTE_MAX);
}
/** The palette name of a closed relative: by its key, never by its place, so a press after the thread changed never reaches another. */
export const kinClosedName = (r: Pick<KinRelative, "key">, kind: ClosedKind): string => `${kind === "tab" ? KIN_REOPEN_PREFIX : KIN_CLOSED_NOTE_PREFIX}${encodeURIComponent(r.key)}`;
const nameWords = (name: string): string[] => name.toLowerCase().split(/\s+/).filter(Boolean);

/** The palette's rows for the closed tabs and notes related to what is in front (none with Kin off). commands.ts lists them. */
export function kinClosedPaletteCommands(): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const r of closedTargets("tab")) {
    const name = kinClosedName(r, "tab");
    rows.push({
      name, title: kinReopenWords(kinName(r)), sub: "A closed tab related to what is in front, reopened in the background, with Undo",
      keywords: ["kin", "related", "reopen", "closed", "tab", "bring back", "restore", "thread", ...nameWords(kinName(r))],
      icon: "history", available: () => closedTargets("tab").some((x) => kinClosedName(x, "tab") === name),
    });
  }
  for (const r of closedTargets("note")) {
    const name = kinClosedName(r, "note");
    rows.push({
      name, title: foundNoteWords(kinName(r)), sub: "A note related to what is in front that is not in the sidebar now",
      keywords: ["kin", "related", "note", "notes", "closed", "open", "thread", ...nameWords(kinName(r))],
      icon: "note", available: () => closedTargets("note").some((x) => kinClosedName(x, "note") === name),
    });
  }
  return rows;
}
/**
 * Run a closed relative's row: it is looked for again by its key on the thread of what is in front now, and reopened (or opened
 * in Notes) only while it is still offered. False for a name that is not one, or a relative no longer offered.
 */
export function runKinClosedCommand(name: string): boolean {
  const kind: ClosedKind | null = name.startsWith(KIN_REOPEN_PREFIX) ? "tab" : name.startsWith(KIN_CLOSED_NOTE_PREFIX) ? "note" : null;
  if (!kind) return false;
  const r = closedTargets(kind).find((x) => kinClosedName(x, kind) === name);
  close();
  if (!r) {
    // Round two hundred and seventy-six: still on the thread of what is in front, but the Browser said it no longer keeps it
    // (asked as the palette opened, or a refused press): say so in the Browser's own words.
    const gone = kind === "tab" ? kinFront()?.list.find((x) => kinClosedName(x, "tab") === name && !x.entry && !x.private && knownNotKept(x)) : undefined;
    if (gone) return notOffered(`${kinName(gone)} is no longer in recently closed tabs, so it can't be reopened.`);
    // Round two hundred and eighty-two: still on the thread, but Notes answered, as the palette opened, that Open would not
    // find it (in Trash, or gone): say so, as Notes' own refusal would.
    const lost = kind === "note" ? kinFront()?.list.find((x) => kinClosedName(x, "note") === name && !x.entry && !x.private && knownNotThere(x)) : undefined;
    // Round two hundred and eighty-eight: and when Notes said it is in Trash, say that, and how to bring it back.
    if (lost) return notOffered(knownInTrash(lost) ? `${kinName(lost)} is in Trash in Notes, so nothing opened. Restore it in Notes to open it.` : `Notes can't find ${kinName(lost)} in this workspace now, so nothing opened.`);
    return notOffered(kind === "tab" ? "That closed tab is no longer related to what is in front, so nothing was reopened." : "That note is no longer related to what is in front, so nothing opened.");
  }
  void (kind === "tab" ? reopenKin(r, kinName(r)) : openKinNote(r, kinName(r)));
  return true;
}
/**
 * Kin, round two hundred and seventy-six: as the palette opens, ask the Browser which of the closed tabs related to what is in
 * front it still keeps (kinReopen.ts `askKinKeptAtOpen`: ids only, one question, a ready Browser frame only), so the "Reopen …"
 * rows leave out a tab it no longer keeps. Round two hundred and eighty-two: and ask Notes the same of the closed notes
 * (`askKinThereAtOpen`, its `kin:there`), so the "Open … in Notes" rows leave out a note in Trash or gone. Nothing with the lab
 * off, in another layout, or with no closed tab or note in front's thread.
 */
export function checkKinClosedTargets(): void {
  if (!labKin.peek()) return;
  const f = kinFront();
  if (!f) return;
  void askKinKeptAtOpen(f.list);
  void askKinThereAtOpen(f.list);
}
/**
 * Kin, round two hundred and twenty-two: `list` with the found row the sidebar's focus was on as the palette opened put first,
 * when it opens as `kind` (kinFoundFocus.ts `heldFoundRow`), whether or not its chat is in front; listed once.
 */
function withHeld(list: SbEntry[], live: readonly SbEntry[], kind: FoundKind): SbEntry[] {
  const h = heldFoundRow(live);
  if (!h || foundKindOf(h) !== kind) return list;
  const k = keyOf(h);
  return [h, ...list.filter((e) => keyOf(e) !== k)];
}
/** Whether a found row's link of one of `rels` names the chat in front of the focused pane ("this chat"), rather than another ("its chat"). */
function ofFrontChat(e: SbEntry, rels: readonly string[]): boolean {
  const chat = frontEntryOf(layout.value, focusedId.value, roomEntries.value, maxPanes.value as Mode);
  return !!chat && (e.from ?? []).some((l) => rels.includes(l.rel) && l.id === chat.id && (l.appId ?? e.appId) === chat.appId);
}
/**
 * Kin, round one hundred and ninety-eight: "Open Durable queues in the Browser" for each page the chat in front cited (the
 * found rows under it), in any sidebar layout, as the found row's own menu offers it. Empty with the lab off, or when what
 * is in front is not a live, non-private chat of Mini's Agent.
 */
export function kinPageTargets(): SbEntry[] {
  if (!labKin.value) return [];
  const live = roomEntries.value;
  return withHeld(foundPagesOf(frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode), live), live, "page");
}
/** Names of the palette's cited-page rows start with this, then the found row's own id. */
export const KIN_PAGE_PREFIX = "rooms.kinPage:";
/** The palette name of a cited page: by its row's id, never by its place, so a press after the list changed never opens another page. */
export const kinPageName = (e: SbEntry) => `${KIN_PAGE_PREFIX}${encodeURIComponent(e.id)}`;

/** The palette's rows for the pages the chat in front cited, one each (none with Kin off). commands.ts lists them. */
export function kinPagePaletteCommands(): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const e of kinPageTargets()) {
    const m = foundPageMenu(e);
    if (!m) continue;
    const name = kinPageName(e);
    const title = typeof e.title === "string" ? e.title.toLowerCase().split(/\s+/).filter(Boolean) : [];
    rows.push({
      name, title: m.words, sub: `A page ${ofFrontChat(e, ["found"]) ? "this" : "its"} chat cited${m.site ? `, on ${m.site}` : ""}`,
      keywords: ["kin", "related", "cited", "source", "page", "link", "found", "browser", "open", ...(m.site ? [m.site] : []), ...title],
      icon: m.away ? "window" : "globe", available: () => kinPageTargets().some((x) => kinPageName(x) === name),
    });
  }
  return rows;
}
/**
 * Run a cited page's row: the page is looked for again by its name under the chat in front now, and opened (or its open tab
 * brought forward) only while it is still offered. False for a name that is not one, or a page no longer offered.
 */
export function runKinPageCommand(name: string): boolean {
  if (!name.startsWith(KIN_PAGE_PREFIX)) return false;
  // Looked for before the palette closes, while the row its opening found in the sidebar is still held.
  const e = kinPageTargets().find((x) => kinPageName(x) === name);
  close();
  const m = e ? foundPageMenu(e) : null;
  if (!m) return notOffered(`${titleOf(name, KIN_PAGE_PREFIX) || "That page"} is no longer listed by its chat, so nothing opened.`);
  return m.open();
}
/**
 * Kin, round two hundred and four: "Open queue.ts in the Editor" for each file the chat in front made or changed (the found
 * rows under it that offer the Agent's `openFile`), in any sidebar layout, as the found row's own menu offers it. Empty with
 * the lab off, without the Editor, or when what is in front is not a live, non-private chat of Mini's Agent.
 */
export function kinFileTargets(): SbEntry[] {
  if (!labKin.value) return [];
  const live = roomEntries.value;
  return withHeld(foundFilesOf(frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode), live), live, "file");
}
/** Names of the palette's found-file rows start with this, then the found row's own id. */
export const KIN_FILE_PREFIX = "rooms.kinFile:";
/** The palette name of a found file: by its row's id, never by its place, so a press after the list changed never opens another file. */
export const kinFileName = (e: SbEntry) => `${KIN_FILE_PREFIX}${encodeURIComponent(e.id)}`;

/** The palette's rows for the files the chat in front made or changed, one each (none with Kin off). commands.ts lists them. */
export function kinFilePaletteCommands(): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const e of kinFileTargets()) {
    const m = foundFileMenu(e);
    if (!m) continue;
    const name = kinFileName(e);
    // "queue.ts" is found by "queue.ts", "queue" and "ts".
    const words = m.name.toLowerCase().split(/\s+/).filter(Boolean);
    const parts = words.flatMap((w) => w.split(/[._-]+/)).filter((w) => w.length > 1 && !words.includes(w));
    rows.push({
      name, title: m.words, sub: `A file ${ofFrontChat(e, ["made", "found"]) ? "this" : "its"} chat ${m.made ? "made" : "changed"}`,
      keywords: ["kin", "related", "file", "found", "made", "changed", "wrote", "editor", "open", "code", ...words, ...parts],
      icon: "file", available: () => kinFileTargets().some((x) => kinFileName(x) === name),
    });
  }
  return rows;
}
/**
 * Run a found file's row: the file is looked for again by its name under the chat in front now, and the Agent is asked to open
 * it only while it is still offered. False for a name that is not one, or a file no longer offered.
 */
export function runKinFileCommand(name: string): boolean {
  if (!name.startsWith(KIN_FILE_PREFIX)) return false;
  // Looked for before the palette closes, while the row its opening found in the sidebar is still held.
  const e = kinFileTargets().find((x) => kinFileName(x) === name);
  close();
  const m = e ? foundFileMenu(e) : null;
  if (!m) {
    // Round two hundred and forty-three: the Agent said, as the palette opened, that the file is gone, and its row offers it no
    // more: say so, as a press that found it gone would, rather than nothing.
    let id = "";
    try { id = decodeURIComponent(name.slice(KIN_FILE_PREFIX.length)); } catch { id = ""; }
    const row = id && foundFileGone(id) ? roomEntries.peek().find((x) => x.id === id) : undefined;
    const title = typeof row?.title === "string" ? row.title.trim() : "";
    if (title) announce(`${title} is no longer in the workspace, so nothing opened.`);
    // Round two hundred and seventy-three: any other file no longer offered says so too.
    else notOffered(`${titleOf(name, KIN_FILE_PREFIX) || "That file"} is no longer listed by its chat, so nothing opened.`);
    return false;
  }
  void m.open();
  return true;
}
/**
 * Kin, round two hundred and forty-three: as the palette opens, ask the Agent whether the files it is about to list (the chat in
 * front's, and the found row the sidebar's focus was on) are still in the workspace (kinFoundFile.ts `checkFoundFiles`), so a
 * file deleted since its run wrote it is not offered the next time. Nothing with the lab off.
 */
export function checkKinFileTargets(): void {
  if (!labKin.peek()) return;
  void checkFoundFiles(kinFileTargets());
}
/**
 * Kin, round two hundred and seven: "Open Queue plan in Notes" for each note the chat in front made or changed (the found rows under it
 * that offer the Agent's `openNote`), in any sidebar layout, as the found row's own menu offers it. Empty with the lab off,
 * without Notes, or when what is in front is not a live, non-private chat of Mini's Agent.
 */
export function kinNoteTargets(): SbEntry[] {
  if (!labKin.value) return [];
  const live = roomEntries.value;
  return withHeld(foundNotesOf(frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode), live), live, "note");
}
/** Names of the palette's found-note rows start with this, then the found row's own id. */
export const KIN_NOTE_PREFIX = "rooms.kinNote:";
/** The palette name of a found note: by its row's id, never by its place, so a press after the list changed never opens another note. */
export const kinNoteName = (e: SbEntry) => `${KIN_NOTE_PREFIX}${encodeURIComponent(e.id)}`;

/** The palette's rows for the notes the chat in front made or changed (round two hundred and ten), one each (none with Kin off). commands.ts lists them. */
export function kinNotePaletteCommands(): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const e of kinNoteTargets()) {
    const m = foundNoteMenu(e);
    if (!m) continue;
    const name = kinNoteName(e);
    const words = m.name.toLowerCase().split(/\s+/).filter(Boolean);
    rows.push({
      name, title: m.words, sub: `A note ${ofFrontChat(e, ["made", "found"]) ? "this" : "its"} chat ${m.made ? "made" : "changed"}`,
      keywords: ["kin", "related", "note", "notes", "found", "made", "changed", "wrote", "open", ...words],
      icon: "note", available: () => kinNoteTargets().some((x) => kinNoteName(x) === name),
    });
  }
  return rows;
}
/**
 * Run a found note's row: the note is looked for again by its name under the chat in front now, and the Agent is asked to open
 * it only while it is still offered. False for a name that is not one, or a note no longer offered.
 */
export function runKinNoteCommand(name: string): boolean {
  if (!name.startsWith(KIN_NOTE_PREFIX)) return false;
  // Looked for before the palette closes, while the row its opening found in the sidebar is still held.
  const e = kinNoteTargets().find((x) => kinNoteName(x) === name);
  close();
  const m = e ? foundNoteMenu(e) : null;
  if (!m) return notOffered(`${titleOf(name, KIN_NOTE_PREFIX) || "That note"} is no longer listed by its chat, so nothing opened.`);
  void m.open();
  return true;
}
/**
 * Kin, round two hundred and twenty-two: the palette name of the open action of the found row the sidebar's focus was on as the
 * palette opened (a cited page, a file or a note), while the palette lists it; null with the lab off or none held. The palette
 * leads with that row while nothing is typed (Palette.tsx, "From the sidebar").
 */
export function kinFocusName(): string | null {
  if (!labKin.value) return null;
  const h = heldFoundRow(roomEntries.value);
  const kind = h ? foundKindOf(h) : null;
  if (!h || !kind) return null;
  const k = keyOf(h);
  const [targets, nameOf] = kind === "page" ? [kinPageTargets, kinPageName] : kind === "file" ? [kinFileTargets, kinFileName] : [kinNoteTargets, kinNoteName];
  return targets().some((e) => keyOf(e) === k) ? nameOf(h) : null;
}
/**
 * Kin, round two hundred and fifty-two: the chat of Mini's Agent that the row in front of the focused pane came from (a tab its
 * run found, a note or file its run made, a shell its run started), in any sidebar layout, as that row's own menu offers it.
 * Null with the lab off, without the Agent, or when what is in front is not such a row (kinFoundChat.ts `foundChatOf`).
 */
export function kinChatTarget(): { entry: SbEntry; chat: FoundChat } | null {
  if (!labKin.value) return null;
  const live = roomEntries.value;
  const front = frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode);
  const chat = front ? foundChatOf(front, live) : null;
  return front && chat ? { entry: front, chat } : null;
}
/** Search words for the chat's palette row: what it does, and the chat's own name. */
function kinChatKeywords(): string[] {
  const name = kinChatTarget()?.chat.name ?? "";
  return ["kin", "related", "chat", "agent", "conversation", "came from", "where", "found", "made", "started", "back", ...name.toLowerCase().split(/\s+/).filter(Boolean)];
}
/** Run the chat's palette row: the chat is looked for again from what is in front now, and opened only while it still is one. */
function openKinChatNow(): void {
  const t = kinChatTarget();
  close();
  if (t) void openFoundChat(t.entry, roomEntries.peek());
  else notOffered("What is in front no longer comes from a chat listed here, so nothing opened.");
}
/**
 * Kin, round two hundred and seventy-six: the pulled thread's "Show all N" and "Show fewer" from the palette, while a thread is
 * shown in the Rooms sidebar or Thread + Lens and is longer than its capped list: whether it lists all of it now, and how many
 * it has in all. Null with the lab off, in another layout, with no thread shown, or when the capped list is the whole thread.
 */
export function kinAllTarget(): { all: boolean; whole: number } | null {
  if (!labKin.value || !kinLayout()) return null;
  const key = kinShown.value;
  if (key === null) return null;
  const listed = kinThreadListed(kinGraph(roomLayoutEntries.value, roomsState.value.rooms, hiddenKinKeys.value), key, kinShowsAll(key));
  return listed.longer && listed.list.length ? { all: listed.all, whole: listed.whole } : null;
}
/** Run "Show all" (`all`) or "Show fewer": the thread's own button's press (`setKinAll`), which says what is listed now. */
function setKinAllNow(all: boolean): void {
  close();
  const t = kinAllTarget();
  if (!t) { notOffered("No related thread with more to list is shown in the sidebar."); return; }
  if (t.all === all) { notOffered(all ? "The whole thread is already listed in the sidebar." : "Only the nearest related are already listed in the sidebar."); return; }
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  setKinAll(all);
}

/** "Show what is related to this": the sidebar comes into view (as a sheet when it is hidden) and the row's thread is listed. */
function showKinForFront() {
  close();
  const k = kinTarget();
  if (!k) { notOffered("Nothing related to what is in front to show here."); return; }
  if (kinShown.peek() === k) { notOffered("What is related to this is already shown in the sidebar."); return; }
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  toggleKin(k);
}

export const ROOMS_COMMANDS: Record<string, () => void> = {
  "rooms.save": () => { close(); if (sidebarLayout.value !== "rooms") setSidebarLayout("rooms", "window"); saveAsRoom(); },
  "rooms.next": () => { close(); stepRoom(1); },
  "rooms.previous": () => { close(); stepRoom(-1); },
  "rooms.leave": () => { close(); leaveRoom(); },
  "rooms.share": () => { close(); const r = currentRoom.peek(); if (r) shareRoom(r.id); },
  "rooms.use": () => { close(); setSidebarLayout("rooms", "window"); },
  "rooms.classic": () => { close(); setSidebarLayout("thread", "window"); },
  "rooms.kin": showKinForFront,
  "rooms.kinHide": () => { close(); hideKin(); },
  "rooms.kinAll": () => { setKinAllNow(true); },
  "rooms.kinFewer": () => { setKinAllNow(false); },
  "rooms.kinBeside": openKinBesideNow,
  "rooms.kinChat": openKinChatNow,
  "rooms.kinStack": () => { close(); const p = kinStackTarget(); if (p) void stackTabs(p); else notOffered("No tabs related to what is in front can be stacked here."); },
  "rooms.kinLoose": () => { close(); const t = kinLooseTarget(); if (t) void stackTabs(t); else notOffered("No loose tabs from one thread to stack here."); },
  // Rooms that drift (labs.drift): the Room list's order, kept on this device.
  // Flow TAB-18: every room's tabs in one list, newest first (the sidebar comes into view as a sheet when hidden), or rooms again.
  "rooms.allTabs": () => { close(); if (!sidebarShown.peek()) sidebarSheet.value = true; setRoomsFlat(true); },
  "rooms.showRooms": () => { close(); setRoomsFlat(false); },
  "rooms.orderPull": () => { close(); setDriftSort("pull"); },
  "rooms.orderRecent": () => { close(); setDriftSort("recent"); },
};

export const ROOMS_PALETTE_COMMANDS: PaletteRow[] = [
  { name: "rooms.save", title: "Save as room", sub: "Keep the panes on screen as a room you can come back to in one click", keywords: ["room", "rooms", "save", "split", "arrangement", "panes", "space", "scene"], icon: "plus", available: () => hasPanes() },
  { name: "rooms.next", title: "Next room", sub: "Put the next room's panes on screen", keywords: ["room", "rooms", "next", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.previous", title: "Previous room", sub: "Put the previous room's panes on screen", keywords: ["room", "rooms", "previous", "back", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.leave", title: "Leave this room", sub: "Keep the panes on screen without a room", keywords: ["room", "rooms", "leave", "loose"], icon: "columns", available: () => !!currentRoom.value },
  { name: "rooms.share", title: "Share this room…", sub: "Send how its panes are set out to someone. Its tabs, chats and files stay here", keywords: ["room", "rooms", "share", "send", "layout", "team"], icon: "send", available: () => !!currentRoom.value && canShareRoom() },
  { name: "rooms.use", title: "Show Rooms in the sidebar", sub: "Your pane arrangements as tiny screens", keywords: ["room", "rooms", "sidebar", "layout", "spaces"], icon: "columns", available: () => sidebarLayout.value !== "rooms" },
  { name: "rooms.classic", title: "Back to Classic sidebar", sub: "Thread + Lens: today's stacks on a timeline", keywords: ["classic", "thread", "lens", "sidebar", "layout", "rooms"], icon: "branch", available: () => sidebarLayout.value === "rooms" },
  // Round two hundred and seventy-three: "Kin" is our name for the lab, so the titles say what they do; it stays a search word.
  { name: "rooms.kin", title: "Show what is related to this", sub: "Where what is in front came from and what came from it, in the sidebar", keywords: ["kin", "thread", "related", "related tabs", "show related", "opened from", "where", "came from", "provenance", "tab", "rooms"], icon: "branch", available: () => { const k = kinTarget(); return !!k && kinShown.value !== k; } },
  { name: "rooms.kinHide", title: "Hide related", sub: "Show all tabs in the sidebar again", keywords: ["kin", "thread", "related", "related tabs", "hide", "done", "all tabs"], icon: "branch", available: () => labKin.value && kinLayout() && kinShown.value !== null },
  { name: "rooms.kinAll", get title() { const t = kinAllTarget(); return t ? `Show all ${t.whole} related on this thread` : "Show all related on this thread"; }, sub: "List the whole thread in the sidebar, not only the nearest", keywords: ["kin", "related", "thread", "show all", "all", "more", "whole", "expand", "list"], icon: "branch", available: () => kinAllTarget()?.all === false },
  { name: "rooms.kinFewer", title: "Show fewer related on this thread", sub: "List only the nearest related in the sidebar again", keywords: ["kin", "related", "thread", "show fewer", "fewer", "less", "collapse", "list"], icon: "branch", available: () => kinAllTarget()?.all === true },
  { name: "rooms.kinStack", get title() { const p = kinStackTarget(); return p ? kinStackTitle(p) : "Stack tabs from this thread"; }, sub: "The tab in front with the tabs it came from and opened, in one new stack, with Undo", keywords: ["kin", "stack", "group", "thread", "related", "tidy", "tabs", "rooms"], icon: "layers", available: () => kinStackTarget() !== null },
  { name: "rooms.kinBeside", get title() { return kinBesideTitle(kinBesideTarget()); }, get sub() { return kinBesideSub(kinBesideTarget()); }, keywords: ["kin", "related", "side by side", "beside", "split", "panes", "thread", "chat", "note", "terminal", "rooms"], icon: "beside", available: () => kinBesideTarget() !== null },
  { name: "rooms.kinChat", get title() { return kinChatTarget()?.chat.title ?? "Open the chat this came from"; }, get sub() { const t = kinChatTarget(); return t ? `${t.chat.name}, in the Agent` : "The Agent chat whose run found, made or started what is in front"; }, get keywords() { return kinChatKeywords(); }, icon: "agent", available: () => kinChatTarget() !== null },
  { name: "rooms.allTabs", title: "All tabs of every room", sub: "Every room's tabs in one list in the sidebar, newest first", keywords: ["all tabs", "every tab", "flatten", "flat", "rooms", "list", "newest"], icon: "list", available: () => sidebarLayout.value === "rooms" && rooms.value.length > 0 && !roomsFlat.value },
  { name: "rooms.showRooms", title: "Show rooms again", sub: "Back from all tabs to the rooms in the sidebar", keywords: ["rooms", "back", "all tabs", "unflatten"], icon: "columns", available: () => sidebarLayout.value === "rooms" && roomsFlat.value },
  { name: "rooms.orderPull", title: "Order rooms by pull", sub: "Rooms that need you, or that you keep coming back to, first; each moved row says why", keywords: ["room", "rooms", "order", "sort", "pull", "drift", "needs me", "waiting", "why here"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value !== "pull" },
  { name: "rooms.orderRecent", title: "Order rooms by recency", sub: "The Room list back in the order you last visited them", keywords: ["room", "rooms", "order", "sort", "recency", "recent", "drift", "back"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value === "pull" },
];
/**
 * Kin, round two hundred and eighty-eight: every palette row that acts on one related thing of what is in front ("Reopen Lunch
 * menu", "Open Old plan in Notes", "Open Retry plan beside this", "Show Durable queues in the window Queues"), in one list,
 * nearest relative first (rather than all of one kind, then the next), as commands.ts lists them. `found` are the palette's
 * rows for what the chat in front cited or made (pages, files, notes): a closed note that one of those rows already opens
 * ("Open Queue plan in Notes" for the note that chat made, kept by a room after it left the sidebar) is left out, so the
 * person never meets two rows for one act. Round two hundred and ninety-one: that is matched by who the rows are, not by their
 * words (`madeTwins`), so a different note with the same title keeps its row. Empty with the lab off.
 */
export function kinRelativePaletteCommands(found: readonly Pick<PaletteRow, "name">[] = []): PaletteRow[] {
  const rows = [...kinClosedPaletteCommands(), ...kinBesidePaletteCommands(), ...kinWindowPaletteCommands()];
  if (!rows.length) return rows;
  const f = kinFront();
  if (!f) return rows;
  const twins = madeTwins(f, found);
  const kept = twins.size ? rows.filter((r) => !(r.name.startsWith(KIN_CLOSED_NOTE_PREFIX) && twins.has(keyIn(r.name, KIN_CLOSED_NOTE_PREFIX)))) : rows;
  if (kept.length < 2) return kept;
  const rank = new Map(nearestFirst(f.list).map((r, i) => [r.key, i] as const));
  const at = (name: string): number => {
    const p = KIN_ONE_PREFIXES().find((x) => name.startsWith(x));
    return rank.get(p ? keyIn(name, p) : "") ?? Number.MAX_SAFE_INTEGER;
  };
  return kept.map((r, i) => ({ r, i, n: at(r.name) })).sort((x, y) => x.n - y.n || x.i - y.i).map(({ r }) => r);
}
/** The key or id a palette row's name carries after `prefix`, or "" when it is not one or cannot be read. */
function keyIn(name: string, prefix: string): string {
  if (!name.startsWith(prefix)) return "";
  try { return decodeURIComponent(name.slice(prefix.length)); } catch { return ""; }
}
/**
 * Kin, round two hundred and ninety-one: the closed notes on the thread of what is in front (`f`) that a found note's palette
 * row (`found`, kinNotePaletteCommands) already opens, by their relatives' keys. Round two hundred and eighty-eight dropped a
 * closed note's row whenever any found row read the same, so two different notes of one title showed one row. Now a pair is
 * made only by who the rows are, inside the shell: the found row is one the chat in front lists itself (its own `found:` row,
 * named in the palette by its id) whose `made` link names that chat, and the closed note is a Notes note (its key) whose own
 * `made` link, as Notes published it and a room kept it, names that very chat, one step away. Each found row stands for one
 * note, so it pairs with at most one closed note, nearest first. The Agent's row never carries its note's id (ids stay with the
 * Agent), so among the notes this one chat made, the name both rows give the note says which is which; a note the chat did not
 * make, or a second note of the same name with no found row of its own, keeps its row. Nothing is asked, kept or sent.
 */
function madeTwins(f: { list: KinRelative[] }, found: readonly Pick<PaletteRow, "name">[]): Set<string> {
  const twins = new Set<string>();
  const made = nearestFirst(f.list).filter((r) => r.dir === "to" && r.rel === "made" && (r.depth ?? 1) === 1 && canOpenNote(r));
  if (!made.length) return twins;
  const targets = kinNoteTargets();
  for (const row of found) {
    const id = keyIn(row.name, KIN_NOTE_PREFIX);
    const e = id ? targets.find((x) => x.id === id) : undefined;
    const m = e && ofFrontChat(e, ["made"]) ? foundNoteMenu(e) : null;
    if (!m) continue;
    const twin = made.find((r) => !twins.has(r.key) && kinName(r) === m.name);
    if (twin) twins.add(twin.key);
  }
  return twins;
}
/** The names of palette rows that act on one related thing: a cited page, a made file or note, and the relatives above. */
const KIN_ONE_PREFIXES = (): readonly string[] => [KIN_PAGE_PREFIX, KIN_FILE_PREFIX, KIN_NOTE_PREFIX, KIN_REOPEN_PREFIX, KIN_CLOSED_NOTE_PREFIX, KIN_BESIDE_PREFIX, KIN_WINDOW_PREFIX];
export const isKinOneRow = (name: string): boolean => KIN_ONE_PREFIXES().some((p) => name.startsWith(p));
/**
 * Kin, round two hundred and eighty-eight: how many rows that act on one related thing the palette shows at once. With a rich
 * thread (closed tabs and notes, tabs here and in other windows, the chat's pages) and a word like "related", every one of them
 * matched, a dozen or more beside the thread's own rows, past SIMPLE_FIRST's budget of about ten for a menu. The palette keeps
 * the first four of them as it ranks them (so a relative's own name, typed, still finds it first, however far it is), and the
 * rest are one press away on "Show what is related to this", which lists the whole thread in the sidebar with its buttons.
 */
export const KIN_ONE_PALETTE_SHOWN = 4;
/** The palette's ranked rows with only the first `KIN_ONE_PALETTE_SHOWN` single-relative Kin rows kept; as it was with the lab off. */
export function kinOneRowsCapped<T extends { id: string }>(items: T[], max = KIN_ONE_PALETTE_SHOWN): T[] {
  if (!labKin.peek()) return items;
  let n = 0;
  const out = items.filter((i) => !i.id.startsWith("command:") || !isKinOneRow(i.id.slice("command:".length)) || ++n <= max);
  return n > max ? out : items;
}
