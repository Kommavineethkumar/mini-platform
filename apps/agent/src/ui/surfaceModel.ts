// Labs: generative UI (core/surface.ts). What the view adds to a `show_ui` step: the waits its cards settle, and how a
// step's surface is drawn (answerable or closed). The action stays inside this frame, unlike a question's answer
// (askBridge.ts): it approves nothing. A question is a host request because the host must know the person, not the app,
// answered it. A surface's action is only what the person says next, as a message typed in the box is, and whatever the
// model then does with it still goes through the host's own approvals.
import { drawnSurfaceSteps, hasReachableSurfaceButton, type SurfaceOutcome } from "../core/surface";
import type { Run, Step } from "../core/types";

export interface SurfaceWaits {
  /** Resolves with what the person does with the surface; rejects when `signal` aborts. */
  wait(surfaceId: string, signal?: AbortSignal): Promise<SurfaceOutcome>;
  /** The person acted on (or closed) a surface. False when no run waits on it. */
  settle(surfaceId: string, outcome: SurfaceOutcome): boolean;
  waiting(surfaceId: string): boolean;
}

/** `changed` is called whenever a wait starts or ends, so the cards redraw. */
export function createSurfaceWaits(changed: () => void = () => undefined): SurfaceWaits {
  const waits = new Map<string, (outcome: SurfaceOutcome) => void>();
  return {
    wait(surfaceId, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new Error("Stopped."));
        const end = () => {
          signal?.removeEventListener("abort", onAbort);
          waits.delete(surfaceId);
          changed();
        };
        const onAbort = () => {
          end();
          reject(new Error("Stopped."));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        waits.set(surfaceId, (outcome) => {
          end();
          resolve(outcome);
        });
        changed();
      });
    },
    settle(surfaceId, outcome) {
      const done = waits.get(surfaceId);
      done?.(outcome);
      return !!done;
    },
    waiting: (surfaceId) => waits.has(surfaceId),
  };
}

/**
 * How a step's surface is drawn. `hidden`: another step draws it (or the step has none). `waiting`: a run waits for the
 * person's action. `open`: nobody waits, and an action goes out as the person's next message. `closed`: read-only.
 * `drawing` (Labs: live drawing): the agent is still at it, so fields can be filled in and no button works yet.
 */
export type SurfaceMode = "hidden" | "drawing" | "waiting" | "open" | "closed";

export interface SurfaceScene {
  /** The runs of the chat the step's run belongs to, oldest first; just its own run when the chat is not the open one. */
  runs: readonly Pick<Run, "steps">[];
  /** The step's run is the open chat's last one, and nothing is running in that chat. */
  last: boolean;
  /** A run in this view waits on the surface. */
  waiting: boolean;
  /** Labs (live drawing): this view draws the surface while it is written, or did. */
  live?: boolean;
  /** Labs (live drawing): another card is drawing what replaces this surface. */
  replacing?: boolean;
}

export function surfaceMode(step: Pick<Step, "id" | "status" | "surface">, run: Pick<Run, "status">, scene: SurfaceScene): SurfaceMode {
  const shown = step.surface;
  // The chat can be a moment ahead of this card: a step whose surface it does not know keeps its card.
  if (!shown || shown.replaced || scene.replacing || (drawnSurfaceSteps(scene.runs).get(shown.surfaceId) ?? step.id) !== step.id) return "hidden";
  const live = run.status === "running" || run.status === "waiting";
  if (shown.drafting) return live && scene.live && step.status === "running" ? "drawing" : "closed";
  // Between the end of the drawing and the moment it can be answered, what the person is typing in stays open.
  if (scene.live && live && !shown.acted && !scene.waiting && (shown.wait ? step.status === "running" : hasReachableSurfaceButton(shown.components))) return "drawing";
  if (shown.wait) return live && step.status === "running" && scene.waiting ? "waiting" : "closed";
  return !shown.acted && step.status === "ok" && !live && scene.last && hasReachableSurfaceButton(shown.components) ? "open" : "closed";
}

/** The line under a surface's title: what it is waiting for, or how it ended. */
export function surfaceNote(step: Pick<Step, "status" | "surface">, mode: SurfaceMode): string {
  const shown = step.surface;
  if (!shown || mode === "hidden") return "";
  if (mode === "waiting") return "Waiting for you.";
  if (mode === "open") return "What you choose is sent as your next message.";
  if (mode === "drawing") return shown.drafting || shown.wait ? "" : "You can answer as soon as the agent is done.";
  if (shown.drafting) return "The agent did not finish this card.";
  if (shown.acted) return `You pressed “${shown.acted.label ?? shown.acted.name}”.`;
  if (step.status === "stopped") return "Stopped before you chose.";
  if (step.status === "denied") return "You closed it without choosing.";
  return hasReachableSurfaceButton(shown.components) ? "No longer waiting for an answer." : "";
}
