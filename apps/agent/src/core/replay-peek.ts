// Replay (labs, app setting `labsReplay`): look at a branch a rewind set aside, without switching to it. Rewind to here
// keeps the later turns in a branch of their own, and the Trust ledger's rewind ticks name exactly those runs, so "See it
// in Replay" from the ledger usually lands on a run that is no longer in the thread on screen. Round sixty-four only named
// the branch; this lays the set-aside turns out read only: each turn from where the branch and the thread on screen split,
// its tool steps with the same marks the world view uses, and the files each step changed.
//
// Pure: it reads a chat and the runs it is given and never writes. `branchView` hands Replay's own readers (`replayTurns`,
// `worldSteps`) a copy of the chat whose thread is the branch's, so nothing about the chat on screen changes. Switching to
// the branch stays a press of the person's own, with a way back (ui/controller.ts `replayPeekSwitch`).
import { replayTurns } from "./replay";
import { worldSteps, type WorldStep } from "./replay-world";
import type { Conversation, Run } from "./types";

/** At most this many set-aside turns are laid out; the earlier ones are counted. */
export const PEEK_TURNS_SHOWN = 8;
/** At most this many steps are listed per turn; the rest are counted. */
export const PEEK_STEPS_SHOWN = 10;
/** At most this many of a branch's runs, the newest, are read for a look. */
export const PEEK_RUNS_READ = 60;

/** One set-aside turn: the person's message and the tool steps of its runs. */
export interface PeekTurn {
  /** 1-based, in the branch's own thread. */
  turn: number;
  text: string;
  runIds: string[];
  steps: WorldStep[];
  /** The turn holds the run the peek was opened for. */
  focused: boolean;
  /** Runs of this turn Mini no longer keeps. */
  missing: number;
}

export interface BranchPeek {
  branchId: string;
  label: string;
  /** Turns at the start that the branch shares with the thread on screen. */
  shared: number;
  /** The branch's turns from the split on, oldest first (at most `PEEK_TURNS_SHOWN`, the newest kept). */
  turns: PeekTurn[];
  /** Turns from the split on that are not laid out. */
  hidden: number;
  /** The turn (in the branch's thread) that holds the run the peek was opened for. */
  focusTurn?: number;
  /** Steps from the split on by mark: what they were, not whether a rewind already put them back. */
  counts: { back: number; app: number; outside: number; uncopied: number };
}

const tidy = (label: string) => label.replace(/\s+/g, " ").trim().slice(0, 80) || "another branch";

/** The chat seen through one of its kept branches: a copy whose thread is that branch's. Undefined for the branch on screen. */
export function branchView(conv: Conversation, branchId: string): Conversation | undefined {
  if (branchId === conv.activeBranchId) return undefined;
  const b = conv.branches?.find((x) => x.id === branchId);
  if (!b?.items.length) return undefined;
  return { ...conv, items: b.items, history: b.history, activeBranchId: branchId };
}

/** The run ids a kept branch's thread names, in order, each once. */
export function branchRunIds(conv: Conversation, branchId: string): string[] {
  const view = branchView(conv, branchId);
  const out: string[] = [];
  for (const it of view?.items ?? []) if (it.kind === "run" && !out.includes(it.runId)) out.push(it.runId);
  return out;
}

/** How many turns from the start the two threads share: every item of the turn the same, in the same place. Pure. */
export function sharedTurns(onScreen: Conversation, view: Conversation): number {
  let same = 0;
  while (same < onScreen.items.length && same < view.items.length && onScreen.items[same]?.id === view.items[same]?.id) same++;
  const turns = replayTurns(view);
  let n = 0;
  for (let i = 0; i < turns.length; i++) {
    const end = turns[i + 1]?.index ?? view.items.length;
    if (end > same) break;
    n++;
  }
  return n;
}

/**
 * The set-aside branch `branchId` of `conv` laid out read only from where it split from the thread on screen, with the
 * turn that holds `focusRunId` marked. Undefined when the branch is the one on screen, gone, or empty.
 */
export function peekBranch(conv: Conversation, branchId: string, runs: Readonly<Record<string, Run | undefined>>, focusRunId?: string): BranchPeek | undefined {
  const view = branchView(conv, branchId);
  const b = conv.branches?.find((x) => x.id === branchId);
  if (!view || !b) return undefined;
  const turns = replayTurns(view);
  const shared = sharedTurns(conv, view);
  const steps = worldSteps(view, runs, turns);
  const all: PeekTurn[] = turns.slice(shared).map((t, i) => {
    const turn = shared + i + 1;
    return {
      turn, text: t.text.replace(/\s+/g, " ").trim().slice(0, 140), runIds: t.runIds,
      steps: steps.filter((s) => s.turn === turn),
      focused: !!focusRunId && t.runIds.includes(focusRunId),
      missing: t.runIds.filter((id) => !runs[id]).length,
    };
  });
  const counts = { back: 0, app: 0, outside: 0, uncopied: 0 };
  for (const t of all) {
    for (const s of t.steps) {
      if (s.undo === "back") counts.back++;
      else if (s.undo === "outside") counts.outside++;
      else if (s.undo === "uncopied" && s.inverse) counts.app++;
      else if (s.undo === "uncopied") counts.uncopied++;
    }
  }
  // The newest turns are kept; the focused one too, when it would fall before them.
  const focusAt = all.findIndex((t) => t.focused);
  let shown = all.slice(-PEEK_TURNS_SHOWN);
  if (focusAt >= 0 && focusAt < all.length - PEEK_TURNS_SHOWN) shown = [all[focusAt] as PeekTurn, ...all.slice(-(PEEK_TURNS_SHOWN - 1))];
  const focusTurn = focusAt >= 0 ? all[focusAt]?.turn : undefined;
  return {
    branchId, label: tidy(b.label), shared, turns: shown, hidden: all.length - shown.length, counts,
    ...(focusTurn !== undefined ? { focusTurn } : {}),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The peek's summary line: how many turns were set aside and what their steps were. */
export function peekSummary(p: BranchPeek): string {
  const n = p.turns.length + p.hidden;
  if (!n) return `“${p.label}” has no turns of its own: it matches the thread on screen.`;
  const parts = [
    p.counts.back ? `${plural(p.counts.back, "step")} with kept copies` : "",
    p.counts.app ? `${plural(p.counts.app, "step")} its app can take back` : "",
    p.counts.outside ? `${plural(p.counts.outside, "step")} that left Mini` : "",
    p.counts.uncopied ? `${plural(p.counts.uncopied, "step")} with no copy kept` : "",
  ].filter(Boolean);
  const after = p.shared ? ` after turn ${p.shared}` : "";
  return `${plural(n, "turn")} set aside${after}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}

/** What the peek says about itself and the switch, in plain words. */
export const PEEK_WORDS = {
  looking: "You are looking without switching. Nothing here changes the chat.",
  marks: "Marks say what each step was. A rewind may already have put its files back.",
  switchSub: "Switch back stays here until you send a message or switch again.",
  switched: (label: string) => `Switched to “${label}” to see it in Replay`,
  back: (label: string) => `Switched back to “${label}”.`,
  busy: "Wait for the run to finish first.",
  gone: "That branch is no longer kept, so Replay can't show it.",
} as const;
