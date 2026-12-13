// Stain (Labs, off by default; round one hundred and seven, the places on the shell's "What Stain kept" sheet). Round one
// hundred and four has the Agent keep, beside each value it wrote into Mini from a web page, the notes and files its own
// writes put it in, and its memory sheet offers an Open for each. The shell's sheet (Settings › Labs, and the one a press on a
// mark in a note or file opens) showed only what the Agent read, so the person could not tell which note or file a value
// went into, nor go there. The places are the Agent's, so the shell asks it, as the person, with the read-only
// `agent.stain.places.v1 {values: [{value, origin}]}` → `{places: [{value, origin, spots}]}` (apps/agent/src/core/
// stain-notes.ts `placesFor`), only with the lab on. An Open opens the note in Notes (`{ noteId }`) or the file in the app
// that wrote it, the Editor or Files (`{ path }`), beside what is in front, with the main view and the params those apps
// already take, so no new route and no permission. Opening only shows: nothing is written, sent or asked.
//
// Round one hundred and ten (round one hundred and seven's gap): an Open opened whatever its app found. Now a file the person
// renamed in Files since is shown and opened at its new path (./stainMoves.ts `followPlaces`, with the renames this window
// heard in the workspace in front), its accessible name and tooltip saying what it was. And a note in Notes' Trash is said to
// be there: the sheet asks Notes, as the person and only with the lab on, with its own read-only `notes.trash.list.v1` (as
// "Open again" already does, ./recallCheck.ts), reads only the ids of its answer and keeps nothing; such a place's button says
// the note is in Trash, and a press says so in the status line instead of opening. When Notes cannot be asked, the Open
// opens as before.
import { api } from "../api/client";
import { activeWorkspaceId, openView, type OpenRequest } from "./store";
import { stainLabOn } from "./stainKeptAsk";
import { followPlaces, keptStainMoves, type StainMove } from "./stainMoves";

/** The Agent's read-only action that says which notes and files a value went into (only the person may call it). */
export const STAIN_PLACES_ACTION = "agent.stain.places.v1";
/** The most values one ask names (the Agent's `MAX_PLACES_ASKED`). */
export const PLACES_ASKED_MAX = 50;
/** The most places shown for one value (the Agent's `MAX_SPOTS`). */
export const PLACES_SHOWN_MAX = 3;

/**
 * One note or file a value went into, as the Agent keeps it. Round one hundred and ten: `trashed`, a note Notes says is in its
 * Trash; `was`, the path the Agent kept for a file the person renamed in Files since (`path` is where it is now).
 */
export type StainPlace = { app: "notes"; note: string; title?: string; trashed?: true } | { app: "editor" | "files"; path: string; was?: string };

/** A value and its site, as the sheet asks about it. */
export interface PlacesAsk { value: string; origin: string }

/** The key a value's places are kept under: the value and site exactly as asked (the Agent answers them as asked). */
export const placesKey = (value: string, origin: string): string => `${value}\n${origin}`;

const ORIGIN = /^[a-z0-9.-]{1,253}$/;
const NOTE_ID = /^n_[a-z0-9]{1,64}$/;
const hasControl = (s: string): boolean => /[\p{Cc}\p{Cf}]/u.test(s);

/** A path relative to the workspace, as the Agent keeps one: no absolute path, drive, `..`, `.`, empty part or placeholder. */
function cleanPath(path: unknown): string | undefined {
  if (typeof path !== "string" || !path || path.length > 1_024 || hasControl(path) || path.includes("\\") || path.includes("${")) return undefined;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return undefined;
  return path.split("/").some((p) => p === "" || p === ".." || p === ".") ? undefined : path;
}

/** A well-formed place, or undefined: the shell shows only what it can name and open safely. */
function placeOf(raw: unknown): StainPlace | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.app === "notes") {
    if (typeof r.note !== "string" || !NOTE_ID.test(r.note)) return undefined;
    const title = typeof r.title === "string" ? r.title.trim() : "";
    return title && title.length <= 60 && !hasControl(title) ? { app: "notes", note: r.note, title } : { app: "notes", note: r.note };
  }
  if (r.app !== "editor" && r.app !== "files") return undefined;
  const path = cleanPath(r.path);
  return path ? { app: r.app, path } : undefined;
}

/**
 * The places in an answer, by value and site (`placesKey`), only for values that were asked, each with at most
 * `PLACES_SHOWN_MAX` well-formed places, once each. Pure.
 */
export function cleanPlaces(output: unknown, asked: readonly PlacesAsk[]): Map<string, StainPlace[]> {
  const out = new Map<string, StainPlace[]>();
  const wanted = new Set(asked.map((a) => placesKey(a.value, a.origin)));
  const list = (output as { places?: unknown } | null)?.places;
  for (const p of Array.isArray(list) ? list.slice(0, PLACES_ASKED_MAX) : []) {
    if (!p || typeof p !== "object") continue;
    const { value, origin, spots } = p as { value?: unknown; origin?: unknown; spots?: unknown };
    if (typeof value !== "string" || typeof origin !== "string" || !ORIGIN.test(origin)) continue;
    const key = placesKey(value, origin);
    if (!wanted.has(key) || out.has(key)) continue;
    const seen = new Set<string>();
    const places: StainPlace[] = [];
    for (const s of Array.isArray(spots) ? spots.slice(0, 20) : []) {
      const place = placeOf(s);
      if (!place) continue;
      const id = place.app === "notes" ? `note\n${place.note}` : `file\n${place.path}`;
      if (seen.has(id)) continue;
      seen.add(id);
      places.push(place);
      if (places.length >= PLACES_SHOWN_MAX) break;
    }
    if (places.length) out.set(key, places);
  }
  return out;
}

/** The values to ask about: once each, each 1 to 200 characters with a well-formed site, at most `PLACES_ASKED_MAX`. Pure. */
export function placesAsks(values: readonly (PlacesAsk | undefined)[]): PlacesAsk[] {
  const out: PlacesAsk[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    if (!v?.value.trim() || v.value.length > 200 || !ORIGIN.test(v.origin)) continue;
    const key = placesKey(v.value, v.origin);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value: v.value, origin: v.origin });
    if (out.length >= PLACES_ASKED_MAX) break;
  }
  return out;
}

/** Notes' own read-only action that lists the notes in its Trash (apps/notes/src/worker.ts). */
export const NOTES_TRASH_ACTION = "notes.trash.list.v1";
/** The most notes one Trash list asks for (Notes clamps to 500). */
export const NOTES_TRASH_PAGE = 500;

/**
 * Which of `ids` Notes lists in its Trash: asks Notes' own read-only `notes.trash.list.v1` as the person and reads only the
 * ids of its answer (nothing else is kept). Undefined when it could not be asked or did not answer, so an Open opens as before.
 */
export async function notesInTrash(ids: readonly string[]): Promise<Set<string> | undefined> {
  if (!ids.length) return new Set();
  try {
    const r = await api.invoke({ action: NOTES_TRASH_ACTION, input: { limit: NOTES_TRASH_PAGE } });
    const list = r.status === "ok" ? (r.output as { notes?: unknown } | null)?.notes : undefined;
    if (!Array.isArray(list)) return undefined;
    const want = new Set(ids);
    const out = new Set<string>();
    for (const n of list) {
      const id = n && typeof n === "object" ? (n as { id?: unknown }).id : undefined;
      if (typeof id === "string" && want.has(id)) out.add(id);
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Mark the notes Notes lists in its Trash (`trashed`), leaving every other place as it is. Pure. */
export function markTrashed(places: readonly StainPlace[], trashed: ReadonlySet<string>): StainPlace[] {
  return places.map((p) => (p.app === "notes" && trashed.has(p.note) ? { ...p, trashed: true as const } : p));
}

/**
 * Round one hundred and thirty-seven: `places` with each note marked as Notes' Trash now says (`trashed`): set on a note listed,
 * taken off one no longer listed, every other place as it is. The same array when nothing changed. Pure.
 */
export function remarkTrashed(places: readonly StainPlace[], trashed: ReadonlySet<string>): readonly StainPlace[] {
  let changed = false;
  const out = places.map((p) => {
    if (p.app !== "notes" || trashed.has(p.note) === !!p.trashed) return p;
    changed = true;
    if (trashed.has(p.note)) return { ...p, trashed: true as const };
    return p.title === undefined ? { app: "notes" as const, note: p.note } : { app: "notes" as const, note: p.note, title: p.title };
  });
  return changed ? out : places;
}

/** Round one hundred and thirty-seven: the least time between two asks of Notes' Trash while a card or request stays shown. */
export const PLACES_AGAIN_MS = 5_000;

/**
 * Round one hundred and thirty-seven: ask Notes' Trash again for the notes among places already shown (a card or a request
 * that stays on screen while a note goes to Trash or comes back), one call for them all, after reading the Stain switch again.
 * Answers the places marked as Notes says now, or undefined when nothing changed, with the lab off, with no notes, or when
 * Notes could not be asked: then they stay as they are. Nothing is asked of the Agent again and nothing is kept.
 */
export async function retrashStainPlaces<K>(
  byValue: ReadonlyMap<K, readonly StainPlace[]>,
  labOnNow: () => Promise<boolean> = stainLabOn,
  trash: (ids: readonly string[]) => Promise<Set<string> | undefined> = notesInTrash,
): Promise<Map<K, StainPlace[]> | undefined> {
  const notes = [...new Set([...byValue.values()].flat().flatMap((p) => (p.app === "notes" ? [p.note] : [])))];
  if (!notes.length) return undefined;
  let trashed: Set<string> | undefined;
  try {
    if (!(await labOnNow())) return undefined;
    trashed = await trash(notes);
  } catch {
    return undefined;
  }
  if (!trashed) return undefined;
  let changed = false;
  const out = new Map<K, StainPlace[]>();
  for (const [key, places] of byValue) {
    const now = remarkTrashed(places, trashed);
    if (now !== places) changed = true;
    out.set(key, [...now]);
  }
  return changed ? out : undefined;
}

/** Round one hundred and ten: where the sheet learns what changed since the Agent kept a place. */
export interface PlacesNow {
  /** The renames the person made in Files in the workspace in front, oldest first. */
  moves?: () => readonly StainMove[];
  /** Which of these note ids are in Notes' Trash; undefined when that cannot be known. */
  trash?: (ids: readonly string[]) => Promise<Set<string> | undefined>;
}

const movesInFront = (): readonly StainMove[] => {
  const ws = activeWorkspaceId.peek();
  return ws ? keptStainMoves().filter((m) => m.workspace === ws) : [];
};

/**
 * Ask the Agent, as the person, which notes and files each value went into. With the lab off, nothing asked, or a refusal or
 * failure, answers none and says nothing: a missing place only shows less. Round one hundred and ten: a file renamed in Files
 * since is given at its new path, and a note in Notes' Trash is marked so (`now`).
 */
export async function readStainPlaces(values: readonly PlacesAsk[], labOnNow: () => Promise<boolean> = stainLabOn, now: PlacesNow = {}): Promise<Map<string, StainPlace[]>> {
  return (await askStainPlaces(values, labOnNow, now, false)) ?? new Map();
}

/**
 * Round one hundred and forty-three: ask the Agent's places again for a card or request that stays shown, the same one
 * `agent.stain.places.v1` call as `readStainPlaces` with the same Trash check and renames on its answer. Undefined, so the
 * places shown stay as they are, with the lab off, on a refusal, a failure or an odd answer, and when Notes' Trash could not
 * be asked for the notes in it (their marks would be unknown). Nothing is kept.
 */
export function rereadStainPlaces(values: readonly PlacesAsk[], labOnNow: () => Promise<boolean> = stainLabOn, now: PlacesNow = {}): Promise<Map<string, StainPlace[]> | undefined> {
  return askStainPlaces(values, labOnNow, now, true);
}

/** The ask behind both: undefined when it could not be told (`strict`: also an odd answer or an unknown Trash). */
async function askStainPlaces(values: readonly PlacesAsk[], labOnNow: () => Promise<boolean>, now: PlacesNow, strict: boolean): Promise<Map<string, StainPlace[]> | undefined> {
  const asked = placesAsks(values);
  if (!asked.length) return new Map();
  let got: Map<string, StainPlace[]>;
  try {
    if (!(await labOnNow())) return undefined;
    const r = await api.invoke({ action: STAIN_PLACES_ACTION, input: { values: asked } });
    if (r.status !== "ok" || (strict && !Array.isArray((r.output as { places?: unknown } | null)?.places))) return undefined;
    got = cleanPlaces(r.output, asked);
  } catch {
    return undefined;
  }
  if (!got.size) return got;
  let moves: readonly StainMove[] = [];
  try { moves = (now.moves ?? movesInFront)(); } catch { moves = []; }
  const notes = [...new Set([...got.values()].flat().flatMap((p) => (p.app === "notes" ? [p.note] : [])))];
  let trashed: Set<string> | undefined;
  try { trashed = notes.length ? await (now.trash ?? notesInTrash)(notes) : undefined; } catch { trashed = undefined; }
  if (strict && notes.length && !trashed) return undefined;
  const out = new Map<string, StainPlace[]>();
  for (const [key, places] of got) {
    const followed = followPlaces(places, moves);
    out.set(key, trashed?.size ? markTrashed(followed, trashed) : followed);
  }
  return out;
}

/** Notes', the Editor's and Files' app ids. */
export const PLACE_APPS = { notes: "dev.mini.notes", editor: "dev.mini.editor", files: "dev.mini.files" } as const;

/** The app a place opens in, in words. */
export const placeAppName = (p: StainPlace): string => (p.app === "notes" ? "Notes" : p.app === "editor" ? "Editor" : "Files");

const baseName = (path: string): string => path.split("/").pop() || path;

/**
 * The button's text: "Open note “Ferry refund”", "Open note", "Open refund.md" (a renamed file by its name now); for a note in
 * Trash, "Note “Ferry refund” is in Trash" or "Note is in Trash".
 */
export function placeButton(p: StainPlace): string {
  if (p.app === "notes" && p.trashed) return p.title ? `Note “${p.title}” is in Trash` : "Note is in Trash";
  if (p.app === "notes") return p.title ? `Open note “${p.title}”` : "Open note";
  return `Open ${baseName(p.path)}`;
}

/**
 * The button's accessible name: its text, where it opens, and a file's folder ("Open refund.md in Editor, at docs/refund.md"),
 * with what a renamed file was ("…, at docs/refund-final.md, renamed from docs/refund.md").
 */
export function placeLabel(p: StainPlace): string {
  const where = `${placeButton(p)} in ${placeAppName(p)}`;
  if (p.app === "notes") return where;
  const at = p.path !== baseName(p.path) ? `${where}, at ${p.path}` : where;
  return p.was ? `${at}, renamed from ${p.was}` : at;
}

/** The button's tooltip: a file's path now, and what it was when it was renamed since; none for a note. */
export function placeTitle(p: StainPlace): string | undefined {
  if (p.app === "notes") return undefined;
  return p.was ? `${p.path} (renamed from ${p.was})` : p.path;
}

/** What the status line says when the app could not be opened here. */
export const placeFailedSaid = (p: StainPlace): string => `${placeAppName(p)} could not be opened here.`;

/** What the status line says when a note in Trash is pressed: it is not opened (round one hundred and ten). */
export const placeTrashSaid = (p: Extract<StainPlace, { app: "notes" }>): string =>
  `${p.title ? `The note “${p.title}”` : "The note"} is in Trash in Notes, so it was not opened. Restore it in Notes to open it.`;

/** The view a place opens: the app's main view, beside what is in front, with the params that app already reads. Pure. */
export function placeView(p: StainPlace): OpenRequest {
  if (p.app === "notes") return { appId: PLACE_APPS.notes, viewId: "main", slot: "pane", placement: "beside", params: { noteId: p.note } };
  return { appId: PLACE_APPS[p.app], viewId: "main", slot: "pane", placement: "beside", params: { path: p.path } };
}

/** Open a place with the shell's own `openView`. True when a view opened. */
export function openStainPlace(p: StainPlace, open: (req: OpenRequest) => string | null = openView): boolean {
  try {
    return !!open(placeView(p));
  } catch {
    return false;
  }
}

// Round one hundred and sixteen (round one hundred and seven's gap, "the places on Mini's own approval card and its island"):
// Mini's own card for a stained step lists the values the host marked ("Marked: …"), and now, under each, where the Agent had
// put that value into Mini, with an Open for each note or file; the island's card says only how many ("Went into 2 notes").
// The same read-only ask as the sheet (`readStainPlaces`), as the person, with the lab on, once per card shown.

/** A marked value on a stained card, as the card has it (`CardStainValue` in ./trustModel.ts): its kind, value and sites. */
export interface MarkedValue { kind: string; value: string; from: readonly string[] }

/** Kinds the card never asks about: a card or routing number stays where it is (the sheet never asks for one either). */
const NOT_ASKED = new Set(["card", "routing"]);

/** The asks for a card's marked values: each value with each of its sites, once each, never a card or routing number. Pure. */
export function cardPlacesAsks(values: readonly MarkedValue[]): PlacesAsk[] {
  return placesAsks(values.filter((v) => !NOT_ASKED.has(v.kind)).flatMap((v) => v.from.map((origin) => ({ value: v.value, origin }))));
}

const placeId = (p: StainPlace): string => (p.app === "notes" ? `note\n${p.note}` : `file\n${p.path}`);

/**
 * The places by marked value: each value's places across its sites, in the order of its sites and then the Agent's (newest
 * first), once each, at most `PLACES_SHOWN_MAX`. A value with none is left out. Pure.
 */
export function placesByValue(got: ReadonlyMap<string, readonly StainPlace[]>, values: readonly MarkedValue[]): Map<string, StainPlace[]> {
  const out = new Map<string, StainPlace[]>();
  for (const v of values) {
    if (NOT_ASKED.has(v.kind) || out.has(v.value)) continue;
    const seen = new Set<string>();
    const list: StainPlace[] = [];
    for (const origin of v.from) {
      for (const p of got.get(placesKey(v.value, origin)) ?? []) {
        if (list.length >= PLACES_SHOWN_MAX || seen.has(placeId(p))) continue;
        seen.add(placeId(p));
        list.push(p);
      }
    }
    if (list.length) out.set(v.value, list);
  }
  return out;
}

const samePlace = (a: StainPlace, b: StainPlace): boolean =>
  a.app === "notes" && b.app === "notes"
    ? a.note === b.note && a.title === b.title && !!a.trashed === !!b.trashed
    : a.app !== "notes" && b.app !== "notes" && a.app === b.app && a.path === b.path && a.was === b.was;

/**
 * Round one hundred and forty-three: the places asked again (`next`, as `placesByValue` gives them) laid over those `shown`.
 * The set of places follows the new answer, but a place already shown keeps its place among the others and a new one comes
 * after them, so a button never moves under the pointer or the keyboard; a place no longer answered goes. An answer with no
 * places at all takes nothing away (the run only adds places; Forget is made elsewhere and shows next time). The same `shown`
 * (the same object) when nothing changed. Pure.
 */
export function keepShownOrder<K>(
  shown: ReadonlyMap<K, readonly StainPlace[]> | undefined, next: ReadonlyMap<K, readonly StainPlace[]>,
): ReadonlyMap<K, readonly StainPlace[]> | undefined {
  const out = new Map<K, StainPlace[]>();
  for (const [key, now] of next) {
    const byId = new Map(now.map((p) => [placeId(p), p] as const));
    const kept = (shown?.get(key) ?? []).flatMap((p) => byId.get(placeId(p)) ?? []);
    const keptIds = new Set(kept.map(placeId));
    const list = [...kept, ...now.filter((p) => !keptIds.has(placeId(p)))];
    if (list.length) out.set(key, list);
  }
  if (!out.size) return shown;
  const keys = shown ? [...shown.keys()] : [];
  const same = !!shown && keys.length === out.size && [...out].every(([key, list], i) => {
    const before = shown.get(key) ?? [];
    return keys[i] === key && before.length === list.length && list.every((p, j) => {
      const b = before[j];
      return b !== undefined && samePlace(p, b);
    });
  });
  return same ? shown : out;
}

/** What the card's status line says once a place opened: the card still waits for the person's answer. */
export function placeOpenedSaid(p: StainPlace): string {
  const what = p.app === "notes" ? (p.title ? `the note “${p.title}”` : "the note") : baseName(p.path);
  return `Opened ${what} in ${placeAppName(p)}. This request still waits for your answer.`;
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The island's one line: how many notes and files the marked values went into ("Went into 2 notes", "Went into 1 note and
 * 2 files"), naming no value, note or file, as the island's hint names none. Undefined when there are none. Pure.
 */
export function placesCountLine(byValue: ReadonlyMap<string, readonly StainPlace[]>): string | undefined {
  const notes = new Set<string>(), files = new Set<string>();
  for (const list of byValue.values()) for (const p of list) (p.app === "notes" ? notes : files).add(p.app === "notes" ? p.note : p.path);
  const parts = [notes.size ? count(notes.size, "note") : "", files.size ? count(files.size, "file") : ""].filter(Boolean);
  return parts.length ? `Went into ${parts.join(" and ")}` : undefined;
}
