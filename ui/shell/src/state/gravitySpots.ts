// Gravity, with Pins as places (lab `labs.gravity`; design hub sidebar.html#places: a place is a tile with a small page and the
// spot marked on it). The Browser keeps each spot on this device and publishes nothing of it in the sidebar entry; while the lab
// is on it tells the shell, in memory only, roughly how far down its page each kept spot is (`gravity.spots`,
// state/gravitySpotsMsg.ts). The Places section draws that as a small page with a mark (frame/sidebar/Places.tsx). It only shows:
// nothing is stored, sent on or acted on, and turning the lab off forgets it all (frame/gravityBrowser.ts).
import { signal } from "@preact/signals";
import type { Place } from "./places";
import { markKey, type PlaceMark } from "./gravitySpotsMsg";

/** The Browser, whose pinned tabs are places with a spot on their page (its manifest id). */
export const SPOTS_APP = "dev.mini.browser";

// The Editor and the Reader tell the shell the same for their pinned files and PDFs (apps/editor/src/placeMarks.ts,
// apps/reader/src/placeMarks.ts: how far down the file the spot's line is, or how far through the PDF its page is), so the
// Places section draws the same small page beside them. Their rows are `item` rows, and their marks are kept apart from the
// Browser's (`appMarkKey`), so one app's newest word never replaces another's.
/** The Editor (its manifest id). */
export const SPOTS_EDITOR_APP = "dev.mini.editor";
/** The Reader (its manifest id). */
export const SPOTS_READER_APP = "dev.mini.reader";
// Notes tells the shell the same for its pinned notes (apps/notes/src/placeMarks.ts: how far down the note the line its kept
// spot is found on is), so a pinned note gets the same small page: the hub's "works for Notes (a heading) ... the same way".
/** Notes (its manifest id). */
export const SPOTS_NOTES_APP = "dev.mini.notes";
/** The apps whose pinned items (not tabs) the shell reads spots for. */
export const SPOTS_ITEM_APPS: readonly string[] = [SPOTS_EDITOR_APP, SPOTS_READER_APP, SPOTS_NOTES_APP];
// The Agent tells the shell the same for its pinned chats (apps/agent/src/core/placeMarks.ts: how far through the chat the kept
// message is), so a pinned chat gets the same small page. Its rows are `chat` rows.
/** The Agent (its manifest id). */
export const SPOTS_AGENT_APP = "dev.mini.agent";
/** Every app whose `gravity.spots` the shell reads. */
export const SPOTS_APPS: readonly string[] = [SPOTS_APP, ...SPOTS_ITEM_APPS, SPOTS_AGENT_APP];

/** The key a mark is kept under: the Browser's as `markKey` gives it, another app's led by its id (row ids hold no control characters). */
export const appMarkKey = (appId: string, row: string, place: string | null): string =>
  appId === SPOTS_APP ? markKey(row, place) : `${appId}\u001e${markKey(row, place)}`;

/** Which app a kept mark came from, by its key. */
const appOfKey = (k: string): string => {
  const i = k.indexOf("\u001e");
  return i < 0 ? SPOTS_APP : k.slice(0, i);
};

/** How far down its page each kept spot is, by `appMarkKey`. Memory only; each app's newest word replaces its last. */
export const placeMarks = signal<ReadonlyMap<string, number>>(new Map());

/** An app (the Browser unless named) said where its kept spots are: its marks replace that app's, and only that app's. */
export function setPlaceMarks(marks: readonly PlaceMark[], appId: string = SPOTS_APP): void {
  if (!SPOTS_APPS.includes(appId)) return;
  const cur = placeMarks.peek();
  const next = new Map<string, number>();
  for (const [k, v] of cur) if (appOfKey(k) !== appId) next.set(k, v);
  for (const m of marks) next.set(appMarkKey(appId, m.row, m.place), m.at);
  if (next.size === cur.size && [...next].every(([k, v]) => cur.get(k) === v)) return;
  placeMarks.value = next;
}

/** Forget every mark (the lab went off, or a test starts over). */
export function clearPlaceMarks(): void {
  if (placeMarks.peek().size) placeMarks.value = new Map();
}

/**
 * How far down its page a place's spot is, 0 to 1, or null when the shell does not know: only for a Browser tab's place, or an
 * Editor file's, Reader PDF's, pinned note's or pinned Agent chat's, with a kept spot that has not moved, and only what that app
 * said for that very place.
 */
export function markOf(p: Pick<Place, "entry" | "more" | "spot" | "moved" | "away">, marks: ReadonlyMap<string, number> = placeMarks.value): number | null {
  const e = p.entry;
  if (e.private || e.redacted || p.moved) return null;
  const rowFits = e.appId === SPOTS_APP ? e.kind === "tab" : e.appId === SPOTS_AGENT_APP ? e.kind === "chat" : SPOTS_ITEM_APPS.includes(e.appId) && e.kind === "item";
  if (!rowFits) return null;
  // The first place keeps a spot when its row offers "Back to where you were", or while a tab is away from its page (the spot stays).
  if (!p.more && !p.spot && !p.away) return null;
  return marks.get(appMarkKey(e.appId, e.id, p.more)) ?? null;
}

/** Where on the page, in words, as the Browser names another place on a page (apps/browser/src/core/place.ts `whereOnPage`). */
export function whereOnPage(at: number): string {
  if (at < 0.1) return "near the top";
  if (at < 0.35) return "a third of the way down";
  if (at < 0.6) return "halfway down";
  if (at < 0.8) return "further down";
  return "near the end";
}
