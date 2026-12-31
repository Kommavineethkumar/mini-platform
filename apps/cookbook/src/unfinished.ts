// What is half done in Cookbook, kept on this device until it is finished: a dish that is being written, and where a person is with
// what they are cooking. Close the pane or restart Mini, and it is there again.
import { isPhotoId } from "./photos";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the form holds: each field as it was typed. */
export interface Draft { name: string; serves: number | null; minutes: number | null; ingredients: string; steps: string; tags: string; notes: string; source: string; /** The id of the photo. */ photo?: string }
/** A dish that is not saved yet. `start`: the fields before the person changed them, `text`: a whole recipe, `reading`: that text is what was open. */
export interface Written { d: Draft; start: Draft; text: string; reading: boolean; wasPasted: boolean }
/** One of Mini's timers that was started while cooking. `at`: when it is up. `left`: it is paused, with so many milliseconds to go.
 *  `minutes`: how long it was set for. `id`: what Mini knows it by; "" in one kept before version 0.31, which can only be watched. */
export interface CookTimer { id: string; step: number; minutes: number; at: number; left?: number }
/** Where the person is with a dish today. `servings`: for how many they cook, once they changed it. `name`, `steps`: to say what is cooking without reading the dish. */
export interface Place { day: string; ticked: ReadonlySet<number>; step: number; all: boolean; timers: readonly CookTimer[]; servings?: number; name?: string; steps?: number }

/** Keys that start with this hold nothing of the cookbook itself. */
export const OPEN = "open:";
const COOKING = `${OPEN}cooking`;
export const writtenKey = (id?: string): string => `${OPEN}dish:${id ?? "new"}`;
/** A dish nobody came back to for this long is let go. */
export const WRITTEN_MS = 14 * 24 * 60 * 60_000;

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function readDraft(v: unknown): Draft | null {
  const b = bag(v);
  return b && { name: str(b.name), serves: num(b.serves), minutes: num(b.minutes), ingredients: str(b.ingredients), steps: str(b.steps), tags: str(b.tags), notes: str(b.notes), source: str(b.source), ...(isPhotoId(b.photo) ? { photo: b.photo } : {}) };
}
/** What was kept of a dish, or null when it is nothing, too old or not to be understood. */
export function readWritten(raw: unknown, now: number): Written | null {
  const b = bag(raw), d = readDraft(b?.d), start = readDraft(b?.start), at = num(b?.at);
  if (!b || !d || !start || at === null || now - at >= WRITTEN_MS) return null;
  const text = str(b.text);
  return JSON.stringify(d) === JSON.stringify(start) && !text.trim() ? null : { d, start, text, reading: b.reading === true, wasPasted: b.wasPasted === true };
}

const TIMERS_KEPT = 20;
function readTimers(raw: unknown): CookTimer[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((v) => {
      const b = bag(v), step = num(b?.step), minutes = num(b?.minutes), at = num(b?.at), left = num(b?.left);
      return b && step !== null && minutes !== null && at !== null ? [{ id: str(b.id), step, minutes, at, ...(left === null ? {} : { left }) }] : [];
    }).slice(0, TIMERS_KEPT);
  }
  // Before version 0.31: when each is up, by its step and minutes.
  return Object.entries(bag(raw) ?? {}).flatMap(([step, of]) => Object.entries(bag(of) ?? {}).flatMap(([minutes, at]) => (num(at) === null ? [] : [{ id: "", step: Number(step), minutes: Number(minutes), at: at as number }]))).slice(0, TIMERS_KEPT);
}

/** The places of today: tomorrow a dish is cooked from its beginning. */
export function readPlaces(raw: unknown, today: string): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const [id, v] of Object.entries(bag(raw) ?? {})) {
    const b = bag(v);
    if (!b || b.day !== today) continue;
    const servings = num(b.servings), steps = num(b.steps), name = str(b.name);
    out.set(id, {
      day: today, ticked: new Set((Array.isArray(b.ticked) ? b.ticked : []).filter((n): n is number => Number.isInteger(n) && n >= 0)), step: Math.max(0, Math.trunc(num(b.step) ?? 0)), all: b.all === true, timers: readTimers(b.timers),
      ...(servings !== null && Number.isInteger(servings) && servings >= 1 ? { servings } : {}), ...(name ? { name } : {}), ...(steps ? { steps } : {}),
    });
  }
  return out;
}
export const placesOut = (places: ReadonlyMap<string, Place>, today: string): Bag =>
  Object.fromEntries([...places].filter(([, p]) => p.day === today).map(([id, p]) => [id, { ...p, ticked: [...p.ticked] }]));

/** The workspace as it is now: what is written later goes back to where it was begun. */
export const here = (): string | undefined => { try { return mini.context.workspace; } catch { return undefined; } };
// Keeping is a help and never in the way: when it does not work, the screen goes on as it is.
export const kept = async (key: string, at?: string): Promise<unknown> => { try { return await mini.kv.get(key, at); } catch { return null; } };
export const keep = async (key: string, value: Bag | null, at?: string): Promise<void> => { try { await (value ? mini.kv.set(key, value, at) : mini.kv.delete(key, at)); } catch { /* the next change tries again */ } };
export const writtenOf = async (id: string | undefined, at?: string): Promise<Written | null> => readWritten(await kept(writtenKey(id), at), Date.now());

const places = new Map<string, Place>();
const watching = new Set<() => void>();
const changed = (): void => { for (const look of [...watching]) look(); };
let read: { at?: string; done: Promise<void> } | null = null;
/** Reads the places that were kept, once for each workspace. What was done here meanwhile stays. */
export function readKept(today: string): Promise<void> {
  const at = here();
  if (!read || read.at !== at) {
    if (read) places.clear();
    read = { at, done: kept(COOKING, at).then((raw) => { if (read?.at === at) for (const [id, p] of readPlaces(raw, today)) if (!places.has(id)) places.set(id, p); changed(); }) };
  }
  return read.done;
}
export const placeOf = (id: string, today: string): Place | undefined => { const p = places.get(id); return p?.day === today ? p : undefined; };
export function setPlaceOf(id: string, place: Place | null, today: string): void {
  if (place) places.set(id, place); else places.delete(id);
  changed();
  const at = here();
  // Only once what was there is read, so that it is not written over.
  void readKept(today).then(() => { const out = placesOut(places, today); return keep(COOKING, Object.keys(out).length ? out : null, at); });
}
/** What is being cooked today, the one begun last at the end. Drawn again when any of it changes. */
export function usePlaces(today: string): readonly (Place & { id: string })[] {
  const [, turn] = useState(0);
  useEffect(() => { const look = (): void => turn((n) => n + 1); watching.add(look); void readKept(today).then(look); return () => { watching.delete(look); }; }, [today]);
  return [...places].filter(([, p]) => p.day === today).map(([id, p]) => ({ ...p, id }));
}
/** Someone is in the middle of it: something is ticked, a further step is open, or a timer runs for it. */
export const begun = (p: Place): boolean => p.step > 0 || p.ticked.size > 0 || p.timers.length > 0;
/** What the button that begins to cook says: a dish they are in the middle of is carried on with. */
export const useCook = (id: string, today: string): string => { const p = usePlaces(today).find((x) => x.id === id); return p && begun(p) ? "Carry on cooking" : "Cook"; };
