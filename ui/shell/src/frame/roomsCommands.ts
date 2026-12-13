// Rooms in the palette (ROOMS-SPEC.md 4.8): palette-only in v1, no new chords. Spread into frame/commands.ts.
import type { Mode } from "../state/layout";
import { driftShown, driftSortPref, setDriftSort } from "../state/driftStore";
import { labKin } from "../state/labs";
import type { LooseThread } from "../state/kinLoose";
import type { KinStackPlan } from "../state/kinStack";
import { frontEntryOf, kinGraph, kinThreadListed, type KinRelative } from "../state/rooms";
import { currentRoom, hideKin, kinShowsAll, kinShown, leaveRoom, roomEntries, rooms, roomsFlat, roomsState, saveAsRoom, setRoomsFlat, stepRoom, toggleKin } from "../state/roomsStore";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { looseOfferLabels, looseOffersNow } from "./sidebar/kinLoose";
import { stackLabel, stackPlanFor, stackTabs } from "./sidebar/kinStack";
import { awayWindowName, awayWords, kinBesidePlan, openKinBesidePlan, stayWords, type KinBesidePlan } from "./sidebar/kinBeside";
import { foundPageMenu, foundPagesOf } from "./sidebar/kinFoundPage";
import { checkFoundFiles, foundFileGone, foundFileMenu, foundFilesOf } from "./sidebar/kinFoundFile";
import { foundNoteMenu, foundNotesOf } from "./sidebar/kinFoundNote";
import { foundChatOf, openFoundChat, type FoundChat } from "./sidebar/kinFoundChat";
import { foundKindOf, heldFoundRow, type FoundKind } from "./sidebar/kinFoundFocus";
import { threeNames } from "../state/kinThree";
import { announce } from "../state/announce";
import { focusedId, layout, maxPanes, paletteOpen, sidebarSheet, sidebarShown } from "../state/store";

const hasPanes = () => layout.value.items.some((i) => i.slot === "pane" || i.slot === "dock");
const close = () => { paletteOpen.value = false; };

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
  const list = kinThreadListed(kinGraph(live, roomsState.value.rooms), key, kinShowsAll(key)).list;
  return list.length ? { key, entry: front, list } : null;
}
export function kinTarget(): string | null {
  return kinFront()?.key ?? null;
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
export const kinBesideTitle = (p: KinBesidePlan | null): string => (p ? `Open ${p.rows.length} side by side from this thread` : "Open this thread side by side");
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
  if (!t) return false;
  void stackTabs(t);
  return true;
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
  return m ? m.open() : false;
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
  if (!m) return false;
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
}
/** "Show kin for this tab": the sidebar comes into view (as a sheet when it is hidden) and the row's thread is listed. */
function showKinForFront() {
  close();
  const k = kinTarget();
  if (!k || kinShown.peek() === k) return;
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  toggleKin(k);
}

export const ROOMS_COMMANDS: Record<string, () => void> = {
  "rooms.save": () => { close(); if (sidebarLayout.value !== "rooms") setSidebarLayout("rooms", "window"); saveAsRoom(); },
  "rooms.next": () => { close(); stepRoom(1); },
  "rooms.previous": () => { close(); stepRoom(-1); },
  "rooms.leave": () => { close(); leaveRoom(); },
  "rooms.use": () => { close(); setSidebarLayout("rooms", "window"); },
  "rooms.classic": () => { close(); setSidebarLayout("thread", "window"); },
  "rooms.kin": showKinForFront,
  "rooms.kinHide": () => { close(); hideKin(); },
  "rooms.kinBeside": openKinBesideNow,
  "rooms.kinChat": openKinChatNow,
  "rooms.kinStack": () => { close(); const p = kinStackTarget(); if (p) void stackTabs(p); },
  "rooms.kinLoose": () => { close(); const t = kinLooseTarget(); if (t) void stackTabs(t); },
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
  { name: "rooms.use", title: "Show Rooms in the sidebar", sub: "Your pane arrangements as tiny screens", keywords: ["room", "rooms", "sidebar", "layout", "spaces"], icon: "columns", available: () => sidebarLayout.value !== "rooms" },
  { name: "rooms.classic", title: "Back to Classic sidebar", sub: "Thread + Lens: today's stacks on a timeline", keywords: ["classic", "thread", "lens", "sidebar", "layout", "rooms"], icon: "branch", available: () => sidebarLayout.value === "rooms" },
  { name: "rooms.kin", title: "Show kin for this tab", sub: "Where the tab in front came from and what was opened from it, in the sidebar", keywords: ["kin", "thread", "related", "opened from", "where", "came from", "provenance", "tab", "rooms"], icon: "branch", available: () => { const k = kinTarget(); return !!k && kinShown.value !== k; } },
  { name: "rooms.kinHide", title: "Hide kin", sub: "Show all tabs in the sidebar again", keywords: ["kin", "thread", "related", "hide", "done", "all tabs"], icon: "branch", available: () => labKin.value && kinLayout() && kinShown.value !== null },
  { name: "rooms.kinStack", get title() { const p = kinStackTarget(); return p ? `${stackLabel(p)} from this thread` : "Stack tabs from this thread"; }, sub: "The tab in front with the tabs it came from and opened, in one new stack, with Undo", keywords: ["kin", "stack", "group", "thread", "related", "tidy", "tabs", "rooms"], icon: "layers", available: () => kinStackTarget() !== null },
  { name: "rooms.kinBeside", get title() { return kinBesideTitle(kinBesideTarget()); }, get sub() { return kinBesideSub(kinBesideTarget()); }, keywords: ["kin", "related", "side by side", "beside", "split", "panes", "thread", "chat", "note", "terminal", "rooms"], icon: "beside", available: () => kinBesideTarget() !== null },
  { name: "rooms.kinChat", get title() { return kinChatTarget()?.chat.title ?? "Open the chat this came from"; }, get sub() { const t = kinChatTarget(); return t ? `${t.chat.name}, in the Agent` : "The Agent chat whose run found, made or started what is in front"; }, get keywords() { return kinChatKeywords(); }, icon: "agent", available: () => kinChatTarget() !== null },
  { name: "rooms.allTabs", title: "All tabs of every room", sub: "Every room's tabs in one list in the sidebar, newest first", keywords: ["all tabs", "every tab", "flatten", "flat", "rooms", "list", "newest"], icon: "list", available: () => sidebarLayout.value === "rooms" && rooms.value.length > 0 && !roomsFlat.value },
  { name: "rooms.showRooms", title: "Show rooms again", sub: "Back from all tabs to the rooms in the sidebar", keywords: ["rooms", "back", "all tabs", "unflatten"], icon: "columns", available: () => sidebarLayout.value === "rooms" && roomsFlat.value },
  { name: "rooms.orderPull", title: "Order rooms by pull", sub: "Rooms that need you, or that you keep coming back to, first; each moved row says why", keywords: ["room", "rooms", "order", "sort", "pull", "drift", "needs me", "waiting", "why here"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value !== "pull" },
  { name: "rooms.orderRecent", title: "Order rooms by recency", sub: "The Room list back in the order you last visited them", keywords: ["room", "rooms", "order", "sort", "recency", "recent", "drift", "back"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value === "pull" },
];
