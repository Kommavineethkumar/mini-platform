// What pulled you away (Labs, Focus's own `labsPulledAway` setting, off by default). Every pause of a block is noted with the time
// it began, and the person may say what it was with one press. Pure: worker.ts notes the pause, PulledAway.tsx asks and draws.
// It stays in a key of its own on this device: never in the block's record, which other apps such as Check-ins may read, and never
// in the team's room.
import { mostlyBetween } from "./bestHours";

/** The `storage.kv` key. */
export const PAUSES_KEY = "focus.pauses";
/** The most pauses kept, the own words remembered as chips, and the characters in one of them. */
export const PAUSES_MAX = 300, OWN_MAX = 3, WORDS_MAX = 40;
/** Below this a week has too few pauses to say anything about. */
export const ENOUGH_PAUSES = 5;

export const REASONS = ["asked", "message", "thought", "break", "other"] as const;
export type Reason = (typeof REASONS)[number];
/** One pause. `block` is the block's start; `end` is the end it had, which only a resume moves, so the two name the pause. */
export interface Pause { block: string; end: string; at: number; reason?: Reason; /** The person's own, with `other`. */ words?: string }
export interface Pauses { list: Pause[]; /** Newest first. */ own: string[] }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** One line, cut and never half a character. */
export const cleanWords = (v: unknown): string => [...(typeof v === "string" ? v : "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, WORDS_MAX).join("").trim();
const same = (a: { block: string; end: string }, b: { block: string; end: string }): boolean => a.block === b.block && a.end === b.end;
const sameWords = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function parsePauses(v: unknown): Pauses {
  const o = rec(v), list: Pause[] = [];
  for (const x of Array.isArray(o.list) ? o.list : []) {
    const p = rec(x);
    if (typeof p.block !== "string" || typeof p.end !== "string" || typeof p.at !== "number" || !Number.isFinite(p.at) || !p.block) continue;
    const reason = REASONS.find((r) => r === p.reason), words = reason === "other" ? cleanWords(p.words) : "", pause = { block: p.block, end: p.end };
    if (!list.some((y) => same(y, pause))) list.push({ ...pause, at: p.at, ...(reason ? { reason } : {}), ...(words ? { words } : {}) });
  }
  const own = (Array.isArray(o.own) ? o.own : []).map(cleanWords).filter(Boolean);
  return { list: list.slice(-PAUSES_MAX), own: own.slice(0, OWN_MAX) };
}
export const packPauses = (p: Pauses): unknown => (p.list.length || p.own.length ? p : undefined);

/** The pause a stored block is in, or undefined when it is not paused. */
export function pauseOf(s: { status?: string; startedAt?: string; endsAt?: string; remainingMs?: number } | undefined): Pause | undefined {
  const end = Date.parse(s?.endsAt ?? "");
  if (s?.status !== "paused" || !s.startedAt || !s.endsAt || !Number.isFinite(end)) return undefined;
  return { block: s.startedAt, end: s.endsAt, at: end - (s.remainingMs ?? 0) };
}

export const withPause = (p: Pauses, pause: Pause): Pauses => (p.list.some((x) => same(x, pause)) ? p : { ...p, list: [...p.list, pause].slice(-PAUSES_MAX) });

/** Say what a pause was. The same answer again takes it back. Own words are remembered for the next time. */
export function withReason(p: Pauses, pause: Pause, reason: Reason, words = ""): Pauses {
  const text = reason === "other" ? cleanWords(words) : "";
  const { reason: _r, words: _w, ...bare } = p.list.find((x) => same(x, pause)) ?? pause;
  const off = p.list.some((x) => same(x, pause) && x.reason === reason && sameWords(x.words ?? "", text));
  const next: Pause = off ? bare : { ...bare, reason, ...(text ? { words: text } : {}) };
  return {
    list: withPause(p, bare).list.map((x) => (same(x, pause) ? next : x)),
    own: text && !off ? [text, ...p.own.filter((o) => !sameWords(o, text))].slice(0, OWN_MAX) : p.own,
  };
}

// ------------------------------------------------------------------ the words

/** On a chip, and in a count. */
export const CHIP: Record<Reason, string> = { asked: "Someone asked", message: "A message", thought: "A thought", break: "A break", other: "Something else" };
const IN_LINE: Record<Reason, string> = { asked: "someone asked", message: "a message", thought: "a thought", break: "a break", other: "something else" };
const FOR: Record<Reason, string> = { asked: "because someone asked", message: "for messages", thought: "for thoughts", break: "for breaks", other: "for something else" };
export const timesSaid = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

interface Count { reason?: Reason; words?: string; n: number }
/** How often each answer was given, most first; pauses nobody spoke for come last. */
export function countsOf(list: readonly Pause[]): Count[] {
  const counts: Count[] = [];
  for (const p of list) {
    const c = counts.find((x) => x.reason === p.reason && sameWords(x.words ?? "", p.words ?? ""));
    if (c) c.n++; else counts.push({ ...(p.reason ? { reason: p.reason } : {}), ...(p.words ? { words: p.words } : {}), n: 1 });
  }
  return counts.sort((a, b) => Number(!a.reason) - Number(!b.reason) || b.n - a.n);
}

/** The line of one block: "Paused twice: a message, someone asked", or "" when it was not paused. */
export function blockSaid(all: readonly Pause[], block: string | undefined): string {
  const mine = all.filter((p) => p.block === block);
  if (!mine.length) return "";
  const why = countsOf(mine).filter((c) => c.reason).map((c) => `${c.words ?? IN_LINE[c.reason ?? "other"]}${c.n > 1 && c.n < mine.length ? ` ${timesSaid(c.n)}` : ""}`);
  return `Paused ${timesSaid(mine.length)}${why.length ? `: ${why.join(", ")}` : ""}`;
}

export const countWords = (c: Count): string => `${c.words ?? (c.reason ? CHIP[c.reason] : "Not said")} ${c.n}`;

/** "2 and 4 PM", "11 AM and 1 PM". */
export function between(from: string, to: string): string {
  const a = /^(\S+)(\s+\D+)$/.exec(from), b = /^\S+(\s+\D+)$/.exec(to);
  return `between ${a && b && a[2] === b[1] ? a[1] : from} and ${to}`;
}

/** A week's pauses in one sentence, or null when there are too few to say anything about. */
export function pausesSaid(list: readonly Pause[], which: "this" | "last", hourOf: (hour: number) => string): string | null {
  if (list.length < ENOUGH_PAUSES) return null;
  const [top, next] = countsOf(list), hours = new Array<number>(24).fill(0);
  for (const p of list) { const h = new Date(p.at).getHours(); hours[h] = (hours[h] ?? 0) + 1; }
  const leads = top?.reason && top.n > 1 && (!next?.reason || top.n > next.n) ? `${top.n === list.length ? "all" : top.n} of them ${top.words ? `for “${top.words}”` : FOR[top.reason]}` : "";
  const when = mostlyBetween(hours);
  return `${[`Paused ${list.length} times ${which} week`, leads, when ? `mostly ${between(hourOf(when.from), hourOf(when.to % 24))}` : ""].filter(Boolean).join(", ")}.`;
}
