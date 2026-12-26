// The note at the top of Diagnostics while one part of Mini uses more than Mini expects: which part, and, once it is over, what
// it came down to, so a person sees that what they did helped. One part at a time, and it does not swing with every reading:
// it is over only when the number has clearly fallen from its highest. Which parts are heavy is decided by core/pond.ts.
import { bytes, cpu as pct } from "./format";
import { PLURAL_KINDS, type Creature, type HeavyReason } from "./pond";

export interface BusyNote {
  id: string;
  name: string;
  kind: Creature["kind"];
  /** What made it heavy when the note came up. */
  reason: HeavyReason;
  /** The highest seen while it was heavy, and the number now: bytes, or percent of one core for `processor`. */
  most: number;
  now: number;
  over: boolean;
}

export interface BusyState { note: BusyNote | null; /** Parts whose note was closed while they were heavy; asked about again only after they calm down. */ closed: readonly string[] }
export const QUIET: BusyState = { note: null, closed: [] };

/** Over once it is this share of its highest, or less. */
const FALLEN = 0.8;

/** One high reading is not a busy half minute: processor use counts once there are a few readings behind it. */
const READINGS = 5;
/** More memory than Mini expects of a part is worth a person's attention only when it is also this share of the computer's. */
const NOTICED = 0.05;
const isHeavy = (c: Creature, total: number) => c.heavy && (c.reasons[0] === "processor" ? c.trend.length >= READINGS : c.reasons[0] !== "memory" || c.rssBytes >= total * NOTICED);

const numberOf = (c: Creature, reason: HeavyReason) => (reason === "processor" ? c.cpuRecent : c.rssBytes);

/** The next state for one reading. Returns the same object when nothing changed. `parts`: every part, heaviest first. `total`: this computer's memory, when it is known. */
export function nextBusy(s: BusyState, parts: readonly Creature[], total = 0): BusyState {
  const heavy = parts.filter((c) => isHeavy(c, total));
  const still = s.closed.filter((id) => heavy.some((c) => c.id === id));
  const closed = still.length === s.closed.length ? s.closed : still;
  const was = s.note;
  let note: BusyNote | null = null;
  if (was) {
    const c = parts.find((p) => p.id === was.id);
    const now = c ? numberOf(c, was.reason) : 0;
    const most = was.over ? was.most : Math.max(was.most, now);
    const over = !c?.heavy && (was.over || now <= most * FALLEN);
    // Memory that stopped growing and stayed is no longer news, and there is nothing it came down to.
    const gone = !over && !c?.heavy && was.reason === "growing";
    if (!gone) note = now === was.now && most === was.most && over === was.over ? was : { ...was, now, most, over };
  }
  if (!note || note.over) {
    const c = heavy.find((p) => !closed.includes(p.id));
    const reason = c?.reasons[0];
    if (c && reason) { const n = numberOf(c, reason); note = { id: c.id, name: c.name, kind: c.kind, reason, most: n, now: n, over: false }; }
  }
  return note === s.note && closed === s.closed ? s : { note, closed };
}

/** The person closed the note. */
export const closeBusy = (s: BusyState): BusyState => (s.note ? { note: null, closed: s.note.over ? s.closed : [...s.closed, s.note.id] } : s);

const many = (n: BusyNote) => PLURAL_KINDS.has(n.kind);

export function busyTitle(n: BusyNote): string {
  const be = many(n) ? "are" : "is";
  // Mini's own part is only one of the parts on this page, and its number is not the total the Memory tile shows.
  if (n.kind === "host" && !n.over) return n.reason === "processor" ? "Mini itself is keeping the processor busy." : n.reason === "growing" ? "Mini itself is using more and more memory." : "Mini itself is using a lot of memory.";
  if (n.over) return `${n.name} ${be} back to normal.`;
  if (n.reason === "processor") return `${n.name} ${be} keeping the processor busy.`;
  if (n.reason === "growing") return `${n.name} ${be} using more and more memory.`;
  return `${n.name} ${be} using a lot of memory.`;
}

/** The number now; once over, against the highest. */
export function busyFigure(n: BusyNote): string {
  if (n.reason === "processor") return n.over ? `${pct(n.now)} of one processor core now, down from ${pct(n.most)}.` : `${pct(n.now)} of one processor core over the last half minute.`;
  if (!n.over) return `${bytes(n.now)} of memory now.`;
  return n.now > 0 ? `${bytes(n.now)} of memory now, ${bytes(n.most - n.now)} less than at its highest.` : `It gave back ${bytes(n.most)} of memory.`;
}
