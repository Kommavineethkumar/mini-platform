// What the record says: the part of it on screen, what is usual, what stands out, and one moment beside another in plain words. Pure.
import { bytes, clock, cpu as pct } from "../core/format";
import { REST } from "./parts";
import { DAY, type Gap, HOUR, MINUTE, midOf, type Part, type Slot, type UseRecord } from "./record";

export type Metric = "mem" | "cpu" | "disk";
export type Range = "hour" | "day" | "week";
export const SPAN: Record<Range, number> = { hour: HOUR, day: DAY, week: 7 * DAY };
export interface Stretch { from: number; to: number }

export const amountOf = (s: Slot, m: Metric): number | null => (m === "disk" ? s.disk : s[m]);
export const say = (v: number, m: Metric): string => (m === "cpu" ? pct(v) : bytes(v));

// ---------------------------------------------------------------- times

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** `3:40 PM`, `yesterday, 3:40 PM`, `Thursday, 3:40 PM`, `Dec 19, 3:40 PM`: as short as it can be and still be one moment. */
export function when(t: number, now: number): string {
  const time = clock(t, false), day = dayWord(t, now);
  return day ? `${day}, ${time}` : time;
}
export function dayWord(t: number, now: number): string {
  if (sameDay(t, now)) return "";
  const before = new Date(now);
  // By the calendar: a day on which the clocks change has 23 or 25 hours.
  before.setDate(before.getDate() - 1);
  if (sameDay(t, before.getTime())) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, now - t < 6 * DAY ? { weekday: "long" } : { month: "short", day: "numeric" });
}
/** `3:10 to 4:05 PM` would be shorter, but not on every clock: both times are written out. */
export function span(from: number, to: number, now: number): string {
  const a = when(from, now), b = sameDay(from, to) ? clock(to, false) : sameDay(to, now) ? `today, ${clock(to, false)}` : when(to, now);
  return a === b ? a : `${a} to ${b}`;
}
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- what is on screen

/** The ranges worth offering: a longer one appears once there is more to see in it than in the one before. */
export function rangesFor(r: UseRecord, now: number): Range[] {
  const age = now - (r.slots[0]?.from ?? now);
  return ["hour", ...(age > HOUR ? ["day" as const] : []), ...(age > DAY ? ["week" as const] : [])];
}

/** The time on screen. `end` null follows now. A record shorter than the range fills the width, so a first hour is not a hair at the edge. */
export function windowOf(r: UseRecord, range: Range, end: number | null, now: number): Stretch {
  const first = r.slots[0]?.from ?? now, size = SPAN[range];
  if (now - first <= size) return { from: Math.min(first, now - 10 * MINUTE), to: now };
  const to = Math.min(now, Math.max(end ?? now, first + size));
  return { from: to - size, to };
}

/** The slots in the window. */
export function slotsIn(slots: readonly Slot[], w: Stretch): Slot[] {
  return slots.filter((s) => midOf(s) >= w.from && midOf(s) <= w.to);
}
export const gapsIn = <G extends Gap>(gaps: readonly G[], w: Stretch): G[] => gaps.filter((g) => g.to > w.from && g.from < w.to);
/** The same, no wider than the window, to draw. */
export const cutTo = <G extends Gap>(gaps: readonly G[], w: Stretch): G[] => gapsIn(gaps, w).map((g) => ({ ...g, from: Math.max(g.from, w.from), to: Math.min(g.to, w.to) }));

/** The slots cut where nothing was recorded: each run is one line. */
export function runs(slots: readonly Slot[], gaps: readonly Gap[]): Slot[][] {
  const starts = new Set(gaps.map((g) => g.to)), out: Slot[][] = [];
  for (const s of slots) {
    const run = out[out.length - 1];
    if (!run || starts.has(s.from)) out.push([s]); else run.push(s);
  }
  return out;
}

export function nearest(slots: readonly Slot[], t: number): Slot | null {
  let best: Slot | null = null;
  for (const s of slots) if (!best || Math.abs(midOf(s) - t) <= Math.abs(midOf(best) - t)) best = s;
  return best;
}

/** Times for the axis, on the round marks of the reader's own clock: at most `most` of them, or `mostDays` when they are days ("Mon"). */
export function timeTicks(w: Stretch, most: number, mostDays = most): { t: number; label: string }[] {
  const steps = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880].map((m) => m * MINUTE);
  const step = steps.find((s) => (w.to - w.from) / s <= Math.max(1, s >= DAY ? mostDays : most)) ?? 2 * DAY, out: { t: number; label: string }[] = [];
  const day = new Date(w.from);
  day.setHours(0, 0, 0, 0);
  // By the calendar from midnight on, so that a day with a clock change keeps its marks on the hour.
  for (let i = 0; i < 2000; i++) {
    const n = i * step, d = new Date(day), whole = Math.floor(n / DAY);
    d.setDate(day.getDate() + whole);
    d.setHours(0, (n - whole * DAY) / MINUTE, 0, 0);
    const t = d.getTime();
    if (t > w.to) break;
    if (t < w.from) continue;
    const midnight = d.getHours() === 0 && d.getMinutes() === 0;
    out.push({ t, label: midnight ? d.toLocaleDateString(undefined, { weekday: "short" }) : clock(t, false).replace(/:00(?= ?[AP]M)/i, "") });
  }
  return out;
}

// ---------------------------------------------------------------- what is usual, and what is not

export interface Usual { low: number; mid: number; high: number }
/** Before this much was recorded, nothing is called usual. */
export const ENOUGH = 3 * HOUR;
export const recorded = (slots: readonly Slot[]): number => slots.reduce((n, s) => n + s.weight, 0);

/** Where Mini is most of the time: the middle, and the range of eight tenths of it. */
export function usualOf(slots: readonly Slot[], m: "mem" | "cpu"): Usual | null {
  const total = recorded(slots);
  if (total < ENOUGH) return null;
  const sorted = [...slots].sort((a, b) => a[m] - b[m]);
  const at = (share: number) => { let n = 0; for (const s of sorted) { n += s.weight; if (n >= total * share) return s[m]; } return sorted[sorted.length - 1]?.[m] ?? 0; };
  return { low: at(0.1), mid: at(0.5), high: at(0.9) };
}

const MB = 1024 ** 2;
/** Past this a reading stands out: well over the usual range, and by an amount that a person would care about. */
export const limitOf = (u: Usual, m: "mem" | "cpu"): number => (m === "mem" ? Math.max(u.high * 1.15, u.mid * 1.4, u.mid + 150 * MB) : Math.max(u.high * 1.5, u.mid * 3, 40));

export interface Unusual { metric: "mem" | "cpu"; from: number; to: number; /** The highest slot of it. */ top: Slot; mostly: string | null }

/** Times when Mini used much more than usual for five minutes or longer. `all`: the whole record, which says what each part usually takes. */
export function unusualIn(all: readonly Slot[], gaps: readonly Gap[], m: "mem" | "cpu", usual: Usual | null): Unusual[] {
  if (!usual) return [];
  const limit = limitOf(usual, m), out: Unusual[] = [], total = recorded(all);
  const partUsual = new Map<string, number>();
  for (const s of all) for (const p of s.parts) partUsual.set(p.name, (partUsual.get(p.name) ?? 0) + (p[m] * s.weight) / total);
  for (const run of runs(all, gaps)) {
    let open: Slot[] = [];
    const close = () => {
      const first = open[0], last = open[open.length - 1];
      if (first && last && recorded(open) >= 4 * MINUTE) {
        const top = open.reduce((a, b) => (b[m] > a[m] ? b : a)), over = top[m] - usual.mid;
        const by = top.parts.map((p) => ({ name: p.name, over: p[m] - (partUsual.get(p.name) ?? 0) })).sort((a, b) => b.over - a.over)[0];
        out.push({ metric: m, from: first.from, to: last.to, top, mostly: by && by.over >= over / 2 ? by.name : null });
      }
      open = [];
    };
    for (const s of run) if (s[m] > limit) open.push(s); else close();
    close();
  }
  return out;
}

/** The highest point on screen, at its latest time. */
export function highest(slots: readonly Slot[], m: Metric): Slot | null {
  let top: Slot | null = null;
  if (slots.length < 3) return null;
  for (const s of slots) { const v = amountOf(s, m); if (v !== null && v > 0 && (!top || v >= (amountOf(top, m) ?? 0))) top = s; }
  return top;
}

/** One quiet sentence under the title. */
export function usualWords(r: UseRecord, m: Metric, usual: Usual | null, now: number): string {
  if (m === "disk") {
    const known = r.slots.filter((s) => s.disk !== null), a = known[0], b = known[known.length - 1];
    if (!a || !b || b.to - a.from < 6 * HOUR) return "Mini's own folders, measured every few hours.";
    const by = (b.disk ?? 0) - (a.disk ?? 0);
    return Math.abs(by) < 20 * MB ? `Mini's folders stayed about the same size since ${when(a.from, now)}.` : `Mini's folders ${by > 0 ? "grew" : "shrank"} by ${bytes(Math.abs(by))} since ${when(a.from, now)}.`;
  }
  if (!usual) return "Mini learns what is usual once it has recorded a few hours.";
  const low = say(usual.low, m), high = say(usual.high, m), of = m === "mem" ? "of memory" : "of one processor core";
  return low === high ? `Mini usually uses about ${high} ${of}.` : `Mini usually uses ${low} to ${high} ${of}.`;
}

/** `more than usual`, `less than usual`, `about usual`, for one reading; null while nothing is usual yet. */
export function besideUsual(v: number, usual: Usual | null, m: "mem" | "cpu"): "much more than usual" | "more than usual" | "about usual" | "less than usual" | null {
  if (!usual) return null;
  if (v > limitOf(usual, m)) return "much more than usual";
  const room = m === "mem" ? Math.max(30 * MB, usual.mid * 0.05) : 2;
  return v > usual.high + room ? "more than usual" : v < usual.low - room ? "less than usual" : "about usual";
}

// ---------------------------------------------------------------- one moment

/** The parts of a moment for `m`, largest first, with what is left of the total as "Everything else". At most `most` rows. */
export function partsAt(s: Slot, m: "mem" | "cpu", most = 5): Part[] {
  const sorted = [...s.parts].filter((p) => p[m] > 0).sort((a, b) => b[m] - a[m]), shown = sorted.slice(0, most);
  const mem = s.mem - shown.reduce((n, p) => n + p.mem, 0), cpu = s.cpu - shown.reduce((n, p) => n + p.cpu, 0);
  const left = m === "mem" ? mem > MB : cpu >= 0.1;
  return left ? [...shown, { name: REST, cpu: Math.max(0, cpu), mem: Math.max(0, mem) }] : shown;
}

/** One moment for somebody who hears it: the time, the number and the parts that make most of it. */
export function momentWords(s: Slot, m: Metric, now: number, usual: Usual | null): string {
  const v = amountOf(s, m), at = upper(when(midOf(s), now));
  if (v === null) return `${at}. Disk was not measured yet.`;
  if (m === "disk") return `${at}. ${bytes(v)} on disk.`;
  const beside = besideUsual(v, usual, m), parts = partsAt(s, m, 3).filter((p) => p.name !== REST).map((p) => `${p.name} ${say(p[m], m)}`);
  return `${at}. ${say(v, m)}${beside ? `, ${beside}` : ""}.${parts.length ? ` ${parts.join(", ")}.` : ""}`;
}

export const gapWords = (g: Gap): string => (g.closed ? "Mini was closed" : "the computer slept, or recording was paused");

// ---------------------------------------------------------------- two moments

/** The part that did at least half of a change, in its direction. */
function mostly(a: Slot, b: Slot, m: "mem" | "cpu"): string | null {
  const change = b[m] - a[m], was = new Map(a.parts.map((p) => [p.name, p[m]])), is = new Map(b.parts.map((p) => [p.name, p[m]]));
  let name: string | null = null, most = 0;
  for (const n of new Set([...was.keys(), ...is.keys()])) { const by = ((is.get(n) ?? 0) - (was.get(n) ?? 0)) * Math.sign(change); if (by > most) { most = by; name = n; } }
  return name && most >= Math.abs(change) / 2 ? name : null;
}

/** Two moments in plain sentences, the earlier one first whichever was chosen first. */
export function compareWords(x: Slot, y: Slot, now: number): string {
  const [a, b] = midOf(x) <= midOf(y) ? [x, y] : [y, x], at = when(midOf(a), now), then = when(midOf(b), now), out: string[] = [];
  const mem = b.mem - a.mem, more = (up: boolean) => (up ? "more" : "less"), was = (up: boolean) => (up ? "up from" : "down from");
  if (Math.abs(mem) < Math.max(30 * MB, a.mem * 0.05)) out.push(`Mini used about the same memory at both times, around ${bytes(b.mem)}.`);
  else { const by = mostly(a, b, "mem"); out.push(`${upper(then)}: ${bytes(Math.abs(mem))} ${more(mem > 0)} memory than ${at}${by ? `, mostly ${by}` : ""}. It was ${bytes(b.mem)}, ${was(mem > 0)} ${bytes(a.mem)}.`); }
  const cpu = b.cpu - a.cpu;
  if (Math.abs(cpu) < 5) out.push("The processor was about as busy.");
  else { const by = mostly(a, b, "cpu"); out.push(`The processor was ${cpu > 0 ? "busier" : "less busy"}: ${pct(b.cpu)} of one core, ${was(cpu > 0)} ${pct(a.cpu)}${by ? `, mostly ${by}` : ""}.`); }
  if (a.disk !== null && b.disk !== null && Math.abs(b.disk - a.disk) >= 20 * MB) out.push(`Mini's folders took ${bytes(Math.abs(b.disk - a.disk))} ${more(b.disk > a.disk)} space.`);
  return out.join(" ");
}
