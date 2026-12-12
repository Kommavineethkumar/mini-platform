// One island as a controller (Labs: labs.islandcc; command.html#island, "One island (for an unfocused window)"), the model.
// Pure: what the control centre offers and what a press does, decided from plain values. The store (islandControlsStore.ts)
// feeds it the shell's own switches, the view is frame/IslandControls.tsx, and the island (frame/Island.tsx) opens it on a
// press and hold.
//
// Every control is a switch the shell already has; none is new:
//   Mic             the shell's voice capture (frame/voice/start.ts `startVoice`), stopped the way the "Mic in use" chip stops it
//   Do Not Disturb  Mini's one Do Not Disturb (state/proactive.ts, which the host enforces for app alerts)
//   Presenting      the Presenting switch (state/audience.ts, core setting `privacy.presenting`)
//   Pause all       each working Agent run through the Agent's own `agent.run.pause.v1`; Resume all resumes exactly the runs
//                   paused from here, and nothing else. It never approves, and never resumes a run someone paused elsewhere.
import { ISLAND_HOLD } from "@mini/sdk/island";
import { AGENT_APP, type TailRun } from "./pointerTail";

/** Press and hold the island this long for the control centre (a shorter press is a click: the card). The Island app's pill
 *  times its hold by the same rule (`ISLAND_HOLD`, @mini/sdk/island). */
export const CC_HOLD_MS = ISLAND_HOLD.ms;
/** Moving more than this while pressing is a drag, not a hold. */
export const CC_SLOP = ISLAND_HOLD.slop;
/** The visible hint (command.html: "Long-press is hidden; Enter-hold and a visible hint cover it"). */
export const CC_HINT = "Hold for controls";

export type ControlId = "mic" | "dnd" | "presenting" | "pause";

export interface ControlsInput {
  /** The microphone is in use, and by whom (an app's name). */
  mic: { on: boolean; who?: string };
  /** The shell can start voice (a voice app is installed and on). */
  voiceAvailable: boolean;
  dnd: boolean;
  /** A quiet hour (labs.quiet) holds Do Not Disturb: its own chip ends it, so this switch only shows it. */
  quietHour: boolean;
  presenting: boolean;
  /** Live runs from the sidebar (state/pointerTail.ts `runsFrom`). */
  runs: readonly TailRun[];
  /** Run ids paused from this control centre, still to resume from here. */
  pausedHere: ReadonlySet<string>;
}

export interface Control {
  id: ControlId;
  label: string;
  /** One line under the label (also the button's title): what it does now. */
  sub: string;
  pressed: boolean;
  disabled?: boolean;
  icon: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Agent runs working now (not waiting on the person) that this control centre has not paused yet. */
export function pausable(runs: readonly TailRun[], pausedHere: ReadonlySet<string>): TailRun[] {
  return runs.filter((r) => r.appId === AGENT_APP && !r.waiting && !pausedHere.has(r.runId));
}

/** The runs paused from here that are still live: exactly what Resume all brings back. A run that ended is not resumed. */
export function resumable(runs: readonly TailRun[], pausedHere: ReadonlySet<string>): string[] {
  const live = new Set(runs.filter((r) => r.appId === AGENT_APP).map((r) => r.runId));
  return [...pausedHere].filter((id) => live.has(id));
}

/** Forget paused ids whose run has ended (its row left the sidebar). Returns the same set when nothing changed. */
export function prunePaused(pausedHere: ReadonlySet<string>, runs: readonly TailRun[]): ReadonlySet<string> {
  const keep = resumable(runs, pausedHere);
  return keep.length === pausedHere.size ? pausedHere : new Set(keep);
}

/**
 * The control centre's switches, in the hub's order. A control whose state the shell does not have is left out (Mic when no
 * voice app is there and nothing holds the microphone). Pause all turns into Resume all while any run paused here is live.
 */
export function controlsFor(i: ControlsInput): Control[] {
  const out: Control[] = [];
  if (i.voiceAvailable || i.mic.on) {
    out.push(i.mic.on
      ? { id: "mic", label: "Mic", icon: "mic", pressed: true, sub: `${i.mic.who ? `${i.mic.who} is listening` : "Listening"}. Press to stop` }
      : { id: "mic", label: "Mic", icon: "mic", pressed: false, sub: "Start voice" });
  }
  out.push(i.quietHour
    ? { id: "dnd", label: "Do Not Disturb", icon: "bell", pressed: true, disabled: true, sub: "A quiet hour is holding alerts. End it from its chip" }
    : { id: "dnd", label: "Do Not Disturb", icon: "bell", pressed: i.dnd, sub: i.dnd ? "On: only urgent alerts come through" : "Hold back alerts from apps" });
  out.push({ id: "presenting", label: "Presenting", icon: i.presenting ? "eyeoff" : "eye", pressed: i.presenting, sub: i.presenting ? "On: private details are hidden" : "Hide private details while you share your screen" });
  const back = resumable(i.runs, i.pausedHere);
  if (back.length) out.push({ id: "pause", label: "Resume all", icon: "play", pressed: true, sub: `Resume the ${plural(back.length, "run")} paused here` });
  else {
    const n = pausable(i.runs, i.pausedHere).length;
    out.push({ id: "pause", label: "Pause all", icon: "pause", pressed: false, disabled: n === 0, sub: n ? `Pause ${plural(n, "Agent run")}` : "No Agent run is working" });
  }
  return out;
}

/** Said with a pause that reached a run with no view: the Agent can hold such a run for a few minutes only (its `headless` answer). */
export const CC_HEADLESS_NOTE = "A run with no view stays paused for a few minutes at most, then it stops.";

/** What the live region says after a press. */
export function pausedNote(asked: number, failed: number): string {
  if (!asked) return "No Agent run is working.";
  const ok = asked - failed;
  if (!ok) return `Could not pause ${asked === 1 ? "the run" : "the runs"}.`;
  return `Paused ${plural(ok, "run")}${failed ? `; ${plural(failed, "run")} could not be paused` : ""}. Resume all brings ${ok === 1 ? "it" : "them"} back.`;
}
export function resumedNote(asked: number, failed: number): string {
  const ok = asked - failed;
  if (!asked) return "Nothing paused here is still running.";
  return ok ? `Resumed ${plural(ok, "run")}${failed ? `; ${plural(failed, "run")} could not be resumed` : ""}.` : `Could not resume ${asked === 1 ? "the run" : "the runs"}.`;
}

// ---------------------------------------------------------------- Open: where an entry lands

export interface PlaceItem { id: string; appId: string; slot?: string }
export type OpenPlan = { kind: "focus"; id: string } | { kind: "beside" };

/**
 * Open lands in the pane that owns the run: the focused pane when it is the app's, else the app's first pane. With no pane of
 * the app open, it splits beside the focused pane (never replacing it).
 */
export function openPlan(appId: string, items: readonly PlaceItem[], focusedId: string | null): OpenPlan {
  const own = items.filter((i) => i.appId === appId && (i.slot === undefined || i.slot === "pane" || i.slot === "full-page"));
  const here = own.find((i) => i.id === focusedId) ?? own[0];
  return here ? { kind: "focus", id: here.id } : { kind: "beside" };
}

// ---------------------------------------------------------------- the press: a click or a hold

export type PressResult = "click" | "held" | "cancelled" | "none";
export type PressPhase = "idle" | "pressing" | "held" | "cancelled";

/** The press as a tiny state machine, so the pointer and Enter share one rule. Pure: the store runs the timer. */
export function pressNext(phase: PressPhase, ev: "down" | "timer" | "slop" | "up"): { phase: PressPhase; result?: PressResult; open?: boolean } {
  switch (ev) {
    case "down": return phase === "idle" ? { phase: "pressing" } : { phase };
    case "timer": return phase === "pressing" ? { phase: "held", open: true } : { phase };
    case "slop": return phase === "pressing" ? { phase: "cancelled" } : { phase };
    case "up": return { phase: "idle", result: phase === "pressing" ? "click" : phase === "held" ? "held" : phase === "cancelled" ? "cancelled" : "none" };
  }
}
