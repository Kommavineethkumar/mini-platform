// Stain (Labs, off by default; round one hundred and seven, the places on the shell's "What Stain kept" sheet). Round one
// hundred and four has the Agent keep, beside each value it wrote into Mini from a web page, the notes and files its own
// writes put it in, and its memory sheet offers an Open for each. The shell's sheet (Settings › Labs, and the one a press on a
// mark in a note or file opens) showed only what the Agent read, so the person could not tell which note or file a value
// went into, nor go there. The places are the Agent's, so the shell asks it, as the person, with the read-only
// `agent.stain.places.v1 {values: [{value, origin}]}` → `{places: [{value, origin, spots}]}` (apps/agent/src/core/
// stain-notes.ts `placesFor`), only with the lab on. An Open opens the note in Notes (`{ noteId }`) or the file in the app
// that wrote it, the Editor or Files (`{ path }`), beside what is in front, with the main view and the params those apps
// already take, so no new route and no permission. Opening only shows: nothing is written, sent or asked.
import { api } from "../api/client";
import { openView, type OpenRequest } from "./store";
import { stainLabOn } from "./stainKeptAsk";

/** The Agent's read-only action that says which notes and files a value went into (only the person may call it). */
export const STAIN_PLACES_ACTION = "agent.stain.places.v1";
/** The most values one ask names (the Agent's `MAX_PLACES_ASKED`). */
export const PLACES_ASKED_MAX = 50;
/** The most places shown for one value (the Agent's `MAX_SPOTS`). */
export const PLACES_SHOWN_MAX = 3;

/** One note or file a value went into, as the Agent keeps it. */
export type StainPlace = { app: "notes"; note: string; title?: string } | { app: "editor" | "files"; path: string };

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

/**
 * Ask the Agent, as the person, which notes and files each value went into. With the lab off, nothing asked, or a refusal or
 * failure, answers none and says nothing: a missing place only shows less.
 */
export async function readStainPlaces(values: readonly PlacesAsk[], labOnNow: () => Promise<boolean> = stainLabOn): Promise<Map<string, StainPlace[]>> {
  const asked = placesAsks(values);
  if (!asked.length) return new Map();
  try {
    if (!(await labOnNow())) return new Map();
    const r = await api.invoke({ action: STAIN_PLACES_ACTION, input: { values: asked } });
    return r.status === "ok" ? cleanPlaces(r.output, asked) : new Map();
  } catch {
    return new Map();
  }
}

/** Notes', the Editor's and Files' app ids. */
export const PLACE_APPS = { notes: "dev.mini.notes", editor: "dev.mini.editor", files: "dev.mini.files" } as const;

/** The app a place opens in, in words. */
export const placeAppName = (p: StainPlace): string => (p.app === "notes" ? "Notes" : p.app === "editor" ? "Editor" : "Files");

const baseName = (path: string): string => path.split("/").pop() || path;

/** The button's text: "Open note “Ferry refund”", "Open note", "Open refund.md". */
export function placeButton(p: StainPlace): string {
  if (p.app === "notes") return p.title ? `Open note “${p.title}”` : "Open note";
  return `Open ${baseName(p.path)}`;
}

/** The button's accessible name: its text, where it opens, and a file's folder ("Open refund.md in Editor, at docs/refund.md"). */
export function placeLabel(p: StainPlace): string {
  const where = `${placeButton(p)} in ${placeAppName(p)}`;
  return p.app !== "notes" && p.path !== baseName(p.path) ? `${where}, at ${p.path}` : where;
}

/** What the status line says when the app could not be opened here. */
export const placeFailedSaid = (p: StainPlace): string => `${placeAppName(p)} could not be opened here.`;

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
