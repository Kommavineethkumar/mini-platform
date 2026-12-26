// Labs: live drawing (core/surface-draft.ts). The surfaces this view draws while the agent writes them, by step id. The
// text of one goes straight to its card, past the chat's own state: a card redraws itself, the chat does not. Kept after
// the end too, so that the card, with whatever the person is typing in it, is the same card from its first line on.
import { createLiveSurface, type LiveSurface, type WholeSurface } from "@mini/genui/core";
import { surfaceStep } from "../core/surface";
import type { AgentEvent, Run } from "../core/types";

/** Enough for any chat on screen; the oldest finished ones make room. */
const KEPT = 40;
/** A window that is not shown gets no animation frames. What arrives meanwhile is taken in at this pace, in ms. */
const UNSEEN_MS = 250;

/** Once per frame, and now and then where there are no frames. */
export function nextFrame(run: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    run();
  };
  const timer = setTimeout(once, UNSEEN_MS);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(once);
}

export class LiveSurfaces {
  private readonly byStep = new Map<string, LiveSurface>();

  /** `runs`: the runs this view has, to find the surface that one changes. `changed`: other cards have to look again. */
  constructor(private readonly runs: () => readonly Run[], private readonly changed: () => void, private readonly schedule = nextFrame) {}

  get(stepId: string): LiveSurface | undefined {
    return this.byStep.get(stepId);
  }

  take(ev: Extract<AgentEvent, { type: "surface_draft" }>): void {
    let live = this.byStep.get(ev.stepId);
    if (!live) {
      if (ev.again) return;
      live = this.open(ev.stepId);
    }
    if (ev.again) live.again();
    else live.write(ev.text);
  }

  private open(stepId: string): LiveSurface {
    const made = createLiveSurface({ prior: (id) => this.prior(id), schedule: this.schedule });
    let claimed: string | undefined;
    made.subscribe(() => {
      if (made.changes === claimed) return;
      claimed = made.changes;
      this.changed();
    });
    this.byStep.set(stepId, made);
    for (const [id, l] of this.byStep) {
      if (this.byStep.size <= KEPT) break;
      if (l.phase === "checked" || l.phase === "stopped") this.byStep.delete(id);
    }
    return made;
  }

  private prior(surfaceId: string): WholeSurface | undefined {
    for (const run of [...this.runs()].sort((a, b) => b.startedAt - a.startedAt)) {
      const shown = surfaceStep(run.steps, surfaceId)?.surface;
      if (shown && !shown.drafting) return shown;
    }
    return undefined;
  }

  /** The run as it now stands: a surface that passed the check takes the place of its drawing, one that will not come goes still. */
  sync(run: Run): void {
    const ended = run.status !== "running" && run.status !== "waiting";
    for (const step of run.steps ?? []) {
      if (!step.surface) continue;
      // The card stands from the moment the call begins, before there is a word to draw.
      const live = this.byStep.get(step.id) ?? (step.surface.drafting && step.status === "running" && !ended ? this.open(step.id) : undefined);
      if (!live) continue;
      if (!step.surface.drafting) live.finish(step.surface);
      else if (ended || step.status === "stopped") live.stop();
    }
  }

  /** Whether another card is drawing what will replace this surface: the card that showed it so far gives way to that one. */
  replacing(surfaceId: string, stepId: string): boolean {
    for (const [id, live] of this.byStep) if (id !== stepId && live.changes === surfaceId && (live.phase === "writing" || live.phase === "again")) return true;
    return false;
  }
}
