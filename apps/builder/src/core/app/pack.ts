// How a history's pages are stored. One version of an app is much like the next, so a page is kept as what is different from an
// earlier one, and many more versions fit in the one value an app may take (core/app/history.ts APP_BUDGET_BYTES). In memory every
// page is whole, in `snapshots`; only what goes to storage is packed. The first page and the one on screen are always whole there,
// so an app can be opened whatever became of the rest, and a page that cannot be put together again to its letter is left out,
// never shown half right. Pure: no I/O, no DOM.
import type { AppDraft } from "../types";

/** A page as pieces, in order: words of its own, or a place and a length in the page `of`. `size` is what they must add up to. */
export interface PackedPage { of: string; size: number; parts: (string | number)[] }
export type StoredApp = AppDraft & { packed?: Record<string, PackedPage> };

/** A piece shorter than this costs more to point at than to write. */
const MIN_SAME = 24;
/** The places a common piece ("</div>") is looked for. */
const MAX_PLACES = 12;
/** A page that is this much its own is kept whole, and those after it are compared with it. */
const OWN_SHARE = 0.4;

const pieces = (text: string): string[] => text.match(/[^\n>;{}]*(?:[\n>;{}]|$)/g)?.filter(Boolean) ?? [];

/** `text` as what is different from `base`. */
export function packPage(of: string, base: string, text: string): PackedPage {
  const had = pieces(base), now = pieces(text), at: number[] = [], places = new Map<string, number[]>();
  let sum = 0;
  had.forEach((p, i) => {
    at.push(sum);
    sum += p.length;
    const list = places.get(p);
    if (!list) places.set(p, [i]);
    else if (list.length < MAX_PLACES) list.push(i);
  });
  const parts: (string | number)[] = [];
  let own = "", next = -1;
  for (let i = 0; i < now.length;) {
    let best = 0, from = -1, chars = 0;
    // Where the last piece ended comes first: most of a page goes on as it was.
    for (const start of next >= 0 && had[next] === now[i] ? [next, ...(places.get(now[i]) ?? [])] : places.get(now[i]) ?? []) {
      let n = 0, size = 0;
      while (i + n < now.length && start + n < had.length && had[start + n] === now[i + n]) { size += now[i + n].length; n += 1; }
      if (size > chars) { best = n; from = start; chars = size; }
      if (start === next && size > 2000) break;
    }
    if (chars < MIN_SAME) { own += now[i]; i += 1; continue; }
    if (own) { parts.push(own); own = ""; }
    parts.push(at[from], chars);
    next = from + best;
    i += best;
  }
  if (own) parts.push(own);
  return { of, size: text.length, parts };
}

/** The page again, or undefined when what was stored is damaged. */
export function unpackPage(packed: PackedPage, base: string | undefined): string | undefined {
  if (base === undefined) return undefined;
  let out = "";
  for (let i = 0; i < packed.parts.length; i += 1) {
    const p = packed.parts[i];
    if (typeof p === "string") { out += p; continue; }
    i += 1;
    const size = packed.parts[i];
    if (typeof size !== "number" || !Number.isInteger(p) || !Number.isInteger(size) || p < 0 || size < 0 || p + size > base.length) return undefined;
    out += base.slice(p, p + size);
  }
  return out.length === packed.size ? out : undefined;
}

/** The pages in the order they were made, so that packing twice, or after storage, comes to the same. */
export function pageOrder(app: Pick<AppDraft, "turns" | "past" | "snapshots">): string[] {
  const named = [...app.turns, ...(app.past ?? [])].flatMap((t) => [t.took?.page, t.sha]);
  return [...new Set([...named, ...Object.keys(app.snapshots).sort()])].filter((sha): sha is string => sha !== undefined && app.snapshots[sha] !== undefined);
}

// A page never changes under its sha, so what it packs to is worked out once.
const packs = new Map<string, PackedPage | null>();
const MAX_PACKS = 600;
function packOnce(of: string, base: string, sha: string, text: string): PackedPage | null {
  const key = `${of}|${sha}`, had = packs.get(key);
  if (had !== undefined) return had;
  const packed = packPage(of, base, text);
  const good = JSON.stringify(packed.parts).length < text.length * OWN_SHARE && unpackPage(packed, base) === text ? packed : null;
  packs.set(key, good);
  if (packs.size > MAX_PACKS) packs.delete(packs.keys().next().value as string);
  return good;
}

/** The app as it is stored. */
export function packApp(app: AppDraft): StoredApp {
  const whole: Record<string, string> = {}, packed: Record<string, PackedPage> = {};
  const current = app.turns[app.head]?.sha;
  let base: string | undefined;
  for (const sha of pageOrder(app)) {
    const text = app.snapshots[sha];
    const small = base === undefined || sha === current ? null : packOnce(base, app.snapshots[base], sha, text);
    if (small) { packed[sha] = small; continue; }
    whole[sha] = text;
    // The page on screen is whole for its own sake; the next one on screen will be another.
    if (sha !== current || base === undefined) base = sha;
  }
  return { ...app, snapshots: whole, ...(Object.keys(packed).length ? { packed } : {}) };
}

/** A draft as it is stored. */
export const packDraft = <T extends { app?: AppDraft }>(d: T): T => (d.app ? { ...d, app: packApp(d.app) } : d);

/** The pages of a stored app that can be read, whole ones and packed ones. */
export function unpackPages(whole: Record<string, string>, raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return whole;
  const out = { ...whole };
  for (const [sha, p] of Object.entries(raw as Record<string, Partial<PackedPage> | null>)) {
    if (out[sha] !== undefined || !p || typeof p !== "object" || typeof p.of !== "string" || typeof p.size !== "number" || !Array.isArray(p.parts)) continue;
    const page = unpackPage(p as PackedPage, whole[p.of]);
    if (page !== undefined) out[sha] = page;
  }
  return out;
}
