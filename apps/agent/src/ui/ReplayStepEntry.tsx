// Replay (labs, app setting `labsReplay`): the way in from a step. A step row of a run in the open chat (the run view)
// offers "See the world here", which opens the scrubber at that step's turn with the step picked in "the world at this
// step", and "Rewind to here", which opens the same scrubber at that turn with focus on its own Rewind button. A row of
// the run inspector's trace offers the same two; since the inspector is a view of its own, they open the chat view at
// that step (view params `replay`, `Controller.applyReplayParams`). Neither changes anything: the rewind still happens
// only on the scrubber's press, after it has shown what it takes back. The newest turn offers only the world view, and
// neither opens while a run of the chat goes.
import { Button } from "@mini/kit";
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Conversation, Run, Step } from "../core/types";
import type { Controller } from "./controller";
import { replayLocked, replayStepIn, type ReplayStepAt } from "./replayModel";

export type { ReplayStepAt } from "./replayModel";

/** The run whose steps are listed below: given by the run view, so a step row knows which turn it belongs to. */
export const ReplayRunContext = createContext<string | undefined>(undefined);

type EntryHost = Pick<Controller, "state" | "focusReplay"> & { replayEnabled?: () => boolean };

const enabled = (c: { replayEnabled?: () => boolean }) => typeof c.replayEnabled === "function" && c.replayEnabled();
const WAIT = "Wait for the run to finish first.";
const live = (r: Pick<Run, "status"> | undefined) => r?.status === "running" || r?.status === "waiting";

/** Where step `stepId` of run `runId` stands in the open chat's turns, or undefined when Replay cannot look there. */
export function replayStepAt(c: EntryHost, runId: string, stepId: string): ReplayStepAt | undefined {
  if (!enabled(c)) return undefined;
  return replayStepIn(c.state.conv, c.state.runs[runId], stepId);
}

/** The step row's way into Replay, or undefined (lab off, no run around it, not a step of the open chat). */
export function useReplayStep(c: EntryHost | undefined, step: Step): ReplayStepAt | undefined {
  const runId = useContext(ReplayRunContext);
  if (!c || !runId) return undefined;
  return replayStepAt(c, runId, step.id);
}

/** The two buttons and their note. `go` opens Replay, or answers why it can't (then said as an alert). */
function StepActionsView({ at, where, go, checkBeforeOpen = false }: {
  at: ReplayStepAt; where: string; go: (rewind: boolean) => Promise<string | undefined> | string | undefined; checkBeforeOpen?: boolean;
}) {
  const [wait, setWait] = useState("");
  const checking = useRef(false);
  const [pending, setPending] = useState(false);
  async function press(rewind: boolean) {
    if (!checkBeforeOpen) {
      setWait((await go(rewind)) ?? "");
      return;
    }
    if (checking.current) return;
    checking.current = true;
    setPending(true);
    try {
      setWait((await go(rewind)) ?? "");
    } finally {
      checking.current = false;
      setPending(false);
    }
  }
  const note = wait || (at.last ? `Opens ${where} at this step. This is the newest turn, so there is nothing after it to rewind.`
    : `Opens ${where} at turn ${at.turn}. Rewind keeps all of that turn and shows what it takes back before anything changes.`);
  return (
    <div class="ag-replay-step" role="group" aria-label="Replay at this step"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-meta)" }}>
      <Button size="sm" kind="ghost" icon="history" disabled={pending} onClick={() => void press(false)} title="Open Replay with the files as they were right after this step, read only">See the world here</Button>
      {!at.last && <Button size="sm" kind="ghost" disabled={pending} onClick={() => void press(true)} title="Open Replay at this step's turn, ready to rewind to the end of that turn">Rewind to here</Button>}
      {pending ? <span class="muted" role="status">Checking this chat…</span> : <span class="muted" role={wait ? "alert" : undefined}>{note}</span>}
    </div>
  );
}

/** "See the world here" and "Rewind to here" on an opened step row: both only open the scrubber at the step. */
export function ReplayStepActions({ c, at }: { c: EntryHost; at: ReplayStepAt }) {
  return (
    <StepActionsView at={at} where="Replay" go={(rewind) => {
      // A run may have started since the row was drawn: the scrubber stays closed while one goes.
      if (replayLocked(c.state)) return WAIT;
      c.focusReplay({ turn: at.turn, step: at.step, ...(rewind ? { rewind: true } : {}) });
      return undefined;
    }} />
  );
}

// ---------------------------------------------------------------- the run inspector's trace

type TraceHost = Pick<Controller, "state" | "mini"> & { replayEnabled?: () => boolean; store: Pick<Controller["store"], "getConversation"> };

/**
 * The run inspector's way into Replay for `run`: the run's own chat, read from storage (the inspector is a view of its
 * own, so its open chat may be another), and where each of its tool steps stands there. Undefined while the lab is off,
 * for a sub-agent's run, or while the chat is read.
 */
export function useTraceReplay(c: TraceHost, run: Run): ((stepId: string) => ReplayStepAt | undefined) | undefined {
  const on = enabled(c) && !run.parentRunId;
  const [conv, setConv] = useState<{ of: string; conv: Conversation | undefined } | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    c.store.getConversation(run.conversationId).then(
      (v) => { if (alive) setConv({ of: run.conversationId, conv: v ?? undefined }); },
      () => { if (alive) setConv({ of: run.conversationId, conv: undefined }); },
    );
    return () => { alive = false; };
    // A run that just finished is a turn of its chat now: read again when its status changes.
  }, [on, run.id, run.conversationId, run.status]);
  if (!on || conv?.of !== run.conversationId || !conv.conv) return undefined;
  const found = conv.conv;
  return (stepId) => replayStepIn(found, run, stepId);
}

/**
 * The same two on an opened trace row of the run inspector. They open the run's chat in the chat view at this step;
 * before that the chat is read again, so a run started since (in any view) keeps them closed.
 */
export function ReplayTraceActions({ c, run, at, stepId }: { c: TraceHost; run: Run; at: ReplayStepAt; stepId: string }) {
  const view = useRef<symbol>();
  useLayoutEffect(() => {
    view.current = Symbol();
    return () => { view.current = undefined; };
  }, [c, run.conversationId, run.id, stepId]);
  return (
    <StepActionsView key={JSON.stringify([run.conversationId, run.id, stepId])} at={at} where="the chat in Replay" checkBeforeOpen go={async (rewind) => {
      const opened = view.current;
      if (!opened) return;
      if (live(run) || live(c.state.runs[run.id])) return WAIT;
      let fresh: Conversation | undefined;
      try {
        fresh = await c.store.getConversation(run.conversationId);
      } catch {
        if (view.current === opened) return "Mini couldn't check this chat. Try again.";
        return;
      }
      if (view.current !== opened) return;
      if (!fresh) return "This chat is gone, so Replay can't open it.";
      if (replayLocked({ conv: fresh, sessions: c.state.sessions })) return WAIT;
      const now = replayStepIn(fresh, run, stepId);
      if (!now) return "This step is no longer in the chat's turns, so Replay can't open at it.";
      try {
        c.mini.ui.openView({
          view: "main", slot: "full-page",
          params: { conversationId: run.conversationId, replay: { runId: run.id, stepId, ...(rewind && !now.last ? { rewind: true } : {}) } },
        } as never);
      } catch {
        return "Mini could not open the chat from here.";
      }
      return undefined;
    }} />
  );
}
