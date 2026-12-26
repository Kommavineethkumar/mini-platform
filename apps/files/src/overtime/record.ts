// How the space changed (Labs): what is kept of a count, at most one a day, on this device only. No imports: the worker reads it too, so
// that a folder keeps its past when it is renamed. Old days thin out to one a week, and nothing is kept for longer than two years.
export interface Day {
  /** The day where the person is, "2026-12-26", and the moment of the count. */
  day: string;
  at: number;
  files: number;
  size: number;
  /** It gave up before the end, or could not read everything. */
  partly?: true;
  /** Name, size and files: each kind, and each folder at the top of the workspace, the largest first. */
  kinds: Sum[];
  tops: Sum[];
  /** Files that stand in no folder. */
  loose: [size: number, files: number];
  /** There were more folders at the top than are kept. */
  more?: true;
  /** The largest files, and whether these are all of them. */
  big: [path: string, size: number][];
  allBig?: true;
}
export type Sum = [name: string, size: number, files: number];
export const DAYS_KEY = "files:space:days";
export const TOPS = 24, BIG = 24, DAILY = 45, WEEKS = 104;
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, "0");
export const dayName = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export function dayOf(files: readonly { path: string; size: number }[], kindOf: (name: string) => string, at: number, partly = false): Day {
  const kinds = new Map<string, Sum>(), tops = new Map<string, Sum>(), loose: [number, number] = [0, 0];
  const add = (to: Map<string, Sum>, name: string, size: number) => { const had = to.get(name) ?? [name, 0, 0]; had[1] += size; had[2]++; to.set(name, had); };
  let size = 0;
  for (const f of files) {
    size += f.size;
    add(kinds, kindOf(f.path.slice(f.path.lastIndexOf("/") + 1)), f.size);
    const cut = f.path.indexOf("/");
    if (cut < 0) { loose[0] += f.size; loose[1]++; } else add(tops, f.path.slice(0, cut), f.size);
  }
  const order = (all: Map<string, Sum>) => [...all.values()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const big = [...files].sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1)).slice(0, BIG).map((f): [string, number] => [f.path, f.size]);
  return {
    day: dayName(at), at, files: files.length, size, ...(partly ? { partly: true } : {}), kinds: order(kinds), tops: order(tops).slice(0, TOPS), loose,
    ...(tops.size > TOPS ? { more: true } : {}), big, ...(files.length <= BIG ? { allBig: true } : {}),
  };
}

const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const isSum = (x: unknown): x is Sum => Array.isArray(x) && typeof x[0] === "string" && isNumber(x[1]) && isNumber(x[2]);
export function readDays(value: unknown): Day[] {
  const all = (value as { days?: unknown } | null | undefined)?.days;
  if (!Array.isArray(all)) return [];
  return all.flatMap((one): Day[] => {
    const d = one as Partial<Day> | null;
    if (!d || typeof d.day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d.day) || !isNumber(d.at) || !isNumber(d.files) || !isNumber(d.size) || !Array.isArray(d.kinds) || !Array.isArray(d.tops) || !Array.isArray(d.big)) return [];
    const loose = Array.isArray(d.loose) && isNumber(d.loose[0]) && isNumber(d.loose[1]) ? d.loose : [0, 0] as [number, number];
    return [{ day: d.day, at: d.at, files: d.files, size: d.size, ...(d.partly ? { partly: true } : {}), kinds: d.kinds.filter(isSum), tops: d.tops.filter(isSum), loose, ...(d.more ? { more: true } : {}), big: d.big.filter((b): b is [string, number] => Array.isArray(b) && typeof b[0] === "string" && isNumber(b[1])), ...(d.allBig ? { allBig: true } : {}) }];
  }).sort((a, b) => a.at - b.at);
}

/** A day of its own for this count. A later count of the same day takes its place, unless it saw less than the whole. */
export function putDay(days: readonly Day[], next: Day): Day[] {
  const had = days.find((d) => d.day === next.day);
  if (had && next.partly && !had.partly) return [...days];
  return fitted(thin([...days.filter((d) => d.day !== next.day), next].sort((a, b) => a.at - b.at), next.at));
}
/** Within what one kept value may hold, whatever the names are like: the oldest days give up their lists of files first, and then themselves. */
export const MOST_BYTES = 500_000;
export function fitted(days: readonly Day[], most = MOST_BYTES): Day[] {
  const heavy = (d: Day) => new TextEncoder().encode(JSON.stringify(d)).length + 1, out = [...days], each = out.map(heavy);
  let all = each.reduce((n, x) => n + x, 0);
  for (let i = 0; i < out.length - 1 && all > most; i++) {
    const { allBig: _, ...d } = out[i] as Day, light = { ...d, big: [] };
    all += heavy(light) - (each[i] as number);
    out[i] = light; each[i] = heavy(light);
  }
  let gone = 0;
  while (gone < out.length - 1 && all > most) all -= each[gone++] as number;
  return out.slice(gone);
}
/** Every day for six weeks, before that the last one of each week. */
export function thin(days: readonly Day[], now: number): Day[] {
  const week = (at: number) => Math.floor((at / DAY_MS + 3) / 7), lately = now - DAILY * DAY_MS, first = week(now) - WEEKS;
  return days.filter((d, i) => d.at >= lately || (week(d.at) >= first && (i === days.length - 1 || week((days[i + 1] as Day).at) !== week(d.at) || (days[i + 1] as Day).at >= lately)));
}
/** What is kept when files or folders have another path now, or nothing when none of it changes. A folder that went into another one keeps its past under its old name. */
export function movedDays(value: unknown, moved: (path: string) => string): { v: 1; days: Day[] } | undefined {
  const days = readDays(value);
  let any = false;
  const to = (path: string) => { const next = moved(path); if (next !== path) any = true; return next; };
  const next = days.map((d): Day => ({ ...d, tops: d.tops.map(([name, size, files]): Sum => { const now = moved(name); if (now === name || now.includes("/")) return [name, size, files]; any = true; return [now, size, files]; }), big: d.big.map(([path, size]): [string, number] => [to(path), size]) }));
  return any ? { v: 1, days: next } : undefined;
}
