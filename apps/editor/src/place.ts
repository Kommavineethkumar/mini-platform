// Pins as places in the Editor (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"; Notes did it
// first in apps/notes/src/place.ts). A file the person pins in the Editor is a place: it is published to Mini's sidebar as an
// `item` row with the same action ids as a pinned note or tab (CONTRACT § 3.4), and keeps a spot, where the person was in it,
// as a line and column plus a few words before and after. Going back looks for those words, the occurrence nearest the kept
// line first, so an edit above the spot moves the line but not the spot; when the words are gone the spot has "moved" and the
// file opens at the top with a quiet note, worded as in Notes.
//
// The pins and their spots are kept in the Editor's own storage on this device, one key per workspace (`placesKey`), written
// only by the view on the person's press (pinning, "Remember this spot", "Forget the moved spot", Unpin). No action reads or
// writes that key (the worker reads only the open-tabs session), so the Agent never sees or moves a spot, and nothing of the
// spot is in the published entry. Pure: no DOM, no host.
import { basename, dirname } from "./paths";

export const PLACES_PREFIX = "mini.editor.places.v1:";
export const placesKey = (workspace: string): string => `${PLACES_PREFIX}${encodeURIComponent(workspace)}`;

/** Words kept before and after the spot, as in Notes. */
export const SPOT_BEFORE = 32;
export const SPOT_AFTER = 48;
/** A selection longer than this is kept as a caret at its start. */
export const SPOT_MAX_SELECTION = 2000;
/** Pinned files kept per workspace (the oldest pin goes first). */
export const MAX_PINS = 50;
/** The host's limit on an entry id (crates/mini-host/src/sidebar.rs MAX_ID): a longer path cannot be a sidebar row. */
const MAX_ID_BYTES = 200;

export interface FileSpot {
  v: 1;
  /** 1-based line and column of the spot when it was kept. */
  line: number;
  column: number;
  /** Up to SPOT_BEFORE characters before the spot. */
  before: string;
  /** Up to SPOT_AFTER characters from the spot on. */
  after: string;
  /** The length of the selection kept at the spot; 0 for a caret. */
  sel: number;
  /** When it was kept (ms). */
  at: number;
}

export interface PinnedFile { path: string; /** When it was pinned (ms). */ at: number; spot?: FileSpot }
/**
 * Kin `forked`: a file Passing paper's Copy made (`view.duplicate`, duplicate.ts) and the file it was copied from, both workspace
 * paths the Editor chose itself when the person pressed Copy, never from the request. Kept with the places so the copy names its
 * original for as long as it lives; the published link needs both to be pinned rows (`sidebarEntries`).
 */
export interface ForkedFile { path: string; from: string; /** When the copy was made (ms). */ at: number }
export interface Places { v: 1; pins: PinnedFile[]; forks?: ForkedFile[] }
/** Copies remembered per workspace (the oldest goes first). */
export const MAX_FORKS = 100;

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Can this workspace path be a sidebar row (a file, not a draft; an id the host takes as it is). */
export function pinnable(path: string): boolean {
  return !!path && !path.startsWith("draft:") && path === path.trim() && bytes(path) <= MAX_ID_BYTES && !/\p{Cc}/u.test(path);
}

/** Offset of 1-based `line`, `column` in `text`, clamped to the text. */
export function offsetOf(text: string, line: number, column: number): number {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  const end = text.indexOf("\n", at);
  return Math.min(end < 0 ? text.length : end, at + Math.max(0, column - 1));
}

/** 1-based line and column of offset `pos` in `text`. */
export function lineColOf(text: string, pos: number): { line: number; column: number } {
  let line = 1, start = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) { line++; start = i + 1; }
  return { line, column: pos - start + 1 };
}

/** The spot at `pos` (to `end` when text is selected) in `text`, kept at `now`. */
export function spotAt(text: string, pos: number, end = pos, now = Date.now()): FileSpot {
  const p = Math.max(0, Math.min(text.length, Math.floor(pos) || 0));
  const e = Math.max(p, Math.min(text.length, Math.floor(end) || 0));
  const { line, column } = lineColOf(text, p);
  return {
    v: 1, line, column,
    before: text.slice(Math.max(0, p - SPOT_BEFORE), p),
    after: text.slice(p, Math.min(text.length, p + SPOT_AFTER)),
    sel: e - p <= SPOT_MAX_SELECTION ? e - p : 0,
    at: now,
  };
}

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isSpot(v: unknown): v is FileSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<FileSpot>;
  return s.v === 1 && whole(s.line) && whole(s.column) && typeof s.before === "string" && s.before.length <= SPOT_BEFORE
    && typeof s.after === "string" && s.after.length <= SPOT_AFTER && typeof s.sel === "number" && Number.isInteger(s.sel)
    && s.sel >= 0 && s.sel <= SPOT_MAX_SELECTION && typeof s.at === "number";
}

/** A stored value read back defensively: a malformed pin is dropped, a malformed spot leaves the pin without one. */
export function readPlaces(raw: unknown): Places {
  const v = raw as { v?: unknown; pins?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.pins)) return { v: 1, pins: [] };
  const forks = readForks((v as { forks?: unknown }).forks);
  const seen = new Set<string>();
  const pins: PinnedFile[] = [];
  for (const p of v.pins as Partial<PinnedFile>[]) {
    if (!p || typeof p.path !== "string" || !pinnable(p.path) || seen.has(p.path) || typeof p.at !== "number") continue;
    seen.add(p.path);
    pins.push({ path: p.path, at: p.at, ...(isSpot(p.spot) ? { spot: p.spot } : {}) });
  }
  return { v: 1, pins: pins.slice(-MAX_PINS), ...(forks.length ? { forks } : {}) };
}

/** Kept copies read back defensively: both paths ones a row could carry, never a file copied from itself, the newest per copy. */
function readForks(raw: unknown): ForkedFile[] {
  if (!Array.isArray(raw)) return [];
  const out: ForkedFile[] = [];
  for (const f of raw as Partial<ForkedFile>[]) {
    if (!f || typeof f.path !== "string" || typeof f.from !== "string" || !pinnable(f.path) || !pinnable(f.from) || f.path === f.from || typeof f.at !== "number") continue;
    const at = out.findIndex((x) => x.path === f.path);
    if (at >= 0) out.splice(at, 1);
    out.push({ path: f.path, from: f.from, at: f.at });
  }
  return out.slice(-MAX_FORKS);
}

/** The forks kept with `places`, as a spread: none when there are none. */
const keepForks = (places: Places) => (places.forks?.length ? { forks: places.forks } : {});

/** The places remembering that `path` is a copy of `from` (Passing paper's Copy); a path that could not be a row is left out. */
export function withFork(places: Places, path: string, from: string, now = Date.now()): Places {
  if (!pinnable(path) || !pinnable(from) || path === from) return places;
  const forks = [...(places.forks ?? []).filter((f) => f.path !== path), { path, from, at: now }].slice(-MAX_FORKS);
  return { ...places, forks };
}

/** The places forgetting that `path` is a copy (the copy was taken back). */
export function withoutFork(places: Places, path: string): Places {
  const forks = (places.forks ?? []).filter((f) => f.path !== path);
  const { forks: _old, ...rest } = places;
  return forks.length ? { ...rest, forks } : rest;
}

/** The places with `path` pinned (its spot replaced when one is given), newest pin last, at most MAX_PINS. */
export function withPin(places: Places, path: string, spot: FileSpot | null, now = Date.now()): Places {
  if (!pinnable(path)) return places;
  const old = places.pins.find((p) => p.path === path);
  const rest = places.pins.filter((p) => p.path !== path);
  const pin: PinnedFile = { path, at: old?.at ?? now, ...(spot ? { spot } : old?.spot ? { spot: old.spot } : {}) };
  return { v: 1, pins: [...rest, pin].slice(-MAX_PINS), ...keepForks(places) };
}

/** The places without `path` (a pin is a place: unpinning ends it, and the spot goes with it). */
export const withoutPin = (places: Places, path: string): Places => ({ v: 1, pins: places.pins.filter((p) => p.path !== path), ...keepForks(places) });

/** The places with `path`'s spot dropped, the pin kept. */
export const withoutSpot = (places: Places, path: string): Places =>
  ({ v: 1, pins: places.pins.map((p) => (p.path === path ? { path: p.path, at: p.at } : p)), ...keepForks(places) });

/**
 * Where a kept spot is in the file as it is now. `exact`: its words were found (both sides, or the words after it), so a kept
 * selection can come back; `near`: only the words before it were found, or the spot had no words to look for and its line is
 * still there; `moved`: nothing is left, so the spot is the top of the file.
 */
export type SpotFound = "exact" | "near" | "moved";
export interface Resolved { pos: number; end: number; found: SpotFound }

const marks = (s: string) => s.replace(/\s/g, "").length;
/** The occurrence of `needle` in `hay` nearest to `near`, at most 2000 looked at; -1 when there is none. */
function nearest(hay: string, needle: string, near: number): number {
  let best = -1;
  for (let i = hay.indexOf(needle), n = 0; i >= 0 && n < 2000; i = hay.indexOf(needle, i + 1), n++) {
    if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
    if (i > near) break; // later ones are only further away
  }
  return best;
}

export function resolveSpot(text: string, s: FileSpot): Resolved {
  const kept = offsetOf(text, s.line, s.column);
  const at = (pos: number, exact: boolean): Resolved => {
    const end = exact && s.sel && text.startsWith(s.after.slice(0, s.sel), pos) ? Math.min(text.length, pos + s.sel) : pos;
    return { pos, end, found: exact ? "exact" : "near" };
  };
  const both = s.before + s.after;
  if (marks(both) >= 3) {
    const i = nearest(text, both, kept - s.before.length);
    if (i >= 0) return at(i + s.before.length, true);
  }
  if (marks(s.after) >= 4) {
    const i = nearest(text, s.after, kept);
    if (i >= 0) return at(i, true);
  }
  if (marks(s.before) >= 4) {
    const i = nearest(text, s.before, kept - s.before.length);
    if (i >= 0) return at(i + s.before.length, false);
  }
  // Kept at the very top: the top is still there.
  if (!s.before) return { pos: 0, end: 0, found: "exact" };
  // Only white space around the spot: nothing to look for, so its line is the spot while the file still has it.
  if (marks(both) < 3 && text.split("\n").length >= s.line) return { pos: kept, end: kept, found: "near" };
  return { pos: 0, end: 0, found: "moved" };
}

/** What the quiet note says when a spot could not be found (Notes' wording, with "file"). Empty when there is nothing to say. */
export function spotNote(r: Resolved): string {
  return r.found === "moved" ? "Your spot here moved, so the file opens at the top." : "";
}

/** Pins as places: whether a pinned file keeps a spot still in it (`kept`), one it lost (`moved`), or none (null). */
export type PlaceState = "kept" | "moved" | null;

export function placeStateOf(text: string | null, spot: unknown): PlaceState {
  if (!isSpot(spot)) return null;
  if (text === null) return "kept"; // not read (too large, or unreadable just now): say nothing new
  return resolveSpot(text.replace(/\r\n?/g, "\n"), spot).found === "moved" ? "moved" : "kept";
}

/**
 * A pinned file's menu, with the same ids as a pinned note or tab so Mini's Places section reads them alike: `place` goes
 * back to the kept spot, `spot` keeps where the person is in the open file, `forgetSpot` drops a spot the file lost, `unpin`
 * ends the place. Each acts only on the person's press.
 */
export function placeActions(place: PlaceState): { id: string; label: string }[] {
  return [
    ...(place === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
  ];
}

/** A pinned file as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports from the sdk. */
export interface FileEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[]; from?: FileKin[] }
/**
 * Kin (CONTRACT § 3.4 `from`): where a pinned file was opened from this session, another app's row (`opened`), or the pinned
 * file a copy was made from (`forked`, same app). Ids only.
 */
export interface FileKin { rel: "opened" | "forked"; id: string; appId?: string }

/** How a pinned file stands now: its place state, or `missing` when the file is no longer in the folder. */
export type PinStatus = PlaceState | "missing";

/**
 * Pinned files, newest pin first, for the sidebar's "Editor" section. The title is the file's name (with its folder when two
 * pins share a name); the subtitle its folder, led by "Your spot here moved" when the file lost the kept spot. Never the spot.
 * `kinOf` gives the rows another app opened the file from (Kin), carried as the row's `from`. A copy Passing paper made names
 * the file it was copied from first (`forked`), only while both are in the folder and that file is pinned too: a file unpinned,
 * deleted or moved has no row the sidebar could name, so the link goes.
 */
export function sidebarEntries(places: Places, statusOf: (p: PinnedFile) => PinStatus = () => null, kinOf: (path: string) => readonly FileKin[] | undefined = () => undefined): FileEntry[] {
  const pins = [...places.pins].reverse();
  const names = new Map<string, number>();
  for (const p of pins) names.set(basename(p.path), (names.get(basename(p.path)) ?? 0) + 1);
  const statuses = new Map(pins.map((p) => [p.path, statusOf(p)] as const));
  const forkOf = new Map((places.forks ?? []).map((f) => [f.path, f.from] as const));
  return pins.map((p) => {
    const name = basename(p.path), dir = dirname(p.path);
    const status = statuses.get(p.path) ?? null;
    const where = dir || "Workspace folder";
    const sub = status === "missing" ? `Not in the folder now · ${where}` : status === "moved" ? `Your spot here moved · ${where}` : where;
    const original = forkOf.get(p.path);
    const forked: FileKin[] = original && original !== p.path && status !== "missing" && statuses.has(original) && statuses.get(original) !== "missing" ? [{ rel: "forked", id: original }] : [];
    const from = [...forked, ...(kinOf(p.path) ?? [])].slice(0, 3);
    return {
      id: p.path, kind: "item" as const,
      title: (names.get(name) ?? 0) > 1 && dir ? `${name} · ${dir}` : name,
      subtitle: sub, lastActiveAt: p.at,
      actions: placeActions(status === "missing" ? null : status),
      ...(from.length ? { from } : {}),
    };
  });
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
}

/** What is kept for `workspace`; nothing (an empty list) when nothing was ever pinned there. `stored` says whether a value exists. */
export async function loadPlaces(kv: PlacesKv, workspace: string): Promise<{ places: Places; stored: boolean }> {
  const raw = await kv.get(placesKey(workspace), workspace);
  return { places: readPlaces(raw), stored: raw !== undefined && raw !== null };
}

export const savePlaces = (kv: PlacesKv, workspace: string, places: Places): Promise<void> => kv.set(placesKey(workspace), places, workspace);

/** Most files whose source is remembered this session (the oldest goes first). */
const MAX_OPENED_FROM = 200;

/**
 * Kin: the rows other apps opened files from this session (an Agent chat), newest first, at most 3 per file. Kept in
 * memory only, for this workspace; a file shows them only while it is pinned (only a pinned file is a sidebar row).
 */
export class OpenedFrom {
  private by = new Map<string, FileKin[]>();
  /** Remember that `path` was opened from `link`. True when that changed what the file's row would carry. */
  note(path: string, link: { rel: string; id: string; appId?: string }): boolean {
    if (link.rel !== "opened" || !pinnable(path)) return false;
    const k: FileKin = { rel: "opened", id: link.id, ...(link.appId ? { appId: link.appId } : {}) };
    const had = this.by.get(path) ?? [];
    const next = [k, ...had.filter((x) => !(x.id === k.id && (x.appId ?? "") === (k.appId ?? "")))].slice(0, 3);
    if (had.length === next.length && had.every((x, i) => x.id === next[i]?.id && x.appId === next[i]?.appId)) return false;
    this.by.delete(path);
    this.by.set(path, next);
    while (this.by.size > MAX_OPENED_FROM) this.by.delete(this.by.keys().next().value as string);
    return true;
  }
  of = (path: string): readonly FileKin[] | undefined => this.by.get(path);
  clear(): void { this.by.clear(); }
}
