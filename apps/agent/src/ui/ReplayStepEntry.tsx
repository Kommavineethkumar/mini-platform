// Replay (labs, app setting `labsReplay`): the way in from a step of the run view. A step row of a run in the open chat
// offers "See the world here", which opens the scrubber at that step's turn with the step picked in "the world at this
// step", and "Rewind to here", which opens the same scrubber at that turn with focus on its own Rewind button. Neither
// changes anything: the rewind still happens only on the scrubber's press, after it has shown what it takes back.
import { Button } from "@mini/kit";
import { createContext } from "preact";
import { useContext, useState } from "preact/hooks";
import { replayTurns } from "../core/replay";
import type { Step } from "../core/types";
import type { Controller } from "./controller";
import { replayLocked } from "./replayModel";

/** The run whose steps are listed below: given by the run view, so a step row knows which turn it belongs to. */
export const ReplayRunContext = createContext<string | undefined>(undefined);

/** Where a step stands in the open chat: its turn, the world view's id for it, and whether its turn is the newest. */
export interface ReplayStepAt {
  turn: number;
  total: number;
  /** `<runId>:<stepId>`, as `worldSteps` names it. */
  step: string;
  /** Its turn is the newest one: nothing comes after it to rewind. */
  last: boolean;
}

type EntryHost = Pick<Controller, "state" | "focusReplay"> & { replayEnabled?: () => boolean };

/** Where step `stepId` of run `runId` stands in the open chat's turns, or undefined when Replay cannot look there. */
export function replayStepAt(c: EntryHost, runId: string, stepId: string): ReplayStepAt | undefined {
  if (typeof c.replayEnabled !== "function" || !c.replayEnabled()) return undefined;
  const conv = c.state.conv;
  if (!conv) return undefined;
  // Only the run's own tool steps are steps of the world view (a sub-agent's steps belong to its own run).
  if (!c.state.runs[runId]?.steps.some((s) => s.id === stepId && s.kind !== "model")) return undefined;
  const turns = replayTurns(conv);
  const ti = turns.findIndex((t) => t.runIds.includes(runId));
  if (ti < 0) return undefined;
  return { turn: ti + 1, total: turns.length, step: `${runId}:${stepId}`, last: ti === turns.length - 1 };
}

/** The step row's way into Replay, or undefined (lab off, no run around it, not a step of the open chat). */
export function useReplayStep(c: EntryHost | undefined, step: Step): ReplayStepAt | undefined {
  const runId = useContext(ReplayRunContext);
  if (!c || !runId) return undefined;
  return replayStepAt(c, runId, step.id);
}

/** "See the world here" and "Rewind to here" on an opened step row: both only open the scrubber at the step. */
export function ReplayStepActions({ c, at }: { c: EntryHost; at: ReplayStepAt }) {
  const [wait, setWait] = useState(false);
  const go = (rewind: boolean) => {
    // A run may have started since the row was drawn: the scrubber stays closed while one goes.
    if (replayLocked(c.state)) { setWait(true); return; }
    setWait(false);
    c.focusReplay({ turn: at.turn, step: at.step, ...(rewind ? { rewind: true } : {}) });
  };
  const note = wait ? "Wait for the run to finish first."
    : at.last ? "Opens Replay at this step. This is the newest turn, so there is nothing after it to rewind."
    : `Opens Replay at turn ${at.turn}. Rewind keeps all of that turn and shows what it takes back before anything changes.`;
  return (
    <div class="ag-replay-step" role="group" aria-label="Replay at this step"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-meta)" }}>
      <Button size="sm" kind="ghost" icon="history" onClick={() => go(false)} title="Open Replay with the files as they were right after this step, read only">See the world here</Button>
      {!at.last && <Button size="sm" kind="ghost" onClick={() => go(true)} title="Open Replay at this step's turn, ready to rewind to the end of that turn">Rewind to here</Button>}
      <span class="muted" role={wait ? "alert" : undefined}>{note}</span>
    </div>
  );
}
