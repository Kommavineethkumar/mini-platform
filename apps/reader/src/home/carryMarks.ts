// What the Labs tools keep for a PDF by its path, taken along when the file is found somewhere else (useHome.ts says when), beside
// the excerpts and the pin (carry.ts): what words were made into (passon/), the ribbon (sitting/), the stamp of its tag (paper/), so
// that a bill is not offered twice, the dates that are kept (dates/), and what was drawn on its pages (draw/). Only a tool that is on is read or moved; for one that was
// off, `carryMarks` runs again the next time the PDF opens. Nothing that is kept at the new path is replaced. Fetched when needed.
import { datesKey, moveBack, moveDates, readDates, writeDatesOver } from "../dates/model";
import { drawKey } from "../draw/key";
import { docOf, moveKept, paperKey, readKept } from "../paper/store";
import { LIMITS, passKey, readMarks, writeMarks, writeMarksOver } from "../passon/model";
import { leftOut } from "../stored";
import { moveSitting, readSittings, sitKey, writeSittings } from "../sitting/model";
import type { CarryKv } from "./carry";
import type { MarkLabs } from "./markLabs";

const TRIES = 5;
/** Changes the value at `key` on top of what is there now. `fn` answers null for no change. True when it was changed. */
async function change(kv: CarryKv, ws: string, key: string, fn: (raw: unknown) => unknown): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await kv.get(key, ws), next = fn(raw);
    if (next === null) return false;
    const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, ws) : undefined;
    if (swapped === undefined) { await kv.set(key, next, ws); return true; }
    if (swapped) return true;
  }
  throw new Error("busy");
}
type Undo = () => Promise<unknown>;

/** One key for each PDF: the new one is written before the old one is let go of. */
async function carryPassed(kv: CarryKv, ws: string, from: string, to: string): Promise<Undo | null> {
  const [a, b] = [passKey(ws, from), passKey(ws, to)], raw = await kv.get(a, ws), old = readMarks(raw);
  // What cannot be read here stays, and so does the rest: nothing is let go of that did not come.
  if (!old.length || leftOut(raw, "marks", old.map((m) => m.id)).length) return null;
  const mine = new Set(old.map((m) => m.id));
  // More than one PDF may have: they stay where they are.
  if (!(await change(kv, ws, b, (v) => { const here = readMarks(v).filter((m) => !mine.has(m.id)); return here.length + old.length > LIMITS.marks ? null : writeMarksOver(v, [...here, ...old]); }))) return null;
  if (kv.delete) await kv.delete(a, ws); else await kv.set(a, writeMarks([]), ws);
  return async () => {
    await kv.set(a, raw, ws);
    await change(kv, ws, b, (v) => writeMarksOver(v, readMarks(v).filter((m) => !mine.has(m.id))));
  };
}
/** One list for a workspace: the PDF's line in it gets the new path. */
async function carryLine<T>(kv: CarryKv, ws: string, key: string, read: (raw: unknown) => T, write: (v: T) => unknown, move: (v: T, from: string, to: string) => T | null, from: string, to: string): Promise<Undo | null> {
  const go = (a: string, b: string) => change(kv, ws, key, (raw) => { const next = move(read(raw), a, b); return next === null ? null : write(next); });
  return (await go(from, to)) ? () => go(to, from) : null;
}
/** What was drawn on it, whole and as it is stored, so nothing of it has to be understood here. A PDF that has drawings of its own keeps those. */
async function carryDrawn(kv: CarryKv, ws: string, from: string, to: string): Promise<Undo | null> {
  const [a, b] = [drawKey(ws, from), drawKey(ws, to)], raw = await kv.get(a, ws);
  if (!isDrawn(raw) || !(await change(kv, ws, b, (v) => (isDrawn(v) ? null : raw)))) return null;
  if (kv.delete) await kv.delete(a, ws); else await kv.set(a, NO_DRAWING, ws);
  // Back again as it is now: something may have been drawn since.
  return async () => { const now = await kv.get(b, ws); await kv.set(a, isDrawn(now) ? now : raw, ws); if (kv.delete) await kv.delete(b, ws); else await kv.set(b, NO_DRAWING, ws); };
}
const NO_DRAWING = { v: 1, marks: [] };
const isDrawn = (raw: unknown): boolean => { const m = (raw as { marks?: unknown } | null | undefined)?.marks; return Array.isArray(m) && m.length > 0; };
async function carryDates(kv: CarryKv, ws: string, from: string, to: string): Promise<Undo | null> {
  let was = readDates(null).items;
  const went = await change(kv, ws, datesKey(ws), (raw) => { const k = readDates(raw), next = moveDates(k, from, to); was = k.items.filter((d) => d.path === from); return next && writeDatesOver(raw, next); });
  return went ? () => change(kv, ws, datesKey(ws), (raw) => writeDatesOver(raw, moveBack(readDates(raw), was))) : null;
}

/** Whether a tool that is on keeps something for the PDF at `path`. */
export async function keepsMarks(kv: CarryKv, ws: string, path: string, on: MarkLabs): Promise<boolean> {
  return (on.passed && readMarks(await kv.get(passKey(ws, path), ws)).length > 0)
    || (on.sitting && readSittings(await kv.get(sitKey(ws), ws)).some((s) => s.path === path))
    || (on.paper && readKept(await kv.get(paperKey(ws), ws)).some((k) => k.doc === docOf(path, "")))
    || (on.dates && readDates(await kv.get(datesKey(ws), ws)).items.some((d) => d.path === path))
    || (!!on.drawn && isDrawn(await kv.get(drawKey(ws, path), ws)));
}

/** Take it to `to`. `count`: how many of the tools had something that came. */
export async function carryMarks(kv: CarryKv, ws: string, from: string, to: string, on: MarkLabs): Promise<{ count: number; undo(): Promise<void> }> {
  const undo: Undo[] = [], add = (u: Undo | null) => { if (u) undo.push(u); };
  if (on.passed) add(await carryPassed(kv, ws, from, to));
  if (on.sitting) add(await carryLine(kv, ws, sitKey(ws), readSittings, writeSittings, moveSitting, from, to));
  if (on.paper) add(await carryLine(kv, ws, paperKey(ws), readKept, (k) => k, moveKept, docOf(from, ""), docOf(to, "")));
  if (on.dates) add(await carryDates(kv, ws, from, to));
  if (on.drawn) add(await carryDrawn(kv, ws, from, to));
  return { count: undo.length, undo: async () => { for (const u of undo.reverse()) await u(); } };
}
