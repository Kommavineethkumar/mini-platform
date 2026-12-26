// How a watched page has changed over time (docs/design/watch-history.md): which versions of its text are kept, for how long, and how
// they are packed. A version is kept only when something worth showing changed, so a page that stands still costs nothing. Pure;
// ../store.ts writes it in the same write as the check, ./changes.ts says what is different between two of them.
import { diffDetails } from "./pageDetails";
import { partDiff } from "./part";
import { diffLines, type Diff } from "./rule";
import type { Settled } from "./step";
import { DAY, HOUR, type Memory, type PricePoint, type Via, type Watch } from "./types";

/** What the page said from `at` on, until the next version. */
export interface Version {
  at: number;
  lines: string[];
  via: Via;
  /** With a watch for a price or stock. */
  price?: PricePoint;
  /** Nothing to compare it with: the first one kept, or the page was read in another way than before. */
  base?: true;
  /** Mini told the person of this change. */
  told?: true;
  /** Smaller steps between the version before and this one that are no longer kept. */
  skipped?: number;
}
/** As it is stored: every line once, and each version as runs of them ([from, how many, …]), because versions of a page are much alike. */
export interface History { v: 1; lines: string[]; versions: (Omit<Version, "lines"> & { runs: number[] })[] }

/** Versions of one page, how old they get, and how large they are together (bytes, as stored). */
export const VERSIONS_KEPT = 100, HISTORY_DAYS = 366, HISTORY_BYTES = 500_000;
/** One stored value may be 1 MiB. Two unlike versions of the longest page in a script of three bytes a letter still have to fit. */
const VALUE_MAX = 1_000_000;
/** The newest ones, which are never thinned out while there are others. */
const RECENT = 20;

export function pack(versions: readonly Version[]): History {
  const lines: string[] = [], at = new Map<string, number>();
  return {
    v: 1, lines,
    versions: versions.map(({ lines: own, ...rest }) => {
      const runs: number[] = [];
      for (const l of own) {
        let i = at.get(l);
        if (i === undefined) { i = lines.length; lines.push(l); at.set(l, i); }
        const from = runs[runs.length - 2], n = runs[runs.length - 1];
        if (from !== undefined && n !== undefined && from + n === i) runs[runs.length - 1] = n + 1; else runs.push(i, 1);
      }
      return { ...rest, runs };
    }),
  };
}
/** What cannot be read back is no history, never an error. */
export function unpack(raw: unknown): Version[] {
  const h = raw as History | null | undefined;
  if (h?.v !== 1 || !Array.isArray(h.lines) || !Array.isArray(h.versions)) return [];
  return h.versions.flatMap((v): Version[] => {
    if (typeof v?.at !== "number" || !Array.isArray(v.runs) || (v.via !== "fetch" && v.via !== "page")) return [];
    const { runs, ...rest } = v, lines: string[] = [];
    for (let i = 0; i + 1 < runs.length; i += 2) lines.push(...h.lines.slice(runs[i], (runs[i] ?? 0) + (runs[i + 1] ?? 0)));
    return [{ ...rest, lines }];
  }).sort((a, b) => a.at - b.at);
}
const bytes = (h: History): number => new TextEncoder().encode(JSON.stringify(h)).length;

/** The versions that stay, ready to store. Null when not even two fit, which only a page of single letters can bring about. */
export function keepFitting(all: readonly Version[], now: number): History | null {
  let left = all.filter((v, i) => i >= all.length - 2 || v.at > now - HISTORY_DAYS * DAY);
  while (left.length > VERSIONS_KEPT) left = thinned(left, now);
  let kept = pack(marked(left)), size = bytes(kept);
  while (size > HISTORY_BYTES && left.length > 2) { left = thinned(left, now); kept = pack(marked(left)); size = bytes(kept); }
  return size > VALUE_MAX ? null : kept;
}
/**
 * One less. The newest stay whole; before them the one goes that stands closest to its neighbours for its age, so a page that changes
 * every hour keeps every step of today, some of last week and still what it said in spring. The first one stays longest.
 */
function thinned(list: readonly Version[], now: number): Version[] {
  let at = -1, least = Number.POSITIVE_INFINITY;
  for (let i = 1; i < list.length - RECENT; i++) {
    const v = list[i], before = list[i - 1], after = list[i + 1];
    if (!v || v.base || !before || !after) continue;
    const room = (after.at - before.at) / (now - v.at + HOUR);
    if (room < least) { least = room; at = i; }
  }
  if (at < 0) return list.slice(1);
  const gone = list[at];
  return list.flatMap((v, i) => (i === at ? [] : i === at + 1 && gone ? [{ ...v, skipped: (v.skipped ?? 0) + (gone.skipped ?? 0) + 1, ...(gone.told || v.told ? { told: true as const } : {}) }] : [v]));
}

/** What a watch goes by: the lines it looks at, or, when it brings an answer, the answer. */
const said = (w: Watch, m: Memory | undefined): string[] | undefined => (w.rule.kind === "answer" ? w.answer?.parts.map((p) => [p.label, p.line].filter(Boolean).join(": ")) : m?.lines);
/** What counts as different for this watch: the same rules as when it was checked. */
export function differ(w: Pick<Watch, "rule" | "part" | "table">, before: readonly string[], now: readonly string[]): Diff {
  // Headlines: an old one that slid off the end of the list is no news.
  if (w.rule.kind === "posts" && !w.part) { const had = new Set(before), added = now.filter((l) => !had.has(l)); return { added, gone: [], worth: added.length > 0 }; }
  return (w.rule.kind === "details" ? diffDetails : w.part || w.table || w.rule.kind === "answer" ? partDiff : diffLines)(before, now);
}

/** The price before a check and after it, and whether that is another one (./shop.ts `addPoint`). */
export interface Costs { was?: PricePoint; now?: PricePoint; moved: boolean }

/** The versions after one check, or null when it changes nothing. The first change keeps two: how the page was, and how it is now. */
export function withCheck(have: readonly Version[], before: Watch, s: Settled, memory: Memory | undefined, costs: Costs): Version[] | null {
  const at = s.check.at, now = said(s.watch, s.memory), was = said(before, memory);
  if (!now || !s.memory || (s.watch.lastChangeAt !== at && !(costs.moved && costs.was))) return null;
  // A clock that was wrong must not put an old version after this one.
  const out = have.map((v) => (v.at >= at ? { ...v, at: at - 1 } : v)), last = out[out.length - 1];
  // The page as it was, where no version says so: before the first one, after an Undo, or once it is read in another way.
  if (was && memory && (!last || last.via !== memory.via || differ(before, last.lines, was).worth)) out.push({ at: Math.max(Math.min(memory.at, at - 1), last?.at ?? 0), lines: was, via: memory.via, ...(costs.was ? { price: costs.was } : {}) });
  const price = costs.now ?? costs.was;
  out.push({ at, lines: now, via: s.memory.via, ...(price ? { price } : {}), ...(s.check.result === "match" ? { told: true as const } : {}) });
  return marked(out);
}

/** Which of them have nothing to be compared with. */
function marked(list: readonly Version[]): Version[] {
  return list.map((v, i) => {
    const { base: _b, told, skipped, ...rest } = v;
    return i && list[i - 1]?.via === v.via ? { ...rest, ...(told ? { told } : {}), ...(skipped ? { skipped } : {}) } : { ...rest, base: true };
  });
}

/** Two histories of one page as one: what an Undo brings back, and what was kept meanwhile. */
export function joined(a: readonly Version[], b: readonly Version[]): Version[] {
  const seen = new Set<number>();
  return marked([...a, ...b].filter((v) => !seen.has(v.at) && !!seen.add(v.at)).sort((x, y) => x.at - y.at));
}
