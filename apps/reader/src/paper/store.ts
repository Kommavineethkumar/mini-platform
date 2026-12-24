// "Put a PDF where it belongs" (Labs, `labsPaperTag`): what is remembered of each PDF, in the Reader's own storage on this
// device, per workspace: that its tag was put away, or which app it was added to, under what name and when. A file from the
// workspace goes by its path, one from the computer by its fingerprint (filePlace.ts). The newest are kept.
import type { PlaceKv } from "../filePlace";
import { line, rec } from "../neighbours/client";
import { PLACES, type PlaceId } from "./places";

export interface Stamp { place: PlaceId; thing: string; within: string; title: string; at: number }
/** "no": not this one. */
export type Mark = "no" | Stamp;
interface Kept { doc: string; at: number; mark: Mark }

export const paperKey = (workspace: string): string => `mini.reader.paper.v1:${encodeURIComponent(workspace)}`;
export const MAX_PAPERS = 200;
const DOC_MAX = 1200, TRIES = 5;
/** How a PDF is named in the list: by its path, or by its fingerprint. */
export const docOf = (path: string, print: string): string => (path ? `p:${path}` : print ? `f:${print}` : "").slice(0, DOC_MAX);

const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const ID = /^[\w-]{1,100}$/;
function readMark(v: unknown): Mark | null {
  if (v === "no") return "no";
  const { place, thing, within, title, at } = rec(v);
  if (typeof place !== "string" || !Object.hasOwn(PLACES, place) || typeof thing !== "string" || !ID.test(thing) || !isTime(at)) return null;
  return { place: place as PlaceId, thing, within: typeof within === "string" && ID.test(within) ? within : "", title: line(title, 80), at };
}
/** A stored list read back defensively, newest first, one line for each PDF. */
export function readKept(raw: unknown): Kept[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).map(rec).flatMap((k): Kept[] => {
    const mark = readMark(k.mark);
    return mark && typeof k.doc === "string" && /^[pf]:./s.test(k.doc) && k.doc.length <= DOC_MAX && isTime(k.at) ? [{ doc: k.doc, at: k.at, mark }] : [];
  }).sort((a, b) => b.at - a.at).filter((k) => !seen.has(k.doc) && !!seen.add(k.doc)).slice(0, MAX_PAPERS);
}

/** What is remembered of one PDF, for the path it has now (home/carryMarks.ts); null when nothing is, or that path has its own. */
export const moveKept = (list: Kept[], from: string, to: string): Kept[] | null =>
  list.some((k) => k.doc === from) && !list.some((k) => k.doc === to) ? list.map((k) => (k.doc === from ? { ...k, doc: to } : k)) : null;

export async function markOf(kv: PlaceKv, workspace: string, doc: string): Promise<Mark | null> {
  return readKept(await kv.get(paperKey(workspace), workspace)).find((k) => k.doc === doc)?.mark ?? null;
}
/** Keep `mark` for a PDF, or forget it (null). Written on top of what is there now, as another pane may have written too. */
export async function keepMark(kv: PlaceKv, workspace: string, doc: string, mark: Mark | null, now = Date.now()): Promise<void> {
  const key = paperKey(workspace);
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace), rest = readKept(cur).filter((k) => k.doc !== doc);
    const next = mark ? readKept([{ doc, at: now, mark }, ...rest]) : rest;
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) { await kv.set(key, next, workspace); return; }
    if (swapped) return;
  }
  throw new Error("busy");
}
