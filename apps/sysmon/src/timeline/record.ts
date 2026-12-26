// The record behind "Over time": what Mini used, kept small. One slot a minute for the last two hours, one for five minutes for the
// last day, one for half an hour for a week, so it never holds more than about 750 slots (some 100 KB). Older slots are averaged
// into the coarser ones, weighed by the time each stands for. Times with nothing recorded are kept as gaps and never drawn over. Pure.
import { partName } from "./parts";

export const SECOND = 1000, MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** How often Mini looks at itself while nobody does. */
export const LOOK_EVERY = 5 * MINUTE;
/** Longer than this between two readings, and Mini was not looking: two looks were missed. */
export const GAP = 12 * MINUTE;
/** Slots younger than `upTo` are `size` long. Each size is a multiple of the one before, so slots fall into each other whole. */
export const TIERS = [{ upTo: 2 * HOUR, size: MINUTE }, { upTo: 26 * HOUR, size: 5 * MINUTE }, { upTo: 7 * DAY + HOUR, size: 30 * MINUTE }] as const;
const KEEP = TIERS[2].upTo, MOST_PARTS = 6, MOST_GAPS = 120;

/** One reading, as the host keeps it: parts by id, each with processor (percent of one core) and memory (bytes). */
export interface Sample { t: number; cpu: number; mem: number; g: Record<string, [number, number]> }
export interface Part { name: string; cpu: number; mem: number }
/** What Mini used from `from` to `to`: the average, and the highest reading in it. `weight`: how much time it stands for, in ms. */
export interface Slot { from: number; to: number; weight: number; cpu: number; cpuTop: number; mem: number; memTop: number; disk: number | null; parts: Part[] }
/** Nothing was recorded from `from` to `to`. `closed`: Mini was started again in between, so it was closed for some of it. */
export interface Gap { from: number; to: number; closed: boolean }
/** `off`: the person stopped recording. It is kept with the record, so the page and the background go by the same word. */
export interface UseRecord { off: boolean; last: number; savedAt: number; diskAt: number; slots: Slot[]; gaps: Gap[] }

/** A record with nothing in it. `from`: readings up to then are left out, for a record that was just cleared. */
export const emptyRecord = (from = 0): UseRecord => ({ off: false, last: from, savedAt: from, diskAt: 0, slots: [], gaps: [] });

/** Where a slot stands on the time line. */
export const midOf = (s: Pick<Slot, "from" | "to">): number => (s.from + s.to) / 2;

/** The parts of one reading, heaviest first, by the names people know. The smallest are left to "Everything else". */
function partsOf(g: Sample["g"]): Part[] {
  const by = new Map<string, Part>();
  for (const [id, [cpu, mem]] of Object.entries(g)) {
    const name = partName(id), p = by.get(name);
    if (p) { p.cpu += cpu; p.mem += mem; } else by.set(name, { name, cpu, mem });
  }
  return biggest([...by.values()]);
}

/** The heaviest by memory, with the one that used the processor most always among them. */
function biggest(parts: Part[]): Part[] {
  if (parts.length <= MOST_PARTS) return parts.sort((a, b) => b.mem - a.mem);
  const busiest = parts.reduce((a, b) => (b.cpu > a.cpu ? b : a));
  const rest = parts.filter((p) => p !== busiest).sort((a, b) => b.mem - a.mem).slice(0, MOST_PARTS - 1);
  return [...rest, busiest].sort((a, b) => b.mem - a.mem);
}

/** Two slots as one, each counting for the time it stands for. A part that one of them does not have used nothing then. */
export function join(a: Slot, b: Slot): Slot {
  const weight = a.weight + b.weight, mean = (x: number, y: number) => (x * a.weight + y * b.weight) / weight;
  const other = new Map(b.parts.map((p) => [p.name, p]));
  const parts = a.parts.map((p) => { const q = other.get(p.name); other.delete(p.name); return { name: p.name, cpu: mean(p.cpu, q?.cpu ?? 0), mem: mean(p.mem, q?.mem ?? 0) }; });
  for (const q of other.values()) parts.push({ name: q.name, cpu: mean(0, q.cpu), mem: mean(0, q.mem) });
  return { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), weight, cpu: mean(a.cpu, b.cpu), cpuTop: Math.max(a.cpuTop, b.cpuTop), mem: mean(a.mem, b.mem), memTop: Math.max(a.memTop, b.memTop), disk: b.disk ?? a.disk, parts: biggest(parts) };
}

/** Averages slots that have grown old into coarser ones and drops what is past the end of the record. Never joins across a gap. */
export function thin(slots: readonly Slot[], gaps: readonly Gap[], now: number): Slot[] {
  const starts = new Set(gaps.map((g) => g.to)), out: Slot[] = [];
  let was = -1;
  for (const s of slots) {
    const age = now - s.to;
    if (age > KEEP) continue;
    const size = (TIERS.find((t) => age <= t.upTo) ?? TIERS[2]).size, box = Math.floor(s.to / size) * size, last = out[out.length - 1];
    if (last && box === was && !starts.has(s.from)) out[out.length - 1] = join(last, s);
    else out.push(s);
    was = box;
  }
  return out;
}

/**
 * The record with new readings in it. Readings it already has are left out, so two windows and the background can all add theirs.
 * `startedAt`: when this run of Mini began, which tells a gap when Mini was closed from one when the computer slept.
 */
export function fold(r: UseRecord, samples: readonly Sample[], now: number, more: { startedAt?: number | null; disk?: number | null } = {}): UseRecord {
  // A clock that was put back: what is "later" than now would keep every new reading out.
  const ahead = r.last > now + MINUTE;
  const slots = ahead ? r.slots.filter((s) => s.to <= now) : [...r.slots], gaps = ahead ? r.gaps.filter((g) => g.to <= now) : [...r.gaps];
  let last = ahead ? slots[slots.length - 1]?.to ?? 0 : r.last;
  for (const s of [...samples].sort((a, b) => a.t - b.t)) {
    if (!(s.t > last) || s.t > now + MINUTE || !Number.isFinite(s.cpu) || !Number.isFinite(s.mem)) continue;
    const open = slots[slots.length - 1], since = s.t - (open?.to ?? last), gap = open !== undefined && since > GAP;
    if (gap && open) gaps.push({ from: open.to, to: s.t, closed: more.startedAt != null && more.startedAt > open.to });
    const slot: Slot = { from: s.t, to: s.t, weight: open && !gap ? Math.max(SECOND, since) : MINUTE, cpu: s.cpu, cpuTop: s.cpu, mem: s.mem, memTop: s.mem, disk: open?.disk ?? null, parts: partsOf(s.g) };
    if (open && !gap && Math.floor(open.to / MINUTE) === Math.floor(s.t / MINUTE)) slots[slots.length - 1] = join(open, slot);
    else slots.push(slot);
    last = s.t;
  }
  const end = slots[slots.length - 1];
  if (more.disk != null && end) slots[slots.length - 1] = { ...end, disk: more.disk };
  const kept = thin(slots, gaps, now), first = kept[0]?.from ?? now;
  return { ...r, last, slots: kept, gaps: gaps.filter((g) => g.to > first && g.from >= first - 1).slice(-MOST_GAPS) };
}

// ---------------------------------------------------------------- as it is kept

const kb = (n: number) => Math.round(n / 1024), tenth = (n: number) => Math.round(n * 10) / 10;
type Row = [from: number, span: number, weight: number, cpu: number, cpuTop: number, mem: number, memTop: number, disk: number | null, parts: number[]];
export interface Kept { v: 1; off?: true; last: number; savedAt: number; diskAt: number; names: string[]; slots: Row[]; gaps: [number, number, 0 | 1][] }

/** Small numbers in rows, and each name once: about a quarter of the size of the objects. */
export function pack(r: UseRecord): Kept {
  const names: string[] = [], at = new Map<string, number>();
  const nameAt = (n: string) => { let i = at.get(n); if (i === undefined) { i = names.push(n) - 1; at.set(n, i); } return i; };
  return {
    v: 1, ...(r.off ? { off: true as const } : {}), last: r.last, savedAt: r.savedAt, diskAt: r.diskAt, names,
    slots: r.slots.map((s) => [s.from, s.to - s.from, Math.round(s.weight / SECOND), tenth(s.cpu), tenth(s.cpuTop), kb(s.mem), kb(s.memTop), s.disk === null ? null : kb(s.disk), s.parts.flatMap((p) => [nameAt(p.name), tenth(p.cpu), kb(p.mem)])]),
    gaps: r.gaps.map((g) => [g.from, g.to, g.closed ? 1 : 0]),
  };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What was kept, or null when there is nothing that can be read. A row that is broken is left out; the rest stays. */
export function unpack(v: unknown): UseRecord | null {
  const k = v as Partial<Kept> | null | undefined;
  if (!k || typeof k !== "object" || k.v !== 1 || !Array.isArray(k.slots) || !Array.isArray(k.names) || !num(k.last)) return null;
  const names = k.names, slots: Slot[] = [];
  let before = 0;
  for (const row of k.slots) {
    if (!Array.isArray(row)) continue;
    const [from, span, weight, cpu, cpuTop, mem, memTop, disk, flat] = row;
    if (![from, span, weight, cpu, cpuTop, mem, memTop].every(num) || from < before || span < 0 || weight < 0) continue;
    const parts: Part[] = [];
    if (Array.isArray(flat)) for (let i = 0; i + 2 < flat.length; i += 3) {
      const name = names[flat[i] as number], c = flat[i + 1], m = flat[i + 2];
      if (typeof name === "string" && num(c) && num(m)) parts.push({ name, cpu: c, mem: m * 1024 });
    }
    slots.push({ from, to: from + span, weight: Math.max(1, weight) * SECOND, cpu, cpuTop, mem: mem * 1024, memTop: memTop * 1024, disk: num(disk) ? disk * 1024 : null, parts });
    before = from + span;
  }
  const gaps = (Array.isArray(k.gaps) ? k.gaps : []).filter((g) => Array.isArray(g) && num(g[0]) && num(g[1]) && g[1] > g[0]).map((g) => ({ from: g[0], to: g[1], closed: g[2] === 1 }));
  return { off: k.off === true, last: k.last, savedAt: num(k.savedAt) ? k.savedAt : 0, diskAt: num(k.diskAt) ? k.diskAt : 0, slots, gaps };
}
