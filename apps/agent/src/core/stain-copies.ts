// Stain (Labs, off by default; design hub moonshots.html#stain, "One value, three places").
//
// The card listed a stained value only where this one call carries it. But the same page address may already sit in a note
// the agent wrote earlier in the run, or in another send of the run that waits too. The design's point is one stain per value
// wherever it lands, so the card now says where else the run put the value: "Also in Notes, written earlier in this run".
// A swap here rewrites only this call, so the person also sees what it leaves behind, and for another waiting send of the
// run that carries the same address they can ask for the same swap there with their own press (the host asks again there).
//
// It only says more. Nothing here washes a value, changes a call or loosens what the host asks; a copy is found by the value's
// exact text (an address case-blind, an amount by what it says), in the steps the run itself recorded.
import { appLabel, holdsValue, writesIntoMini } from "./stain-carry";
import { normalizeStain } from "./stain";
import { stainItems, washKey } from "./stain-wash";
import type { Run, Step } from "./types";

/** The most copies a value's row lists; the rest are counted. */
export const MAX_COPIES = 3;

export interface StainCopy {
  /** The run that recorded the step (the lead run, or one of its sub-agents). */
  runId: string;
  stepId: string;
  /** `written`: a call of the run wrote the value into one of Mini's own apps. `waiting`: another send of the run waits on it. */
  how: "written" | "waiting";
  /** The app it went into ("Notes"), for a written copy. */
  app: string;
  /** The step's own title, first part ("Create note"). */
  title: string;
}

export interface StainCopies {
  copies: StainCopy[];
  /** How many more copies there are than are listed. */
  more: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every string in a call's input, normalised, bounded in depth, count and length. */
function textsOf(v: unknown, out: string[], depth = 0, budget = { chars: 200_000 }): void {
  if (out.length >= 1_000 || depth > 8 || budget.chars <= 0) return;
  if (typeof v === "string") {
    const s = v.length > budget.chars ? v.slice(0, budget.chars) : v;
    budget.chars -= s.length;
    const n = normalizeStain(s);
    if (n) out.push(n);
  } else if (Array.isArray(v)) for (const x of v.slice(0, 500)) textsOf(x, out, depth + 1, budget);
  else if (isRecord(v)) for (const x of Object.values(v)) textsOf(x, out, depth + 1, budget);
}

/** Whether a call's input holds the value as a whole word. */
export function inputHolds(input: unknown, value: string): boolean {
  const want = normalizeStain(value);
  if (!want) return false;
  const texts: string[] = [];
  textsOf(input, texts);
  return texts.some((t) => holdsValue(t, want));
}

/** A step's title without what follows its first " · " (the card shows the app and the verb). */
const titleOf = (s: Step) => (s.title.split(" · ")[0] ?? s.title).trim().slice(0, 80) || "a step";

/**
 * Where else the run put the stained value `value` of step `here`: calls of the run (lead run and sub-agents) that wrote it
 * into one of Mini's own apps and ran, and other sends of the run that wait on a stained request carrying the same value.
 * Oldest first. A simulated call, a call that failed or was denied, and the step itself are left out. A value cut short on
 * a card (no wash key) has no copies, since its exact text is not known.
 */
export function stainCopies(value: string, runs: readonly Pick<Run, "id" | "steps">[], here: string): StainCopies {
  const key = washKey(value);
  if (!key) return { copies: [], more: 0 };
  const found: (StainCopy & { at: number })[] = [];
  for (const run of runs) {
    for (const s of run.steps ?? []) {
      if (s.id === here || s.kind !== "tool" || !s.action || s.simulated) continue;
      if (s.status === "waiting" && s.request && s.stain && stainItems(s.stain).some((i) => washKey(i.value) === key)) {
        found.push({ runId: run.id, stepId: s.id, how: "waiting", app: appLabel(s.action), title: titleOf(s), at: s.startedAt });
      } else if (s.status === "ok" && writesIntoMini(s.action, s.input, s.risk, undefined) && inputHolds(s.input, value)) {
        found.push({ runId: run.id, stepId: s.id, how: "written", app: appLabel(s.action), title: titleOf(s), at: s.startedAt });
      }
    }
  }
  found.sort((a, b) => a.at - b.at);
  const copies = found.slice(0, MAX_COPIES).map(({ at: _at, ...c }) => c);
  return { copies, more: Math.max(0, found.length - copies.length) };
}

/** The row's line for one copy. */
export function copyLine(c: StainCopy): string {
  return c.how === "written"
    ? `Also in ${c.app}: the agent wrote it there earlier in this run (${c.title}).`
    : `Also in another send that waits in this run (${c.title}).`;
}

/** What the card says under a value's copies: what a press on this card does and does not change. */
export function copiesNote(copies: readonly StainCopy[], swappedHere: boolean): string {
  const written = copies.some((c) => c.how === "written");
  if (swappedHere) {
    return written
      ? "The swap changed this send only. The copy written into Mini still has the page's address."
      : "The swap changed this send only.";
  }
  return written ? "Nothing on this card changes the copy written into Mini." : "";
}
