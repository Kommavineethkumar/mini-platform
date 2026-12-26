// Work with a table on the page (Labs): which tables were saved for the Tables app, in the Reader's own storage on this device,
// per workspace: the PDF by its fingerprint (session.fileId, never its path), the table's page and place, a mark of its cells, and the
// file it went to. The newest are kept.
import type { PlaceKv } from "../filePlace";
import { rec } from "../neighbours/client";
import { FOLDER } from "./names";

export interface Made { page: number; nth: number; /** A short mark of the cells: a PDF that changed has another table there. */ sig: string; path: string; at: number }
interface Kept extends Made { doc: string }

export const madeKey = (workspace: string): string => `mini.reader.tables.v1:${encodeURIComponent(workspace)}`;
export const MAX_MADE = 200;
const TRIES = 5;
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const isPath = (p: unknown): p is string => typeof p === "string" && p.length <= 300 && p.startsWith(`${FOLDER}/`) && /^[^/\\\p{Cc}]+\.csv$/iu.test(p.slice(FOLDER.length + 1));

/** Two short sums over the cells: not a secret, only enough to tell two tables apart. */
export function signature(rows: readonly (readonly string[])[]): string {
  let a = 0x811c9dc5, b = 5381;
  for (const ch of JSON.stringify(rows)) { const c = ch.codePointAt(0) as number; a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) + c) | 0; }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

const same = (a: Kept, b: Kept) => a.doc === b.doc && a.page === b.page && a.nth === b.nth;
/** A stored list read back defensively, newest first, one line for each table. */
export function readMade(raw: unknown): Kept[] {
  const good = (Array.isArray(raw) ? raw : []).map(rec).flatMap(({ doc, page, nth, sig, path, at }): Kept[] =>
    (typeof doc === "string" && /^[0-9a-f]{8,64}$/.test(doc) && isCount(page) && isCount(nth) && typeof sig === "string" && /^[0-9a-f]{16}$/.test(sig) && isPath(path) && isCount(at) ? [{ doc, page, nth, sig, path, at }] : []));
  good.sort((a, b) => b.at - a.at);
  return good.filter((k, i) => good.findIndex((o) => same(o, k)) === i).slice(0, MAX_MADE);
}

export async function madeOf(kv: PlaceKv, workspace: string, doc: string): Promise<Made[]> {
  return readMade(await kv.get(madeKey(workspace), workspace)).filter((k) => k.doc === doc);
}
/** Written on top of what is there now, as another pane may have written too. */
export async function keepMade(kv: PlaceKv, workspace: string, doc: string, made: Made): Promise<void> {
  const key = madeKey(workspace), line: Kept = { ...made, doc };
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace), next = readMade([line, ...readMade(cur).filter((k) => !same(k, line))]);
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) { await kv.set(key, next, workspace); return; }
    if (swapped) return;
  }
  throw new Error("busy");
}
