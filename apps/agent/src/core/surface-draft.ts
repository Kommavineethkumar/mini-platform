// Labs: live drawing (app setting `labsLiveUi`, off by default; Settings › Labs). While the model writes a `show_ui` call
// the host passes its text on piece by piece (`tool_draft`, docs/HOST_API.md), and the view draws the surface from it
// (ui/liveSurfaces.ts). This keeps the one step that such a call has from its first word to its end.
//
// A draft is for looking at. Nothing here reads the text, and nothing is decided on it: the call runs when the whole
// reply is here, through the same checks as without this (core/surface.ts), and only then has the step a surface.
import type { SurfaceShown } from "./surface";
import type { AgentEvent, Run, Step } from "./types";
import { SHOW_UI_TOOL } from "./virtual-names";

export const DRAFT_TITLE = "Drawing a card";

export interface DraftPort {
  run: Run;
  action: string;
  newId(kind: string): string;
  now(): number;
  emit(event: AgentEvent): void;
  /** Show the run as it is now. */
  tell(): void;
  /** A new step stands in the reply: words after it start a paragraph of their own. */
  cut(): void;
}

export class SurfaceDrafts {
  /** The steps of this reply's calls, by the call's id. */
  private readonly writing = new Map<string, Step>();
  /** Steps whose call broke off or was refused. The next surface of the run is drawn in the same place. */
  private readonly waiting: Step[] = [];

  constructor(private readonly port: DraftPort) {
    // A run that goes on after Mini was closed: what was being drawn then is drawn anew where it stood.
    for (const s of port.run.steps) if (s.surface?.drafting && s.status === "running") this.waiting.push(s);
  }

  /** Whether `chunk` was a piece of a call that is being written. It says so of every draft, also one this does not draw. */
  take(chunk: unknown): boolean {
    const c = chunk as { type?: unknown; id?: unknown; name?: unknown; text?: unknown };
    if (c?.type !== "tool_draft") return false;
    if (c.name !== SHOW_UI_TOOL || typeof c.id !== "string" || !c.id) return true;
    const step = this.writing.get(c.id) ?? this.begin(c.id);
    if (typeof c.text === "string" && c.text) this.port.emit({ type: "surface_draft", runId: this.port.run.id, stepId: step.id, text: c.text });
    return true;
  }

  private begin(callId: string): Step {
    const { run, newId, now } = this.port;
    let step = this.waiting.shift();
    if (step) step.toolUseId = callId;
    else {
      const surface: SurfaceShown = { surfaceId: newId("ui"), title: "", components: [], dataModel: {}, wait: false, drafting: true };
      // It is no step of the run's work until the call is made: a draft must not use up the run's steps.
      step = { id: newId("step"), kind: "tool", action: this.port.action, toolUseId: callId, virtual: "surface", title: DRAFT_TITLE, surface, status: "running", countsTowardLimit: false, startedAt: now() };
      run.steps.push(step);
      run.segments.push({ type: "step", stepId: step.id });
      this.port.cut();
    }
    this.writing.set(callId, step);
    this.port.tell();
    return step;
  }

  /** The step that was drawn for this call, for the surface that passed the check. */
  claim(callId: string): Step | undefined {
    const step = this.writing.get(callId);
    this.writing.delete(callId);
    if (step) delete step.countsTowardLimit;
    return step;
  }

  /** This call will not show its surface: refused, or not readable. True when a card was being drawn for it. */
  fail(callId: string): boolean {
    const step = this.writing.get(callId);
    if (!step) return false;
    this.writing.delete(callId);
    this.waiting.push(step);
    this.port.emit({ type: "surface_draft", runId: this.port.run.id, stepId: step.id, again: true });
    return true;
  }

  /** The reply broke off, or ended without making these calls. */
  failAll(): void {
    for (const id of [...this.writing.keys()]) this.fail(id);
  }

  /** The person sent something else meanwhile: what was being drawn stays as it is. */
  stop(): void {
    if (!this.writing.size) return;
    for (const step of this.writing.values()) {
      step.status = "stopped";
      step.endedAt = this.port.now();
    }
    this.writing.clear();
    this.port.tell();
  }
}
