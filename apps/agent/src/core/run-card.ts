// The run on the phone (Labs, core `labs.runcard`; docs/design/mini-vision/mobile.html#live-run): what one run tells the Mac's shell
// for the pinned run card on the paired phone, through `agent.run.get.v1 {card: true}`. Only the run's title, its plan's step
// titles with where it stands, how far it is, and the action id of its newest tool step (so the shell can name the app it works
// in). Nothing a step read or wrote: no page text, no file, no tool input or output. A run that may not share what it did (walled
// in a Room, a private tab, Incognito) gives no words at all, only its counts. Pure, tested (test/run-card.test.ts).
import { roomOfContext, writeRoom } from "./memory/rooms";
import type { Run } from "./types";
import { isWorkStep } from "./work-step";

/** The most steps a card carries, and the longest title. */
export const CARD_STEPS = 12;
export const CARD_TITLE = 80;

export type CardStepState = "done" | "now" | "next" | "blocked";
export interface CardStep { title: string; state: CardStepState }
export interface RunCardInfo {
  /** The run's title ("" for a run that may not share). */
  title: string;
  /** Where the steps come from: an approved plan, the checklist the model keeps, or none (counted tool steps only). */
  from: "plan" | "todo" | "none";
  steps: CardStep[];
  /** Index of the current step in `steps`, or -1. */
  current: number;
  /** Steps finished and in all (with no plan: tool steps finished, and tool steps so far). */
  done: number;
  total: number;
  /** The run waits for the person (an approval). */
  waiting: boolean;
  /** The action id of the newest tool step (`notes.update.v1`), so the shell can name the app; absent when none. */
  lastAction?: string;
  /** Set when the run may not share: every title above is empty. */
  private?: true;
}

const recOf = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const marksPrivate = (v: unknown) => { const r = recOf(v); return !!r && (r.private === true || r.incognito === true); };

/** A run that touched a private tab, was handed something private or ran Incognito (any step that says so, its message, or a private context). */
export function runWasPrivate(run: Pick<Run, "context" | "steps" | "private">): boolean {
  return run.private === true || marksPrivate(run.context) || (run.steps ?? []).some((s) => s.kind === "tool" && (marksPrivate(s.input) || marksPrivate(s.output)));
}

/**
 * A run whose findings may cross out of where it ran: not one walled in a Room (Customs tags the run with its Room; its
 * findings stay in that Room; the hallway is no Room), and not one that was private (`runWasPrivate`).
 */
export function runMayShare(run: Pick<Run, "context" | "steps" | "private">): boolean {
  // A run in the hallway read only what belongs to no Room, so its findings may cross like a run with no Room.
  if (writeRoom(roomOfContext(run.context))) return false;
  return !runWasPrivate(run);
}

/** One line of plain words (control and direction characters out), cut to `max`. */
export function cardLine(raw: unknown, max = CARD_TITLE): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff ? " " : ch;
  }
  const one = out.replace(/\s+/g, " ").trim();
  // Counted in whole characters, so the cut never leaves half an emoji behind.
  const chars = [...one];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : one;
}

const stateOf = (s: string): CardStepState => (s === "done" ? "done" : s === "in_progress" ? "now" : s === "blocked" ? "blocked" : "next");

/** A window of at most CARD_STEPS around the current step, so a long plan still shows where it is. */
function windowed(steps: CardStep[], current: number): { steps: CardStep[]; current: number } {
  if (steps.length <= CARD_STEPS) return { steps, current };
  const at = Math.max(0, current);
  const start = Math.max(0, Math.min(at - 2, steps.length - CARD_STEPS));
  return { steps: steps.slice(start, start + CARD_STEPS), current: current < 0 ? -1 : current - start };
}

/** What the card shows of one run. */
export function runCard(run: Pick<Run, "title" | "status" | "steps" | "context" | "private"> & Partial<Pick<Run, "plan" | "todo">>): RunCardInfo {
  const share = runMayShare(run);
  const word = (t: unknown) => (share ? cardLine(t) : "");
  const plan = run.plan && (run.plan.status === "approved" || run.plan.status === "executing" || run.plan.status === "completed") && run.plan.steps?.length ? run.plan.steps : undefined;
  const todo = !plan && run.todo?.length ? run.todo : undefined;
  const list = plan ?? todo ?? [];
  const all: CardStep[] = list.map((s) => ({ title: word(s.text), state: stateOf(s.status) }));
  // The current step: the one in progress, else the first not yet done.
  let current = all.findIndex((s) => s.state === "now");
  if (current < 0) current = all.findIndex((s) => s.state === "next" || s.state === "blocked");
  const tools = (run.steps ?? []).filter(isWorkStep);
  const lastAction = [...tools].reverse().find((s) => typeof s.action === "string" && /^[A-Za-z0-9._-]{1,120}$/.test(s.action))?.action;
  const shown = windowed(all, current);
  return {
    title: word(run.title),
    from: plan ? "plan" : todo ? "todo" : "none",
    steps: shown.steps,
    current: shown.current,
    done: all.length ? all.filter((s) => s.state === "done").length : tools.filter((s) => s.status !== "running" && s.status !== "waiting").length,
    total: all.length || tools.length,
    waiting: run.status === "waiting",
    ...(lastAction ? { lastAction } : {}),
    ...(share ? {} : { private: true as const }),
  };
}
