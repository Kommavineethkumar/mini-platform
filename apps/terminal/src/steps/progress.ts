// Labs, Work through a note's commands: how far a note is, step by step, and what of that is kept. Pure: no DOM, no SDK. The steps
// themselves are the note's (@mini/kit/src/noteSteps); this only says what became of each. Every change gives a new `Progress`.
import { elapsed, took } from "../cmdStatus";
import { coverText } from "../commandShare";
import { isSecretLine } from "../history";
import { keepableCommand } from "../setups";

/** `put`: at the prompt, waiting for the person's Enter. */
export type StepState = "todo" | "put" | "running" | "done" | "failed" | "skipped";
export interface StepNow {
  state: StepState;
  /** Null: it was stopped, or the shell gave no code. */
  exit?: number | null;
  took?: number;
  startedAt?: number;
  /** The person changed the command before Enter: what ran, "" when its text is not kept. */
  ran?: string;
  /** Ticked by the person. */
  byHand?: true;
  /** The person went on while it ran (a server). */
  left?: true;
}
export interface Progress {
  steps: StepNow[];
  /** The step with the buttons; -1 once nothing is left to do. */
  current: number;
}

export const begin = (n: number): Progress => ({ steps: Array.from({ length: n }, () => ({ state: "todo" as const })), current: n ? 0 : -1 });

const waits = (s: StepNow | undefined): boolean => !!s && (s.state === "todo" || s.state === "put" || s.state === "failed");
/** What to do after step `i`: the next one that waits, else the first one that was passed over. */
export function nextAfter(p: Progress, i: number): number {
  const after = p.steps.findIndex((s, k) => k > i && waits(s));
  return after >= 0 ? after : p.steps.findIndex(waits);
}
const at = (p: Progress, i: number, now: StepNow): Progress => ({ ...p, steps: p.steps.map((s, k) => (k === i ? now : s)) });
/** Step `i` is dealt with: when it was the current one, the next one is. */
const past = (p: Progress, i: number, now: StepNow): Progress => { const next = at(p, i, now); return p.current === i ? { ...next, current: nextAfter(next, i) } : next; };

/** Only one command waits at a prompt: another step that did goes back to waiting its turn. */
export const put = (p: Progress, i: number): Progress => ({ current: i, steps: p.steps.map((s, k) => (k === i ? { state: "put" } : s.state === "put" ? { state: "todo" } : s)) });
export const unput = (p: Progress, i: number): Progress => (p.steps[i]?.state === "put" ? at(p, i, { state: "todo" }) : p);
export const pick = (p: Progress, i: number): Progress => (p.steps[i] ? { ...p, current: i } : p);
export const skip = (p: Progress, i: number): Progress => past(p, i, { state: "skipped" });
export const tick = (p: Progress, i: number): Progress => past(p, i, { state: "done", byHand: true });
export const started = (p: Progress, i: number, startedAt: number | null, ran?: string): Progress =>
  at(p, i, { state: "running", ...(startedAt !== null ? { startedAt } : {}), ...(ran !== undefined ? { ran } : {}) });
/** Go on while step `i` still runs. */
export const goOn = (p: Progress, i: number): Progress => { const s = p.steps[i]; return s?.state === "running" ? past(p, i, { ...s, left: true }) : p; };

/** Stopped with Ctrl+C or a signal from the person, not a failure of its own. */
const stopped = (exit: number | null | undefined): boolean => exit === null || exit === 130 || exit === 143;
export function ended(p: Progress, i: number, exit: number | null, ms: number | null, ran?: string): Progress {
  const was = p.steps[i];
  if (!was) return p;
  // Something the person went on past (a server) and stopped later has done its part.
  const ok = exit === 0 || (!!was.left && stopped(exit));
  const now: StepNow = { state: ok ? "done" : "failed", exit, ...(ms !== null ? { took: ms } : {}), ...(ran !== undefined ? { ran } : {}), ...(was.left ? { left: true } : {}) };
  return ok ? past(p, i, now) : at(p, i, now);
}

// ---- in words

export interface Tally { total: number; done: number; skipped: number; failed: number; running: number; /** Nothing waits for the person any more. */ over: boolean; /** Ms the commands took together. */ took: number }
export function tally(p: Progress): Tally {
  const n = (state: StepState) => p.steps.filter((s) => s.state === state).length;
  return {
    total: p.steps.length, done: n("done"), skipped: n("skipped"), failed: n("failed"), running: n("running"),
    over: p.steps.length > 0 && !p.steps.some((s) => waits(s) || (s.state === "running" && !s.left)), took: p.steps.reduce((sum, s) => sum + (s.took ?? 0), 0),
  };
}
const steps = (n: number): string => `${n} ${n === 1 ? "step" : "steps"}`;
/** "All 5 steps done · 3m 20s", "4 of 5 steps done, 1 skipped · 3m". */
export function overWords(t: Tally): string {
  const rest = [t.skipped ? `${t.skipped} skipped` : "", t.running ? `${t.running} still running` : ""].filter(Boolean);
  const done = t.done === t.total ? (t.total === 1 ? "The step is done" : `All ${steps(t.total)} done`) : [`${t.done} of ${steps(t.total)} done`, ...rest].join(", ");
  return t.took >= 1000 ? `${done} · ${took(t.took)}` : done;
}

export type StateKind = "progress" | "ok" | "danger" | "neutral";
/** How a step stands, for the right of its row. Null while there is nothing to say. */
export function stateWords(s: StepNow, now: number): { word: string; kind: StateKind } | null {
  const time = s.took === undefined ? "" : ` · ${took(s.took)}`;
  switch (s.state) {
    case "todo": return null;
    case "put": return { word: "At the prompt", kind: "progress" };
    case "running": return { word: s.startedAt === undefined ? "Running" : `Running ${elapsed(Math.max(0, now - s.startedAt))}`, kind: "progress" };
    case "skipped": return { word: "Skipped", kind: "neutral" };
    case "failed": return stopped(s.exit) ? { word: `Stopped${time}`, kind: "neutral" } : { word: `Failed · exit ${s.exit}`, kind: "danger" };
    case "done": return s.left && s.exit !== 0 ? { word: `${s.exit === undefined ? "Started" : "Stopped"}${time}`, kind: "neutral" } : { word: `Done${time}`, kind: "ok" };
  }
}
export const wasStopped = (s: StepNow): boolean => s.state === "failed" && stopped(s.exit);

// ---- is what ran the step?

const flat = (s: string): string => s.replace(/\\\n/g, " ").replace(/[\s;]+/g, " ").trim();
const bare = (s: string): string[] => flat(s).replace(/^(?:(?:sudo|time|command)\s+(?:-\w+\s+)*|[A-Za-z_]\w*=\S*\s+)+/, "").split(" ");

/**
 * What the shell ran, held against what was put there. `changed` when the person edited it: the same program and most of its words, or
 * all of them with more around. Anything else (null) is another command, and says nothing about the step.
 */
export function sameRun(asked: string, ran: string): "same" | "changed" | null {
  // A shell's history writes a command of several lines on one, with ; between them.
  if (flat(asked) === flat(ran)) return "same";
  const a = bare(asked), b = bare(ran);
  if (a.length > 1 && ` ${b.join(" ")} `.includes(` ${a.join(" ")} `)) return "changed";
  if (a[0] !== b[0]) return null;
  const left = [...b];
  const common = a.filter((w) => { const k = left.indexOf(w); if (k >= 0) left.splice(k, 1); return k >= 0; }).length;
  return common === a.length || common * 2 > Math.max(a.length, b.length) ? "changed" : null;
}

// ---- what is kept

export const KEPT_KEY = "note-steps/v1";
export const KEPT_NOTES = 20;
const RAN_MAX = 500;

/** May the text of this command be written down? */
export const keepable = (command: string): boolean =>
  !isSecretLine(command) && coverText(command).n === 0 && command.split("\n").every((l) => !l.trim() || keepableCommand(l) !== null);

/** `c`: a digest of the command, to know it again when the note has changed. Absent for one that may hold a secret. */
interface KeptStep { i: number; c?: string; s: "done" | "failed" | "skipped"; e?: number | null; t?: number; r?: string; h?: true; l?: true }
export interface KeptNote { id: string; at: number; steps: KeptStep[] }

/** cyrb53: tells a note's commands apart. Not a secret's keeper, which is why those are left out. */
function digest(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** One name for each step: its command, and which of the same ones it is. */
function names(commands: readonly string[]): (string | null)[] {
  const seen = new Map<string, number>();
  return commands.map((c) => {
    if (!keepable(c)) return null;
    const n = (seen.get(c) ?? 0) + 1;
    seen.set(c, n);
    return `${digest(c)}${n > 1 ? `.${n}` : ""}`;
  });
}

export function keep(id: string, commands: readonly string[], p: Progress, now: number): KeptNote {
  const name = names(commands);
  return { id, at: now, steps: p.steps.flatMap((s, i): KeptStep[] => {
    // Closing Mini ends what waits at a prompt. Something left running was started, and that is all that will be known.
    const state = s.state === "running" ? (s.left ? "done" : null) : s.state === "todo" || s.state === "put" ? null : s.state;
    if (!state) return [];
    const c = name[i];
    return [{ i, ...(c ? { c } : {}), s: state, ...(s.exit !== undefined ? { e: s.exit } : {}), ...(s.took !== undefined ? { t: s.took } : {}),
      ...(s.ran !== undefined ? { r: keepable(s.ran) ? s.ran.slice(0, RAN_MAX) : "" } : {}), ...(s.byHand ? { h: true as const } : {}), ...(s.left ? { l: true as const } : {}) }];
  }) };
}

/** Put results beside the steps they belong to: the same command, wherever it stands in the note now. */
function place(total: number, found: (i: number) => StepNow | undefined): Progress {
  const p = begin(total);
  p.steps = p.steps.map((s, i) => found(i) ?? s);
  return { ...p, current: nextAfter(p, -1) };
}
export function restore(kept: KeptNote | undefined, commands: readonly string[]): Progress {
  const name = names(commands), by = new Map(kept?.steps.flatMap((s) => (s.c ? [[s.c, s] as const] : [])));
  return place(commands.length, (i) => {
    const c = name[i], k = c ? by.get(c) : kept?.steps.find((s) => !s.c && s.i === i);
    return k && { state: k.s, ...(k.e !== undefined ? { exit: k.e } : {}), ...(k.t !== undefined ? { took: k.t } : {}), ...(k.r !== undefined ? { ran: k.r } : {}), ...(k.h ? { byHand: true as const } : {}), ...(k.l ? { left: true as const } : {}) };
  });
}
/** The note changed: `to[i]` says where step `i` stands now, or undefined when it is gone. */
export function carry(p: Progress, from: readonly string[], commands: readonly string[]): { p: Progress; to: (number | undefined)[] } {
  const order = (list: readonly string[]) => { const n = new Map<string, number>(); return list.map((c) => { const k = (n.get(c) ?? 0) + 1; n.set(c, k); return `${k} ${c}`; }); };
  const now = order(commands), to = order(from).map((c) => { const i = now.indexOf(c); return i < 0 ? undefined : i; });
  const next = place(commands.length, (i) => { const was = to.indexOf(i); return was < 0 ? undefined : p.steps[was]; });
  const current = to[p.current];
  return { to, p: current === undefined ? next : { ...next, current } };
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function readKept(raw: unknown): KeptNote[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, KEPT_NOTES).flatMap((n): KeptNote[] => {
    if (!isRec(n) || typeof n.id !== "string" || typeof n.at !== "number" || !Array.isArray(n.steps)) return [];
    const list = n.steps.slice(0, 100).flatMap((s): KeptStep[] => {
      if (!isRec(s) || typeof s.i !== "number" || (s.s !== "done" && s.s !== "failed" && s.s !== "skipped")) return [];
      return [{ i: s.i, s: s.s, ...(typeof s.c === "string" ? { c: s.c } : {}), ...(typeof s.e === "number" || s.e === null ? { e: s.e } : {}), ...(typeof s.t === "number" && s.t >= 0 ? { t: s.t } : {}),
        ...(typeof s.r === "string" ? { r: s.r.slice(0, RAN_MAX) } : {}), ...(s.h === true ? { h: true as const } : {}), ...(s.l === true ? { l: true as const } : {}) }];
    });
    return [{ id: n.id, at: n.at, steps: list }];
  });
}
/** The note used last comes first; one with nothing done is not kept. */
export const withKept = (list: readonly KeptNote[], note: KeptNote): KeptNote[] => [...(note.steps.length ? [note] : []), ...list.filter((n) => n.id !== note.id)].slice(0, KEPT_NOTES);
