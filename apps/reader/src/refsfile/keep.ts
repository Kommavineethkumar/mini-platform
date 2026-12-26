// What bringing in a file of references keeps, and the way back: the details of each PDF that matched, beside what the Reader found in
// it (cite/kept.ts `given`; what the person typed stands before both), and which works went to a reading list, by a short mark, so
// the same file brought again only offers what is new. By workspace, in the Reader's own storage on this device. Pure but for that.
import { isUnread } from "../stored";
import { parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import { loadCite, updateCite } from "../cite/kept";
import type { PlacesKv } from "../place";
import { refKey, type Match } from "./match";

type Kv = PlacesKv;
export const refsFileKey = (workspace: string): string => `mini.reader.refsfile.v1:${encodeURIComponent(workspace)}`;
/** Works remembered as listed; the oldest go first. */
const LISTED_MOST = 20_000;

export interface LastRefs { name: string; at: number; /** Each PDF with what it had from a file before. */ pdfs: [path: string, before: CiteDetails | null][]; /** Works this one put on a list. */ listed: string[] }
export interface RefsKept { listed: string[]; last?: LastRefs }

/** A work as a mark (cyrb53): enough to know it again, not to read it. */
export function refMark(d: CiteDetails): string {
  const s = refKey(d);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const marks = (v: unknown): string[] => (Array.isArray(v) ? v.filter((m): m is string => typeof m === "string" && m.length < 20) : []).slice(-LISTED_MOST);
export function readRefsKept(raw: unknown): RefsKept {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.v !== 1) return { listed: [] };
  const l = (r.last && typeof r.last === "object" ? r.last : {}) as Record<string, unknown>;
  const pdfs = (Array.isArray(l.pdfs) ? l.pdfs : []).filter((p): p is [string, unknown] => Array.isArray(p) && typeof p[0] === "string").map(([path, was]): [string, CiteDetails | null] => { const d = parseCiteDetails(was); return [path, Object.keys(d).length ? d : null]; });
  return { listed: marks(r.listed), ...(typeof l.name === "string" && typeof l.at === "number" ? { last: { name: l.name.slice(0, 200), at: l.at, pdfs, listed: marks(l.listed) } } : {}) };
}
export const loadRefsKept = async (kv: Kv, workspace: string): Promise<RefsKept> => readRefsKept(await kv.get(refsFileKey(workspace), workspace));

async function change(kv: Kv, workspace: string, fn: (k: RefsKept) => RefsKept): Promise<void> {
  const key = refsFileKey(workspace);
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await kv.get(key, workspace), next = { v: 1, ...fn(readRefsKept(raw)) };
    const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) { await kv.set(key, next, workspace); return; }
    if (swapped) return;
  }
  throw new Error("Another Reader pane is doing the same. Try again.");
}

/** How a PDF that matched stands: `new` details for it, `same` as it has, or `own`: the person typed theirs, which stay. */
export type Standing = "new" | "same" | "own";
export async function standings(kv: Kv, workspace: string, matches: readonly Match[]): Promise<Standing[]> {
  return Promise.all(matches.map(async ({ ref, path }) => { const k = await loadCite(kv, workspace, path); return k.own ? "own" : JSON.stringify(k.given) === JSON.stringify(ref.details) ? "same" : "new"; }));
}

/** Keeps the details with their PDFs. The way back is written first, so an import that stops half way can be taken back too. */
export async function giveDetails(kv: Kv, workspace: string, name: string, matches: readonly Match[], at = Date.now()): Promise<number> {
  const pdfs: LastRefs["pdfs"] = await Promise.all(matches.map(async ({ path }) => [path, (await loadCite(kv, workspace, path)).given ?? null] as [string, CiteDetails | null]));
  await change(kv, workspace, (k) => ({ ...k, last: { name, at, pdfs, listed: [] } }));
  let n = 0;
  for (const { ref, path } of matches) {
    let gave = false;
    // One PDF whose details cannot be read keeps them, and the rest still get theirs.
    await updateCite(kv, workspace, path, (k) => { gave = !k.own; return gave ? { ...k, given: ref.details } : k; }).catch((e: unknown) => { gave = false; if (!isUnread(e)) throw e; });
    if (gave) n++;
  }
  return n;
}
/** These works went to a reading list: part of the import `at`, or one of its own. */
export const noteListed = (kv: Kv, workspace: string, name: string, listed: readonly string[], at: number): Promise<void> =>
  change(kv, workspace, (k) => ({ listed: [...new Set([...k.listed, ...listed])].slice(-LISTED_MOST), last: k.last?.at === at ? { ...k.last, listed: [...listed] } : { name, at, pdfs: [], listed: [...listed] } }));

/** Takes the last import back: each PDF has what it had before, and the works on its list are new again. Resolves with how many. */
export async function takeBackRefs(kv: Kv, workspace: string): Promise<number> {
  const { last } = await loadRefsKept(kv, workspace);
  if (!last) return 0;
  let n = 0;
  for (const [path, before] of last.pdfs) await updateCite(kv, workspace, path, (k) => {
    const { given: now, ...rest } = k;
    if (!now) return k;
    n++;
    return before ? { ...rest, given: before } : rest;
  }).catch((e: unknown) => { if (!isUnread(e)) throw e; });
  const gone = new Set(last.listed);
  await change(kv, workspace, ({ listed }) => ({ listed: listed.filter((m) => !gone.has(m)) }));
  return n;
}
