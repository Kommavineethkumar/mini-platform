// Replay (labs, app setting `labsReplay`): the Trust ledger opens Replay at a rewound run. CRITIQUE's Earned leash says
// "drag across ticks to open those runs in Replay. Rewinds feed trust, so Replay and the ledger finally touch." Round
// fifty-eight went from Replay's note to the ledger; this is the way back. Each rewind tick on a ledger row names the run
// its steps came from (the host's `LeashTick.run`, the task this app reported with `actions.invoke/rewound`), and the
// ledger opens the Agent with view params `{ replay: { runId, from: "ledger" } }`.
//
// The Agent finds that run's chat and where the run stands in it: a turn of the thread on screen (Replay opens at that
// turn, the world view at the run's last tool step), a branch a rewind set aside (Replay lays that branch out read only,
// core/replay-peek.ts, and switches to it only on the person's press), or nowhere any more. Opening only looks: a rewind still needs Replay's own two presses. Pure apart from
// `topRun`, which reads runs through what it is given and never throws.
import { replayTurns } from "./replay";
import type { Conversation, Run } from "./types";

/** The ledger's hand-off: open Replay at this run. */
export interface ReplayRunLaunch {
  runId: string;
}

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Read the ledger's `replay` view params, or undefined. A step's hand-off (with `stepId`, from the run view or the run
 * inspector) is not this one and reads as undefined here. Never throws.
 */
export function parseReplayRunLaunch(params: unknown): ReplayRunLaunch | undefined {
  const r = (params && typeof params === "object" ? (params as { replay?: unknown }).replay : undefined) as { runId?: unknown; stepId?: unknown; from?: unknown } | undefined;
  if (!r || typeof r !== "object" || r.from !== "ledger" || r.stepId !== undefined) return undefined;
  if (typeof r.runId !== "string" || !ID.test(r.runId)) return undefined;
  return { runId: r.runId };
}

/** At most this many parents are followed from a sub-agent's run to the run a turn of the chat holds. */
export const TOP_RUN_HOPS = 8;

/**
 * The run a chat's turn holds for `runId`: the run itself, or for a sub-agent's run the run that started it (following
 * `parentRunId`, at most `TOP_RUN_HOPS` times). Undefined when a run on the way is no longer kept or a read fails.
 */
export async function topRun(runId: string, get: (id: string) => Promise<Run | undefined>): Promise<Run | undefined> {
  let id: string | undefined = runId;
  const seen = new Set<string>();
  for (let hop = 0; id && hop <= TOP_RUN_HOPS && !seen.has(id); hop++) {
    seen.add(id);
    let run: Run | undefined;
    try { run = await get(id); } catch { return undefined; }
    if (!run) return undefined;
    if (!run.parentRunId) return run;
    id = run.parentRunId;
  }
  return undefined;
}

/** The chat a run belongs to: a sub-agent's root chat, else its own. */
export const chatOfRun = (run: Run): string => run.rootConversationId ?? run.conversationId;

/** Where a run stands in a chat. */
export type RunPlace =
  /** A turn of the thread on screen; `step` is the world view's id for the run's last tool step, when it had one. */
  | { kind: "turn"; turn: number; step?: string }
  /** A branch kept aside (a rewind's "Rewound" leaves the full thread in the branch it came from). */
  | { kind: "branch"; id: string; label: string }
  | { kind: "gone" };

/** Where `run` stands in `conv`: a turn of its thread, a branch kept aside, or neither. Pure: reads only. */
export function placeOfRun(conv: Conversation, run: Run): RunPlace {
  const ti = replayTurns(conv).findIndex((t) => t.runIds.includes(run.id));
  if (ti >= 0) {
    const last = [...run.steps].reverse().find((s) => s.kind !== "model");
    return { kind: "turn", turn: ti + 1, ...(last ? { step: `${run.id}:${last.id}` } : {}) };
  }
  for (const b of conv.branches ?? []) {
    if (b.id === conv.activeBranchId) continue;
    if (b.items.some((it) => it.kind === "run" && it.runId === run.id)) return { kind: "branch", id: b.id, label: b.label.replace(/\s+/g, " ").trim().slice(0, 80) || "another branch" };
  }
  return { kind: "gone" };
}

/** What the Agent says when the ledger's hand-off can't open Replay where it asked. */
export const RUN_WORDS = {
  off: "Replay is off, so the Agent can't show that run. Turn it on in Settings › Advanced › Labs › Rewind an Agent chat.",
  gone: "Mini no longer keeps that run, so Replay can't open it.",
  chat: "The chat that run belongs to could not be opened, so Replay can't show it.",
  busy: "Wait for the run to finish first.",
  left: "That run is no longer in its chat's turns, so Replay can't open at it.",
  branch: (label: string) => `That run is in the branch “${label}”, which a rewind set aside. Switch to it in the branch bar above the chat to see it in Replay.`,
} as const;
