// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): "float back the moment something you are doing makes them
// relevant", with the hub's own event, "you open ADMP audit design, and Elasticsearch bulk API is cited in it". A note open in
// Notes is not a sidebar row (only pinned notes are), so the related-tabs offer could not see it. Now Notes tells the shell,
// for the note open in its pane, only what can match a tab (apps/notes/src/gravityFront.ts): the pages its web links point
// to (origin and path, never a query, a fragment or the note's words), the Browser tab it was saved from (an id), its own id
// and its title. While that Notes pane is the focused one, sunk tabs related to the note are offered back with the reason
// ("cited in ADMP audit design", "saved to ADMP audit design", "opened from ADMP audit design"), and only the person's
// "Bring back" moves them, with Undo (Thread.tsx `bringBack`). Kept in memory only, per Notes frame, and dropped when the lab
// goes off. Nothing here moves a tab, opens anything or reaches the Agent.
//
// A note beside you (the hub's "Open app & split panes"): research is often a note in one pane and the Browser in the other,
// with the Browser focused, so the note on screen counted only once its pane had the focus. Now a note open in a Notes pane
// that is on screen but not focused (a visible column, the dock or the sidebar panel) is a reason too, after the row in front:
// "… is related to ADMP audit design, which is open in another pane." The same Bring back with Undo and the same Not now per
// note; a Notes pane scrolled out of the split, or one that told the shell nothing, offers nothing.
import { signal } from "@preact/signals";
import { columnSlots, type ShellLayout } from "./layout";
import { FRONT_MAX_PAGES, FRONT_NOTES_APP, type FrontNote } from "./gravityFrontMsg";
import { RESURFACE_MAX, pageKey, type Resurface, type ResurfaceRow } from "./gravityResurface";
import { isPrivate as rowPrivate } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

export { FRONT_NOTES_APP, type FrontNote };

/** The Browser app, whose tab a note can be saved from (Kin's `source`). */
export const FRONT_BROWSER_APP = "dev.mini.browser";

/** Pages as `pageKey` writes them (so they compare with a tab's address), each once, at most `FRONT_MAX_PAGES`. */
function normalised(n: FrontNote): FrontNote {
  const pages: string[] = [];
  for (const p of n.pages) {
    const k = pageKey(p);
    if (k && !pages.includes(k)) pages.push(k);
    if (pages.length >= FRONT_MAX_PAGES) break;
  }
  return { ...n, pages };
}

/** The note open in each Notes pane, by the pane's item id. Memory only. */
export const frontNotes = signal<ReadonlyMap<string, FrontNote>>(new Map());

/** Notes said what is open in pane `itemId` (null: nothing to relate). */
export function noteFront(itemId: string, raw: FrontNote | null): void {
  const note = raw && normalised(raw);
  const cur = frontNotes.peek();
  if (!note && !cur.has(itemId)) return;
  const next = new Map(cur);
  if (note) next.set(itemId, note); else next.delete(itemId);
  frontNotes.value = next;
}

/** Forget every pane's note (the lab went off, or a test starts over). */
export function clearFrontNotes(): void {
  if (frontNotes.peek().size) frontNotes.value = new Map();
}

/** The note in front: the one open in the focused pane, when that pane is Notes and told the shell. */
export function noteInFront(focused: { id: string; appId: string } | null | undefined, notes: ReadonlyMap<string, FrontNote> = frontNotes.value): FrontNote | null {
  if (!focused || focused.appId !== FRONT_NOTES_APP) return null;
  return notes.get(focused.id) ?? null;
}

/**
 * The sunk tabs related to the note in front, with why, or null when there are none. Saved from first (the tab the note was
 * captured from), then opened from (a link followed in the note, Kin's `opened`), then cited (a page its links point to, in
 * the note's order). Never a private or redacted tab; at most `RESURFACE_MAX`. Pure.
 */
export function resurfaceOfNote(note: FrontNote | null, sunk: readonly SbEntry[], isPrivate: (e: SbEntry) => boolean = rowPrivate): Resurface | null {
  if (!note || !sunk.length) return null;
  const about = note.title;
  const candidates = sunk.filter((e) => e.kind === "tab" && !e.redacted && !rowPrivate(e) && !isPrivate(e));
  if (!candidates.length) return null;
  const rows: ResurfaceRow[] = [];
  const taken = new Set<string>();
  const take = (e: SbEntry, why: string) => {
    const k = keyOf(e);
    if (taken.has(k)) return;
    taken.add(k);
    rows.push({ entry: e, why });
  };
  for (const id of note.tabs) {
    const e = candidates.find((c) => c.appId === FRONT_BROWSER_APP && c.id === id);
    if (e) take(e, `saved to ${about}`);
  }
  for (const e of candidates) {
    if (e.from?.some((l) => l.rel === "opened" && l.id === note.id && l.appId === FRONT_NOTES_APP)) take(e, `opened from ${about}`);
  }
  for (const p of note.pages) {
    for (const e of candidates) if (pageKey(e.url) === p) take(e, `cited in ${about}`);
  }
  if (!rows.length) return null;
  const shown = rows.slice(0, RESURFACE_MAX);
  return { focus: null, about, rows: shown, id: [`${FRONT_NOTES_APP}\u001f${note.id}`, ...shown.map((r) => keyOf(r.entry)).sort()].join("\u001f") };
}

/** What the offer adds when its note is open on screen but not in the focused pane. */
export const BESIDE_WHEN = "which is open in another pane";

/**
 * The notes open on screen beside the focused pane: each visible Notes column from left to right, then the dock, then the
 * sidebar panel. Never the focused pane (`noteInFront` reads that one), a column the split does not show, or a pane that told
 * the shell nothing. Pure on its arguments.
 */
export function notesBeside(l: ShellLayout, focusedItemId: string | null | undefined, notes: ReadonlyMap<string, FrontNote> = frontNotes.value): FrontNote[] {
  if (!notes.size) return [];
  const shown = [
    ...columnSlots(l, l.mode),
    l.items.find((i) => i.slot === "dock"),
    l.items.find((i) => i.slot === "sidebar-panel"),
  ];
  const out: FrontNote[] = [];
  for (const it of shown) {
    if (!it || it.id === focusedItemId || it.appId !== FRONT_NOTES_APP) continue;
    const n = notes.get(it.id);
    if (n && !out.some((o) => o.id === n.id)) out.push(n);
  }
  return out;
}

/** The first note beside the focused pane that makes sunk tabs relevant, said as open in another pane; null when none does. Pure. */
export function resurfaceOfNotesBeside(beside: readonly FrontNote[], sunk: readonly SbEntry[], isPrivate: (e: SbEntry) => boolean = rowPrivate): Resurface | null {
  for (const n of beside) {
    const r = resurfaceOfNote(n, sunk, isPrivate);
    if (r) return { ...r, when: BESIDE_WHEN };
  }
  return null;
}
