// Half-remembered, Not it on a thing remembered between searches (labs.recall; docs/design/mini-vision/command.html#recall:
// "a wrong guess teaches Mini which clue to relax"). A layout said Not it in Layouts I had has ranked lower in later searches
// since round five; a thing said Not it in the sketch or on a typed "Open again" row was hidden for that search only, so the
// same wrong file came back first the next time (round sixty-three's "not built").
//
// Now Not it on a thing keeps a mark on this device, the way a layout's does: each mark lowers that thing's fit by
// `NOT_IT_FACTOR` (twice is 0.36), never leaving it out, and the sketch's line says "You said Not it before." The mark is
// keyed by a short fingerprint of the thing (its app, view and kept site, file or note), never the name itself, so it keeps
// nothing the layout record does not already hold. Marks for things no longer in the record are dropped when read, and a
// Forget of the thing or of the last layout that held it drops its mark with it (Undo puts it back). Forget layout history
// clears them all. Pure: the store (state/layoutRecallStore.ts) keeps them; the sketch and the typed rows read them.
import { NOT_IT_FACTOR, parseNotIt, type NotItMark, type NotItMarks, type RecallRecord, type RecallView } from "./layoutRecall";
import { viewsOf } from "./recallMatch";

/** Where the marks are kept on this device. */
export const THING_NOT_IT_KEY = "mini.layoutRecall.thingNotIt.v1";

/**
 * The thing's fingerprint from its key (`SketchHit.key`: app, view and kept params): FNV-1a over the key, 8 hex digits.
 * Two things that share a fingerprint only rank lower together; nothing is left out by it.
 */
export function thingPrintOfKey(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The same key the sketch and "Things I had" use to tell things apart. */
const keyOf = (v: RecallView) => `${v.appId}/${v.viewId}/${JSON.stringify(v.params ?? {})}`;
/** The fingerprint of a kept view. */
export const thingPrint = (v: RecallView): string => thingPrintOfKey(keyOf(v));

/** Every thing's fingerprint in the record. */
export function thingPrintsIn(r: RecallRecord): Set<string> {
  const out = new Set<string>();
  for (const e of r.entries) for (const v of viewsOf(e)) out.add(thingPrint(v));
  return out;
}

/** Only the marks for things the record still holds (the same object when nothing goes). */
export function keepThingMarksIn(m: NotItMarks, r: RecallRecord): NotItMarks {
  const prints = thingPrintsIn(r);
  const keys = Object.keys(m);
  const kept = keys.filter((k) => prints.has(k));
  if (kept.length === keys.length) return m;
  const out: Record<string, NotItMark> = {};
  for (const k of kept) { const v = m[k]; if (v) out[k] = v; }
  return out;
}

/** Read stored marks defensively: only fingerprints, and only for things still in the record. */
export function parseThingNotIt(raw: unknown, r: RecallRecord): NotItMarks {
  const all = parseNotIt(raw);
  const ok: Record<string, NotItMark> = {};
  for (const [k, v] of Object.entries(all)) if (/^[0-9a-f]{8}$/.test(k)) ok[k] = v;
  return keepThingMarksIn(ok, r);
}

/** How many times the thing with sketch key `key` was said Not it (0 for none). */
export const thingNotItCount = (m: NotItMarks | undefined, key: string): number => m?.[thingPrintOfKey(key)]?.n ?? 0;
/** What its fit is multiplied by. */
export const thingNotItFactor = (n: number): number => NOT_IT_FACTOR ** n;

/** Said after Not it on a thing, in the sketch. */
export const SKETCH_THING_NOT_IT_SAID = "Not it, noted. It is hidden here and will rank lower next time.";
/** Said on a result that was said Not it in an earlier search. */
export const THING_NOT_IT_BEFORE = "You said Not it before.";
