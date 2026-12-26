// What is half done in Cookbook, kept on this device until it is finished: a dish that is being written, and where a person is with
// what they are cooking. Close the pane or restart Mini, and it is there again.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the form holds: each field as it was typed. */
export interface Draft { name: string; serves: number | null; minutes: number | null; ingredients: string; steps: string; tags: string; notes: string; source: string }
/** A dish that is not saved yet. `start`: the fields before the person changed them, `text`: a whole recipe, `reading`: that text is what was open. */
export interface Written { d: Draft; start: Draft; text: string; reading: boolean; wasPasted: boolean }
/** Where the person is with a dish today. `timers`: when the timers started from a step are up, by step and minutes. */
export interface Place { day: string; ticked: ReadonlySet<number>; step: number; all: boolean; timers: Readonly<Record<number, Readonly<Record<number, number>>>> }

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
  return b && { name: str(b.name), serves: num(b.serves), minutes: num(b.minutes), ingredients: str(b.ingredients), steps: str(b.steps), tags: str(b.tags), notes: str(b.notes), source: str(b.source) };
}
/** What was kept of a dish, or null when it is nothing, too old or not to be understood. */
export function readWritten(raw: unknown, now: number): Written | null {
  const b = bag(raw), d = readDraft(b?.d), start = readDraft(b?.start), at = num(b?.at);
  if (!b || !d || !start || at === null || now - at >= WRITTEN_MS) return null;
  const text = str(b.text);
  return JSON.stringify(d) === JSON.stringify(start) && !text.trim() ? null : { d, start, text, reading: b.reading === true, wasPasted: b.wasPasted === true };
}

/** The places of today: tomorrow a dish is cooked from its beginning. */
export function readPlaces(raw: unknown, today: string): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const [id, v] of Object.entries(bag(raw) ?? {})) {
    const b = bag(v);
    if (!b || b.day !== today) continue;
    const timers: Record<number, Record<number, number>> = {};
    for (const [step, of] of Object.entries(bag(b.timers) ?? {})) for (const [minutes, at] of Object.entries(bag(of) ?? {})) if (num(at) !== null) timers[Number(step)] = { ...timers[Number(step)], [minutes]: at as number };
    out.set(id, { day: today, ticked: new Set((Array.isArray(b.ticked) ? b.ticked : []).filter((n): n is number => Number.isInteger(n) && n >= 0)), step: Math.max(0, Math.trunc(num(b.step) ?? 0)), all: b.all === true, timers });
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
let read: { at?: string; done: Promise<void> } | null = null;
/** Reads the places that were kept, once for each workspace. What was done here meanwhile stays. */
export function readKept(today: string): Promise<void> {
  const at = here();
  if (!read || read.at !== at) {
    if (read) places.clear();
    read = { at, done: kept(COOKING, at).then((raw) => { if (read?.at === at) for (const [id, p] of readPlaces(raw, today)) if (!places.has(id)) places.set(id, p); }) };
  }
  return read.done;
}
export const placeOf = (id: string, today: string): Place | undefined => { const p = places.get(id); return p?.day === today ? p : undefined; };
/** Whether something of this dish is ticked or a step further than the first is open. */
export const isCooking = (id: string, today: string): boolean => { const p = placeOf(id, today); return !!p && (p.step > 0 || p.ticked.size > 0); };
export function setPlaceOf(id: string, place: Place | null, today: string): void {
  if (place) places.set(id, place); else places.delete(id);
  const at = here();
  // Only once what was there is read, so that it is not written over.
  void readKept(today).then(() => { const out = placesOut(places, today); return keep(COOKING, Object.keys(out).length ? out : null, at); });
}
/** What the button that begins to cook says: a dish they are in the middle of is carried on with. */
export function useCook(id: string, today: string): string {
  const [, setRead] = useState(false);
  useEffect(() => { let live = true; void readKept(today).then(() => { if (live) setRead(true); }); return () => { live = false; }; }, []);
  return isCooking(id, today) ? "Carry on cooking" : "Cook";
}
