// How the space changed (Labs): two counts beside each other, the files that can be behind the difference, and what the chart needs. Pure.
// Where the counts and the dates on disk do not tell for sure, `rough` says so and the words say "up to".
import { formatBytes } from "../core";
import { shortDay, type Clock } from "../finder/dates";
import { KINDS, type Kind } from "../finder/model";
import type { Day, Sum } from "./record";

export * from "./record";

export interface Fact { path: string; size: number; mtime: number }
export interface Change { name: string; now: number; was: number; by: number; files: number; /** Not known for sure how much it was before. */ rough?: true }
const GB = 1024 ** 3;
/** A size as Files says it, and in GB from the first one on. */
export const sizeWords = (bytes: number): string => bytes < GB ? formatBytes(bytes) : `${(bytes / GB).toFixed(bytes < 100 * GB ? 1 : 0)} GB`;
export const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

const joined = (from: readonly Sum[], to: readonly Sum[], cut: boolean, cutNow: boolean): Change[] => {
  // A folder that took the name of one that is gone may stand twice in an old count.
  const byName = (all: readonly Sum[]) => { const out = new Map<string, Sum>(); for (const [name, size, files] of all) { const had = out.get(name); out.set(name, [name, size + (had?.[1] ?? 0), files + (had?.[2] ?? 0)]); } return out; };
  const was = byName(from), now = byName(to);
  return [...new Set([...now.keys(), ...was.keys()])].map((name): Change => {
    const a = was.get(name), b = now.get(name);
    return { name, now: b?.[1] ?? 0, was: a?.[1] ?? 0, by: (b?.[1] ?? 0) - (a?.[1] ?? 0), files: (b?.[2] ?? 0) - (a?.[2] ?? 0), ...((!a && cut) || (!b && cutNow) ? { rough: true } : {}) };
  });
};
export interface Compared { from: Day; to: Day; by: number; files: number; kinds: Change[]; /** By how much they changed. The files that stand in no folder have no name. */ folders: Change[] }
export function compare(from: Day, to: Day): Compared {
  const loose: Change = { name: "", now: to.loose[0], was: from.loose[0], by: to.loose[0] - from.loose[0], files: to.loose[1] - from.loose[1] };
  return {
    from, to, by: to.size - from.size, files: to.files - from.files, kinds: joined(from.kinds, to.kinds, false, false),
    folders: [...joined(from.tops, to.tops, !!from.more, !!to.more), loose].filter((c) => c.by || c.files).sort((a, b) => b.by - a.by),
  };
}

export interface Grown { path: string; size: number; by: number; what: "new" | "larger" | "either"; mtime: number }
/**
 * The files that can be behind the growth since a count, those that explain the most first. The largest files of that count are known
 * by size, so what became of them is exact. Any other file is new, or was smaller than those: then its whole size is the most it can
 * have added, and only its date says that it changed at all.
 */
export function grown(files: readonly Fact[], from: Day): Grown[] {
  const was = new Map(from.big), least = from.allBig ? Number.POSITIVE_INFINITY : from.big.at(-1)?.[1] ?? Number.POSITIVE_INFINITY, out: Grown[] = [];
  for (const f of files) {
    const had = was.get(f.path);
    if (had !== undefined) { if (f.size > had) out.push({ path: f.path, size: f.size, by: f.size - had, what: "larger", mtime: f.mtime }); }
    else if (!f.size) continue;
    else if (from.allBig) out.push({ path: f.path, size: f.size, by: f.size, what: "new", mtime: f.mtime });
    else if (f.size > least || f.mtime >= from.at) out.push({ path: f.path, size: f.size, by: f.size, what: "either", mtime: f.mtime });
  }
  return out.sort((a, b) => b.by - a.by || (a.path < b.path ? -1 : 1));
}
export const grownWords = (g: Grown): string => g.what === "new" ? `New, ${sizeWords(g.by)}` : g.what === "larger" ? `${sizeWords(g.by)} larger` : `New or larger, up to ${sizeWords(g.by)}`;

export const signed = (by: number): string => !by ? "No change" : `${by > 0 ? "+" : "−"}${sizeWords(Math.abs(by))}`;
export const kindName = (kind: string): string => KINDS.find((k) => k.id === kind)?.label ?? "Other";
export const dayWords = (at: number, clock: Clock): string => shortDay(at, clock);

/** What to know before the difference is believed: a count that did not reach everything makes it look larger or smaller than it is. */
export const doubt = (c: Compared, clock: Clock): string => c.from.partly || c.to.partly ? `The count of ${[c.from, c.to].filter((d) => d.partly).map((d) => dayWords(d.at, clock)).join(" and of ")} did not reach everything, so this is only an estimate.` : "";
/** How things changed, in one or two plain sentences. */
export function sentence(c: Compared, clock: Clock): { head: string; more: string } {
  const since = `since ${dayWords(c.from.at, clock)}`;
  const head = !c.by ? `Your files take as much room as they did on ${dayWords(c.from.at, clock)}` : `${sizeWords(Math.abs(c.by))} ${c.by > 0 ? "more" : "less"} ${since}`;
  const folder = c.folders.find((f) => f.by > 0 && !f.rough), kind = [...c.kinds].sort((a, b) => b.by - a.by)[0];
  const grew = [
    folder && `${folder.name || "What stands in no folder"} grew most, by ${sizeWords(folder.by)}.`,
    kind && kind.by > 0 && `Of the kinds of file, ${kindName(kind.name)} grew most, by ${sizeWords(kind.by)}.`,
  ].filter(Boolean);
  const n = Math.abs(c.files), files = n ? `There ${n === 1 ? "is" : "are"} ${n.toLocaleString("en-US")} ${c.files > 0 ? "more" : "fewer"} ${n === 1 ? "file" : "files"}.` : "There are as many files as then.";
  return { head, more: `${grew.length ? grew.join(" ") : "Nothing grew."} ${files}` };
}

export interface Point { at: number; value: number; files: number; partly: boolean }
export const seriesOf = (days: readonly Day[], of: Kind | "all"): Point[] => days.map((d) => {
  const sum = of === "all" ? undefined : d.kinds.find((k) => k[0] === of);
  return { at: d.at, partly: !!d.partly, ...(of === "all" ? { value: d.size, files: d.files } : { value: sum?.[1] ?? 0, files: sum?.[2] ?? 0 }) };
});

/** Round steps for the side of the chart. It begins at nothing, unless all of it happens in the upper part: then the line says more from nearer. */
export function scaleOf(values: readonly number[], most = 4): { from: number; to: number; ticks: number[] } {
  const top = Math.max(...values, 1), low = Math.min(...values), near = low > top * 0.6 && top > low, span = near ? top - low : top;
  const base = near ? Math.max(0, low - span * 0.35) : 0;
  let step = 1;
  // Sizes are read in steps of 1,024, so halves and doubles of those are the round ones: 512 MB, 1 GB, 1.5 GB.
  while ((top - base) / step > most) step *= 2;
  const from = Math.floor(base / step) * step, to = Math.max(from + step, Math.ceil(top / step) * step), ticks: number[] = [];
  for (let v = from; v <= to + step / 2; v += step) ticks.push(v);
  return { from, to, ticks };
}
/** A step at the side of the chart, with as many places as it takes to tell it from the next one. */
export function tickWords(bytes: number, step: number): string {
  if (!bytes) return "0";
  // In a smaller unit when the steps are that much smaller than the size: 5,000.5 MB, not 4.8833 GB.
  const units = ["B", "KB", "MB", "GB"], most = Math.min(3, Math.floor(Math.log2(bytes) / 10)), at = most > 0 && step / 1024 ** most < 0.005 ? most - 1 : most, unit = 1024 ** at, places = step >= unit ? 0 : Math.min(3, Math.ceil(-Math.log10(step / unit)));
  return `${Number((bytes / unit).toFixed(places)).toLocaleString("en-US", { maximumFractionDigits: 3 })} ${units[at]}`;
}
/** The count nearest to a place along the chart. */
export function nearest(points: readonly { at: number }[], at: number): number {
  let best = 0;
  points.forEach((p, i) => { if (Math.abs(p.at - at) < Math.abs((points[best] as { at: number }).at - at)) best = i; });
  return best;
}
/** The last count from `days` ago or before; the first one when none is that old. One that reached everything goes before one that did not. */
export function countBefore(days: readonly Day[], now: number, back: number): Day | undefined {
  const whole = days.filter((d) => !d.partly), from = whole.length ? whole : days, old = from.filter((d) => d.at <= now - (back - 0.5) * 86_400_000);
  return old.at(-1) ?? from[0];
}
