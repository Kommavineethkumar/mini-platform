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
//
// More places (below): a pinned file keeps up to three more spots, each its own way back, forgotten with Undo. Unpinning keeps
// what it gave up for a minute (`given`), so Mini's Undo can pin the file again with its spots (`undoPin`).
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
  /** Kept from the line at the top of the view, not a caret or a selection the person put there: going back never lights it. */
  view?: true;
}

export interface PinnedFile {
  path: string;
  /** When it was pinned (ms). */
  at: number;
  spot?: FileSpot;
  /** More places in the file ("Two pins on one page are two different places"), each its own way back. At most MAX_MORE_PLACES. */
  more?: MorePlace[];
  /** The more place forgotten last, kept for PLACE_UNDO_MS so Undo can bring it back. */
  gone?: { place: MorePlace; at: number };
}
export interface Places {
  v: 1;
  pins: PinnedFile[];
  /** The pin given up last by Unpin (with its spot and more places), kept for PLACE_UNDO_MS so Undo can pin it again. */
  given?: { pin: PinnedFile; at: number };
  /** Copies Passing paper made (Kin `forked`, `ForkedFile`). */
  forks?: ForkedFile[];
}
/** Another place kept in a pinned file, by an id of the Editor's own (letters and digits). */
export interface MorePlace { id: string; spot: FileSpot }

/** At most this many more places in one file (four in all with the first), as the Browser keeps on one page and Notes in one note. */
export const MAX_MORE_PLACES = 3;
/** How long a forgotten place, or a pin given up by Unpin, can be brought back (Mini's toast offers Undo for less). */
export const PLACE_UNDO_MS = 60_000;
/** The action Mini's Undo sends after Unpin gave a place up (CONTRACT § 3.4, "Giving a place back"). */
export const UNDO_PLACE = "undoPlace";
/**
 * Kin `forked`: a file Passing paper's Copy made (`view.duplicate`, duplicate.ts) and the file it was copied from, both workspace
 * paths the Editor chose itself when the person pressed Copy, never from the request. Kept with the places so the copy names its
 * original for as long as it lives; the published link needs both to be pinned rows (`sidebarEntries`).
 */
export interface ForkedFile { path: string; from: string; /** When the copy was made (ms). */ at: number }
/** Copies remembered per workspace (the oldest goes first). */
export const MAX_FORKS = 100;

/**
 * Kin `made`: a file an Agent run created through `editor.write.v1`, and the run's chat (`id`, the entry id the Agent's guard
 * put in `kinFrom`) in the app the host stamped as the caller (`appId`). Written by the worker only (`makerOf` in worker.ts),
 * in a key of its own beside the places (`madeKey`), so a write never lands over a press in the view or the other way round.
 * The view reads it when it publishes, and drops a file's maker once the file is gone (`withoutMade`).
 */
export interface MadeFile { path: string; appId: string; id: string; /** When the run created it (ms). */ at: number }
export const MADE_PREFIX = "mini.editor.made.v1:";
export const madeKey = (workspace: string): string => `${MADE_PREFIX}${encodeURIComponent(workspace)}`;
/** Files whose maker is remembered per workspace (the oldest goes first). */
export const MAX_MADE = 200;
/** The host's limit on a Kin id or app id (crates/mini-host/src/sidebar.rs). */
const MAX_KIN_ID_BYTES = 200;
const kinIdOk = (s: unknown): s is string => typeof s === "string" && !!s && s === s.trim() && bytes(s) <= MAX_KIN_ID_BYTES && !/\p{Cc}/u.test(s);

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

const placeIdOk = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{1,40}$/i.test(v);
const isMorePlace = (v: unknown): v is MorePlace =>
  !!v && typeof v === "object" && !Array.isArray(v) && placeIdOk((v as MorePlace).id) && isSpot((v as MorePlace).spot);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** One stored pin read back defensively, or null when it is malformed. A malformed spot or more place is left out. */
function readPin(p: Partial<PinnedFile> | null | undefined): PinnedFile | null {
  if (!p || typeof p !== "object" || typeof p.path !== "string" || !pinnable(p.path) || typeof p.at !== "number") return null;
  const ids = new Set<string>();
  const more = Array.isArray(p.more) ? p.more.filter((m): m is MorePlace => isMorePlace(m) && !ids.has(m.id) && !!ids.add(m.id)).slice(0, MAX_MORE_PLACES) : [];
  const gone = p.gone && typeof p.gone === "object" && isMorePlace(p.gone.place) && isTime(p.gone.at) && !ids.has(p.gone.place.id) ? p.gone : undefined;
  return { path: p.path, at: p.at, ...(isSpot(p.spot) ? { spot: p.spot } : {}), ...(more.length ? { more } : {}), ...(gone ? { gone: { place: gone.place, at: gone.at } } : {}) };
}

/** A stored value read back defensively: a malformed pin is dropped, a malformed spot leaves the pin without one. */
export function readPlaces(raw: unknown): Places {
  const v = raw as { v?: unknown; pins?: unknown; given?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.pins)) return { v: 1, pins: [] };
  const forks = readForks((v as { forks?: unknown }).forks);
  const seen = new Set<string>();
  const pins: PinnedFile[] = [];
  for (const raw of v.pins as Partial<PinnedFile>[]) {
    const p = readPin(raw);
    if (!p || seen.has(p.path)) continue;
    seen.add(p.path);
    pins.push(p);
  }
  const g = v.given as { pin?: Partial<PinnedFile>; at?: unknown } | null | undefined;
  const at = g && typeof g === "object" && isTime(g.at) ? g.at : null;
  const given = at !== null ? readPin(g?.pin) : null;
  return { v: 1, pins: pins.slice(-MAX_PINS), ...(given && at !== null ? { given: { pin: given, at } } : {}), ...(forks.length ? { forks } : {}) };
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

/** Kept makers read back defensively: a path a row could carry and ids the host could take, the newest per file. */
export function readMade(raw: unknown): MadeFile[] {
  const v = raw as { v?: unknown; made?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.made)) return [];
  const out: MadeFile[] = [];
  for (const m of v.made as Partial<MadeFile>[]) {
    if (!m || typeof m.path !== "string" || !pinnable(m.path) || !kinIdOk(m.appId) || !kinIdOk(m.id) || typeof m.at !== "number") continue;
    const at = out.findIndex((x) => x.path === m.path);
    if (at >= 0) out.splice(at, 1);
    out.push({ path: m.path, appId: m.appId, id: m.id, at: m.at });
  }
  return out.slice(-MAX_MADE);
}

/** The makers remembering that an Agent run's chat `maker` created `path`; a path or id that could not be a link is left out. */
export function withMade(made: readonly MadeFile[], path: string, maker: { appId: string; id: string }, now = Date.now()): MadeFile[] {
  if (!pinnable(path) || !kinIdOk(maker.appId) || !kinIdOk(maker.id)) return [...made];
  return [...made.filter((m) => m.path !== path), { path, appId: maker.appId, id: maker.id, at: now }].slice(-MAX_MADE);
}

/** The makers forgetting the files in `paths` (they are gone from the folder). */
export const withoutMade = (made: readonly MadeFile[], paths: ReadonlySet<string>): MadeFile[] => made.filter((m) => !paths.has(m.path));

/** `places` with its pins replaced (at most MAX_PINS), keeping the pin given up last (for Undo) unless `given` says otherwise (null: none). */
const withPins = (places: Places, pins: PinnedFile[], given: Places["given"] | null = places.given): Places =>
  ({ v: 1, pins: pins.slice(-MAX_PINS), ...(given ? { given } : {}), ...keepForks(places) });

/** The places with `path` pinned (its spot replaced when one is given), newest pin last, at most MAX_PINS. Its more places stay. */
export function withPin(places: Places, path: string, spot: FileSpot | null, now = Date.now()): Places {
  if (!pinnable(path)) return places;
  const old = places.pins.find((p) => p.path === path);
  const rest = places.pins.filter((p) => p.path !== path);
  const kept = spot ?? old?.spot;
  const pin: PinnedFile = { path, at: old?.at ?? now, ...(kept ? { spot: kept } : {}), ...(old?.more?.length ? { more: old.more } : {}), ...(old?.gone ? { gone: old.gone } : {}) };
  // Pinned again by hand: the place given up earlier is not this one any more, so its Undo has nothing to bring back.
  return withPins(places, [...rest, pin], places.given?.pin.path === path ? null : places.given);
}

/**
 * The places without `path` (a pin is a place: unpinning ends it, and its spot and more places go with it). What was given up
 * is kept as `given` until PLACE_UNDO_MS after `now`, so Mini's Undo can pin it again (`undoPin`).
 */
export function withoutPin(places: Places, path: string, now = Date.now()): Places {
  const pin = places.pins.find((p) => p.path === path);
  const rest = places.pins.filter((p) => p.path !== path);
  return withPins(places, rest, pin ? { pin, at: now } : places.given);
}

/** Was a place given up by Unpin that `undoPin` can still bring back for `path`. */
export function canUndoPin(places: Places, path: string, now = Date.now()): boolean {
  const g = places.given;
  if (!g || g.pin.path !== path || places.pins.some((p) => p.path === path)) return false;
  const age = now - g.at;
  return age >= 0 && age <= PLACE_UNDO_MS;
}

/** Undo Unpin: `path` pinned again with the spot and more places it had, only within PLACE_UNDO_MS and while nothing pinned it since. Null otherwise. */
export function undoPin(places: Places, path: string, now = Date.now()): Places | null {
  if (!canUndoPin(places, path, now) || !places.given) return null;
  return withPins(places, [...places.pins, places.given.pin], null);
}

/** The places with `path`'s spot dropped, the pin and its more places kept. */
export const withoutSpot = (places: Places, path: string): Places =>
  withPins(places, places.pins.map((p) => {
    if (p.path !== path) return p;
    const { spot: _spot, ...rest } = p;
    return rest;
  }));

// ---------------------------------------------------------------- more places in one file
//
// "Two pins on one page are two different places" (design hub sidebar.html#places), for a file, as Notes does for a note
// (apps/notes/src/place.ts): once its first spot is kept, a pinned file keeps up to MAX_MORE_PLACES more, each its own way back
// ("Back to queue.ts, line 120"). They are kept with the pin in the Editor's own storage on this device, written only by the
// view on the person's press ("Keep another place in this file"); no action reads or writes them, so the Agent never sees or
// moves one. Forgetting one keeps it as `gone` for PLACE_UNDO_MS, so Undo can bring it back.

/** Do two spots name the same place (the same words around it): a second press there keeps nothing new. */
export const sameSpot = (a: FileSpot, b: FileSpot): boolean => a.before === b.before && a.after === b.after;

const updatePin = (places: Places, path: string, fn: (p: PinnedFile) => PinnedFile | null): Places | null => {
  const i = places.pins.findIndex((p) => p.path === path);
  const cur = i < 0 ? undefined : places.pins[i];
  const pin = cur ? fn(cur) : null;
  if (!pin) return null;
  const pins = places.pins.slice();
  pins[i] = pin;
  return withPins(places, pins);
};

/**
 * Keep another place `id` at `spot` in the pinned file `path`. Null when the file is not pinned, has no first spot, already
 * keeps MAX_MORE_PLACES more, or already keeps a place there (the first spot included), or when `id` is taken.
 */
export function addMorePlace(places: Places, path: string, id: string, spot: FileSpot): Places | null {
  return updatePin(places, path, (p) => {
    const more = p.more ?? [];
    if (!placeIdOk(id) || !p.spot || more.length >= MAX_MORE_PLACES || more.some((m) => m.id === id) || p.gone?.place.id === id) return null;
    if (sameSpot(p.spot, spot) || more.some((m) => sameSpot(m.spot, spot))) return null;
    return { ...p, more: [...more, { id, spot }] };
  });
}

/** Forget the more place `id` in `path`; it is kept as `gone` until PLACE_UNDO_MS after `now`. Null when there is no such place. */
export function forgetMorePlace(places: Places, path: string, id: string, now = Date.now()): Places | null {
  return updatePin(places, path, (p) => {
    const m = p.more?.find((x) => x.id === id);
    if (!m) return null;
    const more = (p.more ?? []).filter((x) => x.id !== id);
    const { more: _more, ...rest } = p;
    return { ...rest, ...(more.length ? { more } : {}), gone: { place: m, at: now } };
  });
}

/** Undo `forgetMorePlace`: only the place just forgotten, within PLACE_UNDO_MS, while there is room. Null otherwise. */
export function restoreMorePlace(places: Places, path: string, id: string, now = Date.now()): Places | null {
  return updatePin(places, path, (p) => {
    const g = p.gone;
    const more = p.more ?? [];
    if (!g || g.place.id !== id || now - g.at < 0 || now - g.at > PLACE_UNDO_MS || more.length >= MAX_MORE_PLACES) return null;
    const { gone: _gone, ...rest } = p;
    return { ...rest, more: [...more, g.place] };
  });
}

/** What the sidebar says of one more place: its name ("queue.ts, line 120") and whether the file lost it. */
export interface MorePlaceState { id: string; name: string; moved: boolean }

/**
 * Each more place's name and state, in order, from the file's text as it is now (null when it was not read: the kept line
 * names it, and nothing is said to have moved). Two that would read the same get a number, so each can be told apart.
 */
export function morePlaceStates(pin: PinnedFile, text: string | null): MorePlaceState[] {
  const name = basename(pin.path);
  const t = text === null ? null : text.replace(/\r\n?/g, "\n");
  const used = new Map<string, number>();
  return (pin.more ?? []).map((m) => {
    const r = t === null ? null : resolveSpot(t, m.spot);
    const moved = r?.found === "moved";
    const line = r && !moved && t !== null ? lineColOf(t, r.pos).line : m.spot.line;
    const base = `${name}, line ${line}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { id: m.id, name: n === 1 ? base : `${base} ${n}`, moved };
  });
}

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
 * ends the place. More places in one file: `addPlace` keeps another where the person is, once the first spot is kept; each one
 * kept is `place:<id>` ("Back to queue.ts, line 120"), or `movedPlace:<id>` when the file lost it. Each acts only on the
 * person's press.
 */
export function placeActions(place: PlaceState, more: readonly MorePlaceState[] = []): { id: string; label: string }[] {
  return [
    ...(place === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(place === "kept" && more.length < MAX_MORE_PLACES ? [{ id: "addPlace", label: "Keep another place in this file" }] : []),
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
    ...more.map((p) => (p.moved ? { id: `movedPlace:${p.id}`, label: `Forget the moved place ${p.name}` } : { id: `place:${p.id}`, label: `Back to ${p.name}` })),
  ];
}

/** A pinned file as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports from the sdk. */
export interface FileEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[]; from?: FileKin[] }
/**
 * Kin (CONTRACT § 3.4 `from`): where a pinned file was opened from this session, another app's row (`opened`), the pinned
 * file a copy was made from (`forked`, same app), or the Agent chat whose run created it (`made`, that app). Ids only.
 */
export interface FileKin { rel: "opened" | "forked" | "made"; id: string; appId?: string }

/** How a pinned file stands now: its place state, or `missing` when the file is no longer in the folder. */
export type PinStatus = PlaceState | "missing";

/**
 * Pinned files, newest pin first, for the sidebar's "Editor" section. The title is the file's name (with its folder when two
 * pins share a name); the subtitle its folder, led by "Your spot here moved" when the file lost the kept spot. Never the spot.
 * `kinOf` gives the rows another app opened the file from (Kin), carried as the row's `from`. A copy Passing paper made names
 * the file it was copied from first (`forked`), only while both are in the folder and that file is pinned too: a file unpinned,
 * deleted or moved has no row the sidebar could name, so the link goes. A file an Agent run created names that run's chat next
 * (`made`, from `madeOf`), while the file is in the folder, as a pinned note Notes keeps does. At most 3 links in all.
 */
export function sidebarEntries(
  places: Places,
  statusOf: (p: PinnedFile) => PinStatus = () => null,
  kinOf: (path: string) => readonly FileKin[] | undefined = () => undefined,
  moreOf: (p: PinnedFile) => readonly MorePlaceState[] = (p) => morePlaceStates(p, null),
  madeOf: (path: string) => Pick<MadeFile, "appId" | "id"> | undefined = () => undefined,
): FileEntry[] {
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
    const maker = status === "missing" ? undefined : madeOf(p.path);
    const made: FileKin[] = maker && kinIdOk(maker.appId) && kinIdOk(maker.id) ? [{ rel: "made", id: maker.id, appId: maker.appId }] : [];
    const from = [...forked, ...made, ...(kinOf(p.path) ?? [])].slice(0, 3);
    return {
      id: p.path, kind: "item" as const,
      title: (names.get(name) ?? 0) > 1 && dir ? `${name} · ${dir}` : name,
      subtitle: sub, lastActiveAt: p.at,
      actions: status === "missing" ? placeActions(null) : placeActions(status, moreOf(p)),
      ...(from?.length ? { from: [...from] } : {}),
    };
  });
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

/** What is kept for `workspace`; nothing (an empty list) when nothing was ever pinned there. `stored` says whether a value exists. */
export async function loadPlaces(kv: PlacesKv, workspace: string): Promise<{ places: Places; stored: boolean }> {
  const raw = await kv.get(placesKey(workspace), workspace);
  return { places: readPlaces(raw), stored: raw !== undefined && raw !== null };
}

/**
 * Changes what is kept on top of what is stored now, asked again when another Editor pane wrote in between, so that both changes stay.
 * `change` may throw to refuse; the same places back write nothing. What cannot be read (a newer Editor's) is not written over.
 */
export async function updatePlaces(kv: PlacesKv, workspace: string, current: () => boolean, change: (p: Places) => Places): Promise<{ places: Places; stored: boolean }> {
  const key = placesKey(workspace);
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await kv.get(key, workspace), was = raw as { v?: unknown; pins?: unknown } | null | undefined;
    if (!current()) throw new Error("The workspace changed. Try again.");
    if (was != null && (typeof was !== "object" || was.v !== 1 || !Array.isArray(was.pins))) throw new Error("The pins kept here could not be read. Nothing was changed.");
    const places = readPlaces(raw), next = change(places), stored = was != null;
    if (next === places) return { places, stored };
    const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, next, workspace);
    if (swapped !== false) return { places: next, stored };
  }
  throw new Error("Another Editor pane kept changing the pins. Try again.");
}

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
