// What the Reader keeps for a PDF by its path, taken to the path the same file has now (home.ts says when): the excerpts (Study),
// when each is due (Recall), and the pin with its spots. What the other Labs tools keep goes along in carryMarks.ts. Nothing already kept at the new path is replaced: what comes is added
// to it, and what would not fit leaves everything where it was. Each new value is written before the old one is taken away, so
// a stop halfway loses nothing. Undo gives back what was at both paths. Pure but for the storage passed in.
import { leftOut } from "../stored";
import { MAX_MORE_PLACES, loadPlaces, readPlaces, sameSpot, updatePlaces, type MorePlace, type PinnedPdf, type Places, type PlacesKv } from "../place";
import { EMPTY_STUDY, STUDY_LIMITS, readStudy, readStudyTitle, studyKey, writeStudy, writeStudyOver, type Excerpt, type Study } from "../study/model";
import { readRecall, recallKey, writeRecall } from "../study/recall";

export interface CarryKv extends PlacesKv { delete?(key: string, expectedWorkspace?: string): Promise<void> }
export interface Carried {
  excerpts: number;
  pin: boolean;
  /** Excerpts that stayed at the old path, because the PDF at the new one already has nearly as many as it can hold. */
  left: number;
  undo(): Promise<void>;
}

/** `from`'s excerpts added to `to`'s, or null when they do not all fit. The same words on the same page are one card, with both notes. */
export function mergeStudies(to: Study, from: Study): Study | null {
  const out = [...to.excerpts], ids = new Map<string, string>();
  for (const e of from.excerpts) {
    const at = out.findIndex((x) => x.id === e.id || (x.page === e.page && x.quote === e.quote)), there = out[at];
    if (!there) { out.push(e); continue; }
    ids.set(e.id, there.id);
    if (e.note && !there.note.includes(e.note)) {
      const note = there.note ? `${there.note}\n\n${e.note}` : e.note;
      if (note.length > STUDY_LIMITS.note) return null;
      out[at] = { ...there, note };
    }
  }
  if (out.length > STUDY_LIMITS.excerpts) return null;
  return { excerpts: out.map((e): Excerpt => (e.parent && ids.has(e.parent) && ids.get(e.parent) !== e.id ? { ...e, parent: ids.get(e.parent) ?? null } : e)) };
}

/** The pin of `from` at `to`, joined with one that is there already; null when `from` has none, or its spots do not all fit. */
export function movePin(p: Places, from: string, to: string, title: string): Places | null {
  const was = p.pins.find((x) => x.path === from), is = p.pins.find((x) => x.path === to);
  if (!was) return null;
  if (!is) return { ...p, pins: p.pins.map((x) => (x === was ? { ...was, path: to, title: title || was.title } : x)) };
  const more: MorePlace[] = [...(is.more ?? [])];
  let spot = is.spot;
  for (const m of [...(was.spot ? [{ id: "", spot: was.spot }] : []), ...(was.more ?? [])]) {
    if (!spot) { spot = m.spot; continue; }
    if (sameSpot(spot, m.spot) || more.some((x) => sameSpot(x.spot, m.spot))) continue;
    more.push({ id: m.id && !more.some((x) => x.id === m.id) ? m.id : Math.random().toString(36).slice(2, 12) || "p", spot: m.spot });
  }
  if (more.length > MAX_MORE_PLACES) return null;
  const joined: PinnedPdf = { ...is, ...(spot ? { spot } : {}), ...(more.length ? { more } : {}) };
  return { ...p, pins: p.pins.filter((x) => x !== was).map((x) => (x === is ? joined : x)) };
}

const drop = async (kv: CarryKv, key: string, value: unknown, ws: string) => { if (kv.delete) await kv.delete(key, ws); else await kv.set(key, value, ws); };
const reads = (raw: unknown): boolean => { try { leftOut(raw, "excerpts", []); return true; } catch { return false; } };
const NO_RECALL = { v: 1, cards: {} };

/** Whether excerpts or a pin are kept at `path`. */
export async function keepsHere(kv: CarryKv, ws: string, path: string, study: boolean): Promise<boolean> {
  if (study && readStudy(await kv.get(studyKey(ws, path), ws)).excerpts.length) return true;
  return (await loadPlaces(kv, ws)).places.pins.some((p) => p.path === path);
}

/** Take what is kept at `from` to `to`. `study`: the Study lab is on; off, excerpts are neither read nor moved. */
export async function carryOver(kv: CarryKv, ws: string, from: string, to: string, opts: { study: boolean; title: string; /** false: the pin stays where it is. */ pin?: boolean }): Promise<Carried> {
  const undo: (() => Promise<void>)[] = [];
  let excerpts = 0, left = 0;
  if (opts.study) {
    const [a, b] = [studyKey(ws, from), studyKey(ws, to)], [ra, rb] = [recallKey(ws, from), recallKey(ws, to)];
    const rawFrom = await kv.get(a, ws), rawTo = await kv.get(b, ws), old = readStudy(rawFrom), here = readStudy(rawTo);
    // Excerpts there that cannot be read are not written over, and what cannot be read here stays: nothing of this PDF moves then.
    const whole = reads(rawTo) && !leftOut(old.excerpts.length ? rawFrom : null, "excerpts", old.excerpts.map((e) => e.id)).length;
    const next = old.excerpts.length && whole ? mergeStudies(here, old) : null;
    if (old.excerpts.length && !next) left = old.excerpts.length;
    if (next) {
      const memFrom = await kv.get(ra, ws), memTo = await kv.get(rb, ws), memories = readRecall(memFrom);
      await kv.set(b, writeStudyOver(rawTo, here, next, readStudyTitle(rawTo) || opts.title || readStudyTitle(rawFrom)), ws);
      if (Object.keys(memories).length) await kv.set(rb, writeRecall({ ...memories, ...readRecall(memTo) }), ws);
      await drop(kv, a, writeStudy(EMPTY_STUDY), ws);
      if (memFrom != null) await drop(kv, ra, NO_RECALL, ws);
      excerpts = old.excerpts.length;
      undo.push(async () => {
        // Back at the old path first. At the new one, only what came goes: a card made there since stays.
        const mine = new Set(old.excerpts.map((e) => e.id)), before = new Map(here.excerpts.map((e) => [e.id, e.note])), joined = new Map(next.excerpts.map((e) => [e.id, e.note]));
        const rawNow = await kv.get(b, ws), there = readStudy(rawNow), now = there.excerpts.filter((e) => before.has(e.id) || !mine.has(e.id)).map((e) => (e.note === joined.get(e.id) ? { ...e, note: before.get(e.id) ?? e.note } : e));
        await kv.set(a, rawFrom, ws);
        if (memFrom != null) await kv.set(ra, memFrom, ws);
        const back = writeStudyOver(rawNow, there, { excerpts: now }, readStudyTitle(rawTo) || opts.title);
        if (back.excerpts.length) await kv.set(b, back, ws); else await drop(kv, b, writeStudy(EMPTY_STUDY), ws);
        if (memTo != null) await kv.set(rb, memTo, ws); else if (Object.keys(memories).length) await drop(kv, rb, NO_RECALL, ws);
      });
    }
  }
  const { places } = await loadPlaces(kv, ws);
  const was = places.pins.filter((p) => p.path === from || p.path === to), pin = opts.pin !== false && movePin(places, from, to, opts.title) !== null;
  if (pin) {
    await updatePlaces(kv, ws, () => true, (p) => movePin(p, from, to, opts.title) ?? p);
    undo.push(async () => { await updatePlaces(kv, ws, () => true, (p) => readPlaces({ ...p, pins: [...p.pins.filter((x) => x.path !== from && x.path !== to), ...was] })); });
  }
  return { excerpts, pin, left, undo: async () => { for (const u of undo.reverse()) await u(); } };
}
