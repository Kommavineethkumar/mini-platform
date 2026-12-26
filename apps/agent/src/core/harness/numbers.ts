// Targets: a line the person writes ("Opens in under 200 ms") read as a number to reach, and what the readings say of it. All by
// rule, so the same line and the same readings always give the same answer. Pure.
import type { Better, Reading, Target } from "./types";

const NUM = String.raw`(\d[\d,.]*\d|\d)`;
const UNIT = String.raw`(?:\s?(%|[a-zA-Zµ]{1,12}(?:\/[a-zA-Z]{1,6})?))?`;
const LOWER = /\b(?:under|below|less than|at most|no more than|within|faster than|smaller than|fewer than|max(?:imum)?(?: of)?|down to)\b|<=?|≤/i;
const HIGHER = /\b(?:over|above|more than|at least|no less than|higher than|min(?:imum)?(?: of)?)\b|>=?|≥/i;
const GOAL = new RegExp(String.raw`(${LOWER.source}|${HIGHER.source})\s*${NUM}${UNIT}`, "i");
const FROM_TO = new RegExp(String.raw`\bfrom\s+${NUM}${UNIT}\s+to\s+${NUM}${UNIT}`, "i");
const PERCENT = new RegExp(String.raw`\b(?:by\s+)?(?:at least\s+)?${NUM}\s?(?:%|percent)\s*(faster|quicker|less|lower|smaller|fewer|more|higher)?`, "i");
const DOWNWARD = /\b(?:cut|reduce|lower|shrink|drop|decrease|faster|quicker|less|smaller|fewer|speed up)\b/i;
const UPWARD = /\b(?:raise|increase|grow|more|higher)\b/i;
/** Words after a number that belong to the sentence and are no unit. */
const NOT_UNIT = /^(?:and|or|on|in|for|to|the|a|an|when|with|per|at|of|is|while|after|before|if|by|from)$/i;

/** "1,200" is 1200, "1,5" is 1.5, "1.2" is 1.2. */
export function readNumber(s: string): number {
  const t = s.replace(/[.,]+$/, "");
  const grouped = /^\d{1,3}(?:,\d{2,3})+(?:\.\d+)?$/.test(t);
  return Number(grouped ? t.replace(/,/g, "") : t.replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, ""));
}

const unitOf = (u: string | undefined): string | undefined => (u && !NOT_UNIT.test(u) ? u : undefined);

/** What one unit is in its family's smallest: only readings of one family can be compared. */
const FAMILY: Readonly<Record<string, [string, number]>> = {
  ns: ["t", 1e-6], us: ["t", 1e-3], "µs": ["t", 1e-3], ms: ["t", 1], s: ["t", 1000], sec: ["t", 1000], secs: ["t", 1000], second: ["t", 1000], seconds: ["t", 1000], min: ["t", 60_000], mins: ["t", 60_000], minute: ["t", 60_000], minutes: ["t", 60_000],
  b: ["b", 1], bytes: ["b", 1], kb: ["b", 1000], kib: ["b", 1024], mb: ["b", 1e6], mib: ["b", 1024 ** 2], gb: ["b", 1e9], gib: ["b", 1024 ** 3],
};
/** `n` of `from` in `to`; undefined when the two are different things. A missing unit is taken as the same. */
export function convert(n: number, from: string | undefined, to: string | undefined): number | undefined {
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return n;
  const a = FAMILY[from.toLowerCase()], b = FAMILY[to.toLowerCase()];
  return a && b && a[0] === b[0] ? (n * a[1]) / b[1] : undefined;
}

/** A short stable id for a label, so readings stay with a target whose number was changed. */
const idOf = (label: string): string => {
  let h = 5381;
  for (const c of label.toLowerCase()) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `t${h.toString(36)}`;
};
const clean = (s: string): string => s.replace(/\s+/g, " ").replace(/^[\s:,.–-]+|[\s:,.–-]+$/g, "").replace(/\s+(?:in|is|to|of|should be|must be|be|stays?|takes?)$/i, "").trim();

/** One line as a target. A line without a number it can read is still a target: it says that it has none. */
export function readTarget(line: string): Target | undefined {
  const text = line.replace(/\s+/g, " ").replace(/^[-*•]\s*/, "").trim().slice(0, 200);
  if (!text) return undefined;
  const make = (label: string, rest: Omit<Partial<Target>, "id" | "text" | "label" | "readings">): Target => {
    const l = clean(label) || text;
    return { id: idOf(l), text, label: l.charAt(0).toUpperCase() + l.slice(1), ...rest, readings: [] };
  };
  const ft = FROM_TO.exec(text);
  if (ft) {
    const unit = unitOf(ft[4]) ?? unitOf(ft[2]), a = convert(readNumber(ft[1]!), unitOf(ft[2]) ?? unit, unit), goal = readNumber(ft[3]!);
    return make(text.slice(0, ft.index) + text.slice(ft.index + ft[0].length), { ...(unit ? { unit } : {}), goal, ...(a !== undefined && a !== goal ? { better: goal < a ? "lower" as const : "higher" as const } : {}) });
  }
  const g = GOAL.exec(text);
  if (g) {
    const unit = unitOf(g[3]);
    return make(text.slice(0, g.index) + (unit || !g[3] ? text.slice(g.index + g[0].length) : ` ${g[3]}${text.slice(g.index + g[0].length)}`), { ...(unit ? { unit } : {}), goal: readNumber(g[2]!), better: LOWER.test(g[1]!) ? "lower" : "higher" });
  }
  const p = PERCENT.exec(text);
  if (p) {
    const dir: Better | undefined = DOWNWARD.test(p[2] ?? text) ? "lower" : UPWARD.test(p[2] ?? text) ? "higher" : undefined;
    if (dir) return make((text.slice(0, p.index) + text.slice(p.index + p[0].length)).replace(/^\s*(?:cut|reduce|lower|shrink|raise|increase|make)\s+/i, ""), { byPercent: readNumber(p[1]!), better: dir });
  }
  return make(text, { ...(DOWNWARD.test(text) ? { better: "lower" as const } : UPWARD.test(text) ? { better: "higher" as const } : {}) });
}

/** The targets of what is written now, each with the readings it had. */
export function readTargets(lines: string, was: readonly Target[] = []): Target[] {
  const out = new Map<string, Target>();
  for (const line of lines.split("\n").slice(0, 40)) {
    const t = readTarget(line);
    if (t && !out.has(t.id) && out.size < 8) out.set(t.id, { ...t, readings: was.find((w) => w.id === t.id)?.readings ?? [] });
  }
  return [...out.values()];
}

export const median = (v: readonly number[]): number | undefined => {
  if (!v.length) return undefined;
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
};
/** How far apart the runs are, as a part of their middle. */
export const spread = (v: readonly number[]): number => { const m = median(v); return v.length < 2 || !m ? 0 : (Math.max(...v) - Math.min(...v)) / Math.abs(m); };

/** Runs within a tenth of each other are steady, from three runs on. Judgement calls, not measurements. */
export const STEADY = 0.1, ENOUGH_RUNS = 3;

export type Standing = "reached" | "closer" | "same" | "worse" | "started" | "none";
export interface Stand {
  standing: Standing;
  before?: number;
  now?: number;
  /** The number to reach, worked out from the first reading when it was a part of it. */
  goal?: number;
  /** All the numbers behind it stand in the result of a step. */
  measured: boolean;
  runs: number;
  /** The widest spread of the two sets of runs. */
  spread: number;
}

const all = (r: readonly Reading[]): number[] => r.flatMap((x) => x.values);

/** Where a target stands: the middle of the first readings against the middle of the last try's. */
export function standOf(t: Pick<Target, "goal" | "byPercent" | "better" | "readings">): Stand {
  const before = t.readings.filter((r) => r.when === "before"), after = t.readings.filter((r) => r.when === "after");
  const last = after.at(-1), now = last ? after.filter((r) => r.change === last.change) : [];
  const b = median(all(before)), n = median(all(now)), used = [...before, ...now];
  const goal = t.goal ?? (t.byPercent !== undefined && b !== undefined && t.better ? b * (1 + (t.better === "lower" ? -1 : 1) * (t.byPercent / 100)) : undefined);
  const wide = Math.max(spread(all(before)), spread(all(now)));
  const base = { ...(b !== undefined ? { before: b } : {}), ...(n !== undefined ? { now: n } : {}), ...(goal !== undefined ? { goal } : {}), measured: used.length > 0 && used.every((r) => !!r.step), runs: now.length ? all(now).length : all(before).length, spread: wide };
  if (n === undefined) return { ...base, standing: b === undefined ? "none" : "started" };
  const better = t.better ?? (goal !== undefined && b !== undefined ? (goal < b ? "lower" : "higher") : undefined);
  if (goal !== undefined && better && (better === "lower" ? n <= goal : n >= goal)) return { ...base, standing: "reached" };
  if (b === undefined || !better) return { ...base, standing: "started" };
  // A difference inside the spread of the runs is noise. With one run each nobody knows the spread, so a small one counts as none.
  const noise = Math.max(wide, 0.03) * Math.abs(b), gain = better === "lower" ? b - n : n - b;
  return { ...base, standing: Math.abs(gain) <= noise ? "same" : gain > 0 ? "closer" : "worse" };
}

/** A number as a person reads it: three figures, no tail of zeros. */
export function sayNumber(n: number, unit?: string): string {
  const abs = Math.abs(n), s = abs >= 100 || Number.isInteger(n) ? String(Math.round(n)) : abs >= 10 ? n.toFixed(1) : n.toFixed(2);
  const short = s.includes(".") ? s.replace(/\.?0+$/, "") : s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return unit ? `${short}${unit === "%" ? "" : " "}${unit}` : short;
}

/** Whether a number stands in a text, as it is or with its thousands marked. "12" does not stand in "312" or "12.5". */
export function numberIn(text: string, n: number): boolean {
  const forms = new Set([String(n), n.toFixed(1), n.toFixed(2), n.toFixed(3), String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")].filter((f) => readNumber(f.replace(/^-/, "")) === Math.abs(n)));
  return [...forms].some((f) => new RegExp(String.raw`(?<![\d.,])${f.replace(/[.+-]/g, "\\$&")}(?!\d|[.,]\d)`).test(text));
}
