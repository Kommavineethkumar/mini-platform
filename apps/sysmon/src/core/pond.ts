// System Monitor as a pond (Labs, System Monitor's own `labsPond` setting). Each part of Mini the host already measures (the
// process groups of host.metrics: Mini itself, web pages, browser engines, app helpers, terminals) becomes a creature in a
// pond. Size is its memory, ripples its processor use; a part that uses more than Mini expects sinks and glows warm, and
// every creature carries a plain sentence of what it is using and why it might be heavy. Pure: no network, no model, only
// the snapshot and the short history this view already holds. "More than Mini expects" compares with fixed shipped
// defaults, not with this computer's own history, and the words say so.
import { appName, bytes, cpu as pct, duration, plural } from "./format";
import { groupName, type Point } from "./model";
import type { MetricsGroup, MetricsGroupKind, MetricsSnapshot } from "./types";

/** System Monitor's own setting that turns the pond on (Settings › Labs, "System Monitor as a pond"). */
export const POND_LAB = "labsPond";
export function pondLab(settings: unknown): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[POND_LAB] === true;
}

/** Memory Mini expects each kind of part to stay under, before it calls it heavy. Shipped defaults, not learned. */
export const USUAL_MEMORY: Record<MetricsGroupKind, number> = {
  host: 500 * 1024 ** 2,
  webview: 1024 ** 3,
  engine: 1.5 * 1024 ** 3,
  service: 400 * 1024 ** 2,
  terminal: 1024 ** 3,
  other: 400 * 1024 ** 2,
};
/** Percent of one core, averaged over the last half minute, above which a part is busy. */
export const BUSY_CPU = 50;
/** A part also counts as heavy when it alone holds this share of the computer's memory. */
export const MEMORY_SHARE = 0.25;
/** Growth over the history this view holds that counts as "growing": at least this much, and at least half again. */
export const GROWTH_BYTES = 200 * 1024 ** 2;
/** About thirty seconds at the host's two-second poll. */
export const RECENT_SAMPLES = 15;
/** The pond draws at most this many creatures (the biggest by memory); the list always has every part. */
export const POND_MAX = 12;

export type HeavyReason = "memory" | "processor" | "growing";
export type Form = "fish" | "stone";

export interface Creature {
  id: string;
  name: string;
  kind: MetricsGroupKind;
  /** A fish moves (it is using the processor); a stone rests. */
  form: Form;
  cpu: number;
  /** Processor use averaged over the last half minute (the current reading when there is no history yet). */
  cpuRecent: number;
  rssBytes: number;
  processes: number;
  /** 0.3 to 1: the creature's size against the biggest part, by memory. */
  size: number;
  /** 0 still water to 3 fast rings, from recent processor use. */
  ripple: 0 | 1 | 2 | 3;
  /** 0 the surface to 1 the bottom. Heavy parts sink. */
  depth: number;
  /** 0 to 1 across the pond, steady for a part while its siblings stay the same. */
  x: number;
  heavy: boolean;
  reasons: HeavyReason[];
  /** What it is using, and whether that is more than Mini expects, in one or two plain sentences. */
  sentence: string;
  /** What this part is and why it might be heavy. */
  about: string;
  /** Memory in the history window, oldest first, for its trend line. */
  trend: number[];
  /** Memory growth over the history window (0 when it shrank or there is too little history). */
  grewBytes: number;
  grewOverMs: number;
}

export interface Pond {
  /** Every part of Mini, heaviest first, then by memory. */
  creatures: Creature[];
  /** The ones drawn in the pond (at most POND_MAX). */
  drawn: Creature[];
  heavy: Creature[];
  /** The sentence that leads, before any picture: the culprit when something is heavy, otherwise how calm Mini is. */
  lead: string;
  /** Said under the lead when anything is heavy: what "more than Mini expects" compares with. */
  basis: string | null;
}

export const PLURAL_KINDS: ReadonlySet<MetricsGroupKind> = new Set(["webview", "terminal", "other"]);
const verb = (k: MetricsGroupKind, one: string, many: string) => (PLURAL_KINDS.has(k) ? many : one);

/** How Mini names the kind in "more than Mini expects for …". */
const KIND_NOUN: Record<MetricsGroupKind, string> = {
  host: "Mini itself",
  webview: "web pages",
  engine: "a browser engine",
  service: "an app helper",
  terminal: "terminals",
  other: "helper programs",
};

/** What each kind of part is, and what tends to make it heavy. */
export const ABOUT: Record<MetricsGroupKind, string> = {
  host: "This is Mini itself: its windows, panes and sidebar, and the apps it hosts. More open panes and apps hold more memory.",
  webview: "These are the apps and pages you have open in Mini, counted together. Many at once, or a busy one such as a video, a map or a large document, use the most.",
  engine: "A browser engine runs the tabs you open with it. Every open tab adds memory, and a busy page keeps the processor working.",
  service: "This is a helper program an app started to work in the background for it. It gets heavy when that app has a lot to do.",
  terminal: "What you run in Mini's terminals is counted here. A build, a test run or a server can be heavy for a while.",
  other: "Other programs Mini started, counted together.",
};

function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function rippleOf(cpu: number): 0 | 1 | 2 | 3 {
  if (cpu < 1) return 0;
  if (cpu < 10) return 1;
  if (cpu < BUSY_CPU * 0.8) return 2;
  return 3;
}

interface Measured { g: MetricsGroup; name: string; cpuRecent: number; trend: number[]; grewBytes: number; grewOverMs: number; reasons: HeavyReason[]; weight: number }

function measure(g: MetricsGroup, hist: readonly Point[], totalMemory: number, name: (g: MetricsGroup) => string): Measured {
  const seen: { t: number; cpu: number; rss: number }[] = [];
  for (const p of hist) { const v = p.g[g.id]; if (v) seen.push({ t: p.t, cpu: v[0], rss: v[1] }); }
  const recent = seen.slice(-RECENT_SAMPLES).map((v) => v.cpu);
  const cpuRecent = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : g.cpu;
  const trend = seen.map((v) => v.rss);
  let grewBytes = 0, grewOverMs = 0;
  const first = seen[0], last = seen[seen.length - 1];
  if (seen.length >= 5 && first && last) {
    const from = first.rss, to = last.rss;
    if (to > from) { grewBytes = to - from; grewOverMs = last.t - first.t; }
    if (!(grewBytes >= GROWTH_BYTES && to >= from * 1.5)) { grewBytes = 0; grewOverMs = 0; }
  }
  const usual = USUAL_MEMORY[g.kind];
  const reasons: HeavyReason[] = [];
  if (g.rssBytes > usual || (totalMemory > 0 && g.rssBytes > totalMemory * MEMORY_SHARE)) reasons.push("memory");
  if (cpuRecent >= BUSY_CPU) reasons.push("processor");
  if (grewBytes > 0) reasons.push("growing");
  // 1 is "as much as Mini expects"; above 1 is heavy.
  const weight = Math.max(g.rssBytes / usual, cpuRecent / BUSY_CPU, grewBytes > 0 ? 1 : 0);
  return { g, name: name(g), cpuRecent, trend, grewBytes, grewOverMs, reasons, weight };
}

function usageWords(m: Measured): string {
  const { g } = m;
  const procs = g.processes > 1 ? `, across ${plural(g.processes, "process", "processes")}` : "";
  return `${m.name} ${verb(g.kind, "is", "are")} using ${bytes(g.rssBytes)} of memory and ${pct(m.cpuRecent)} of one processor core${procs}.`;
}

function reasonWords(m: Measured, totalMemory: number): string[] {
  const out: string[] = [];
  const { g } = m;
  if (m.reasons.includes("memory")) {
    out.push(g.rssBytes > USUAL_MEMORY[g.kind]
      ? `That is more memory than Mini expects for ${KIND_NOUN[g.kind]} (about ${bytes(USUAL_MEMORY[g.kind])}).`
      : `That is more than a quarter of this computer's ${bytes(totalMemory)} of memory.`);
  }
  if (m.reasons.includes("processor")) out.push(`${verb(g.kind, "It has", "They have")} kept the processor busy for the last half minute.`);
  if (m.reasons.includes("growing")) out.push(`${verb(g.kind, "Its", "Their")} memory grew by ${bytes(m.grewBytes)} in the last ${duration(m.grewOverMs)}.`);
  return out;
}

/** The pond for one snapshot and the history this view holds. */
export function pondOf(snap: MetricsSnapshot, hist: readonly Point[], name: (g: MetricsGroup) => string = (g) => groupName(g, appName)): Pond {
  const total = snap.host.totalMemoryBytes;
  const measured = snap.groups.map((g) => measure(g, hist, total, name));
  const maxRss = Math.max(256 * 1024 ** 2, ...snap.groups.map((g) => g.rssBytes));
  // Steady places across the pond: the order of ids, nudged a little by each id's hash, so a creature does not jump
  // when another one grows.
  const byId = [...measured].sort((a, b) => (a.g.id < b.g.id ? -1 : a.g.id > b.g.id ? 1 : 0));
  const xOf = new Map(byId.map((m, i) => [m.g.id, clamp((i + 0.5 + (hashUnit(m.g.id) - 0.5) * 0.5) / byId.length, 0.06, 0.94)]));

  const creatures: Creature[] = measured.map((m) => {
    const heavy = m.reasons.length > 0;
    const words = [usageWords(m), ...(heavy ? reasonWords(m, total) : [m.cpuRecent < 0.5 ? "Resting, within what Mini expects." : "Within what Mini expects."])];
    return {
      id: m.g.id,
      name: m.name,
      kind: m.g.kind,
      form: m.cpuRecent < 0.5 ? "stone" : "fish",
      cpu: m.g.cpu,
      cpuRecent: m.cpuRecent,
      rssBytes: m.g.rssBytes,
      processes: m.g.processes,
      size: clamp(Math.sqrt(m.g.rssBytes / maxRss), 0.3, 1),
      ripple: rippleOf(m.cpuRecent),
      depth: heavy ? clamp(0.8 + 0.05 * Math.min(2, m.weight - 1), 0.8, 0.9) : 0.14 + 0.56 * clamp(m.weight, 0, 1),
      x: xOf.get(m.g.id) ?? 0.5,
      heavy,
      reasons: m.reasons,
      sentence: words.join(" "),
      about: ABOUT[m.g.kind],
      trend: m.trend,
      grewBytes: m.grewBytes,
      grewOverMs: m.grewOverMs,
    };
  });
  const weightOf = new Map(measured.map((m) => [m.g.id, m.weight]));
  const w = (c: Creature) => weightOf.get(c.id) ?? 0;
  creatures.sort((a, b) => Number(b.heavy) - Number(a.heavy) || (b.heavy ? w(b) - w(a) : 0) || b.rssBytes - a.rssBytes || (a.id < b.id ? -1 : 1));
  const heavy = creatures.filter((c) => c.heavy);
  // A heavy part is always in the pond, whatever its memory; the rest fill it biggest first.
  const drawn = [...heavy, ...[...creatures].filter((c) => !c.heavy).sort((a, b) => b.rssBytes - a.rssBytes)].slice(0, POND_MAX);

  return { creatures, drawn, heavy, lead: leadOf(snap, creatures, heavy), basis: heavy.length ? "“More than Mini expects” compares with Mini's shipped defaults, not with this computer's own history." : null };
}

function leadOf(snap: MetricsSnapshot, all: Creature[], heavy: Creature[]): string {
  const c = heavy[0];
  if (c) {
    const r = c.reasons[0];
    const what = r === "memory" ? `${c.name} ${verb(c.kind, "is", "are")} using ${bytes(c.rssBytes)} of memory, more than Mini expects.`
      : r === "processor" ? `${c.name} ${verb(c.kind, "has", "have")} kept the processor busy, at ${pct(c.cpuRecent)} of one core for the last half minute.`
      : `${c.name.endsWith("s") ? `${c.name}'` : `${c.name}'s`} memory grew by ${bytes(c.grewBytes)} in the last ${duration(c.grewOverMs)}, to ${bytes(c.rssBytes)}.`;
    const more = heavy.length > 1 ? ` ${heavy.length - 1 === 1 ? "One more part of Mini is" : `${heavy.length - 1} more parts of Mini are`} heavy too.` : "";
    return what + more;
  }
  const big = [...all].sort((a, b) => b.rssBytes - a.rssBytes)[0];
  if (!big) return "Mini has not reported any of its parts yet.";
  return `Calm. Mini is using ${pct(snap.totals.cpu)} of one processor core and ${bytes(snap.totals.rssBytes)} of memory; ${big.name} ${verb(big.kind, "holds", "hold")} the most, ${bytes(big.rssBytes)}.`;
}
