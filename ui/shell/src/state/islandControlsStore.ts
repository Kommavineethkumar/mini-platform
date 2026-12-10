// One island as a controller (Labs: labs.islandcc), the store. The model is state/islandControls.ts, the view
// frame/IslandControls.tsx; the island (frame/Island.tsx) opens it on a press and hold, or on a held Enter.
//
// What it may do, and nothing else (each is a switch the shell already has, used exactly as its own button uses it):
//   Mic             start the shell's voice capture (`startVoice`), or stop the microphone as the "Mic in use" chip does
//   Do Not Disturb  Mini's one Do Not Disturb (state/proactive.ts `setDnd`), on until turned off
//   Presenting      the Presenting switch (state/audience.ts `setPresenting`)
//   Pause all       each working Agent run through the Agent's own `agent.run.pause.v1`, invoked as the person like any other
//                   action, so grants and approvals apply as before. Resume all resumes exactly the runs paused here, once.
//                   It never approves anything and never resumes a run it did not pause (one already paused elsewhere is
//                   left out of the list it brings back).
//   Open            an island entry lands in the pane that owns it, or splits beside the focused pane
//   The Island app's pill  a press and hold there (`island.hold`, a gesture only) opens the same control centre (`appHold`)
// Session only: the list of runs paused here is kept in this window's memory and nothing is stored or sent.
import { computed, effect, signal } from "@preact/signals";
import type { InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import { frameById, waitReady } from "../frame/bridge";
import { micActive, micBridge } from "../frame/micRuntime";
import { startVoice, voiceAvailable } from "../frame/voice/start";
import { routeEnv } from "../frame/voice/routeEnv";
import { audienceContext, presenting, setPresenting } from "./audience";
import { activityState, routeAct } from "./islandActivities";
import {
  CC_HEADLESS_NOTE, CC_HOLD_MS, CC_SLOP, controlsFor, openPlan, pausable, pausedNote, pressNext, prunePaused, resumable, resumedNote,
  type Control, type ControlId, type PlaceItem, type PressPhase, type PressResult,
} from "./islandControls";
import { labIslandControls } from "./labSignals";
import { runsFrom, type TailRun } from "./pointerTail";
import { dnd, setDnd } from "./proactive";
import { quietActive } from "./quietSignals";
import { sidebarEntries } from "./sidebar";
import { appById, failToast, focusView, focusedId, islandEntries, islandOpen, layout, openView, toast } from "./store";

/** The Agent's pause action (apps/agent/src/worker.ts), the way the Browser, Remote and the CLI already pause a run. */
export const PAUSE_ACTION = "agent.run.pause.v1";

export interface CcDeps {
  micOn: () => { on: boolean; who?: string };
  voiceAvailable: () => boolean;
  startVoice: () => void;
  stopMic: () => void;
  dnd: () => boolean;
  setDnd: (on: boolean) => Promise<void>;
  presenting: () => boolean;
  setPresenting: (on: boolean) => void;
  quietHour: () => boolean;
  runs: () => TailRun[];
  pause: (runId: string, resume: boolean) => Promise<InvokeResponse>;
  /** Where things are: the panes on screen and the focused one. */
  items: () => PlaceItem[];
  focusedId: () => string | null;
  focus: (id: string) => void;
  /** Open the app beside the focused pane; resolves when its frame is ready (or gives up). */
  openBeside: (appId: string) => Promise<boolean>;
  route: (op: "open", key: string) => void;
}

async function frameReady(id: string, ms = 8000): Promise<boolean> {
  for (let i = 0; i < ms / 50; i++) {
    const c = frameById(id);
    if (c) return waitReady(c, ms);
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

export const ccDeps: CcDeps = {
  micOn: () => { const m = micActive.value; return m ? { on: true, who: appById.value.get(m.appId)?.manifest.name ?? m.appId } : { on: false }; },
  voiceAvailable,
  startVoice: () => startVoice("button"),
  stopMic: () => micBridge.stopByUser(),
  dnd: () => dnd.value,
  setDnd: (on) => setDnd(on),
  presenting: () => presenting.value,
  setPresenting,
  quietHour: () => quietActive.value,
  // The rows as published, before the sidebar's privacy step: Presenting (a switch of this same control centre) takes the
  // actions off a private row, a hidden row or an app-scoped sidebar drops it, and a run that cannot be seen here could be
  // neither paused nor brought back. Only ids and state are read; the title is left behind.
  runs: () => runsFrom(sidebarEntries.value.filter((e) => appById.value.get(e.appId)?.enabled)).map((r) => ({ ...r, title: "" })),
  pause: (runId, resume) => api.invoke({ action: PAUSE_ACTION, input: resume ? { task: runId, resume: true } : { task: runId } }),
  items: () => layout.value.items.map((i) => ({ id: i.id, appId: i.appId, slot: i.slot })),
  focusedId: () => focusedId.value,
  focus: (id) => focusView(id),
  openBeside: async (appId) => { const id = openView({ appId, placement: "beside" }); return id ? frameReady(id) : false; },
  route: (op, key) => { routeAct(routeEnv, op, key, undefined, activityState.peek(), islandEntries.peek(), audienceContext.peek()); },
};
let deps: CcDeps = ccDeps;
/** Bumped when the deps are swapped, so what the controls read is read again. */
const depsAt = signal(0);
/** Test hook: swap what the controls read and call. */
export function setCcDepsForTest(d: Partial<CcDeps> | null): void { deps = d ? { ...ccDeps, ...d } : ccDeps; depsAt.value++; }

// ---------------------------------------------------------------- state

/** The control centre is open (in the band, in the island's place). */
export const ccOpen = signal(false);
/** The island is pressed and not yet held (or held, until it is let go): the island stays where it is meanwhile. */
export const ccPress = signal<PressPhase>("idle");
/** Run ids paused from here, to bring back with Resume all. */
export const ccPaused = signal<ReadonlySet<string>>(new Set());
/** The last thing a control did, for the live region. */
export const ccNote = signal("");
/** A pause or resume is on its way: the button waits. */
export const ccBusy = signal(false);

/** The control centre's switches now. */
export const ccControls = computed<Control[]>(() => {
  void depsAt.value;
  return controlsFor({
    mic: deps.micOn(), voiceAvailable: deps.voiceAvailable(), dnd: deps.dnd(), quietHour: deps.quietHour(), presenting: deps.presenting(),
    runs: deps.runs(), pausedHere: ccPaused.value,
  });
});

let holdTimer: ReturnType<typeof setTimeout> | null = null;
let from: { x: number; y: number } | null = null;
/** The window lost focus mid-press: it is not a hold, and the control centre does not open behind another window. */
const onWindowBlur = () => { pressCancel(); };
const clearHold = () => {
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = null;
  if (typeof window !== "undefined") window.removeEventListener("blur", onWindowBlur);
};

function step(ev: "down" | "timer" | "slop" | "up"): PressResult | undefined {
  const r = pressNext(ccPress.peek(), ev);
  ccPress.value = r.phase === "idle" ? "idle" : r.phase;
  if (r.open) openControls();
  return r.result;
}

/** The island is pressed (a pointer at `at`, or Enter with no point). Held CC_HOLD_MS, it opens the control centre. */
export function pressStart(at?: { x: number; y: number }): void {
  if (!labIslandControls.peek() || ccPress.peek() !== "idle") return;
  from = at ?? null;
  step("down");
  clearHold();
  if (typeof window !== "undefined") window.addEventListener("blur", onWindowBlur);
  holdTimer = setTimeout(() => {
    clearHold();
    step("timer");
    // The island gives its place to the control centre, so the release may land anywhere: any release ends the press.
    if (typeof window === "undefined") return;
    const done = () => {
      for (const t of ["pointerup", "pointercancel", "keyup", "blur"] as const) window.removeEventListener(t, done);
      if (ccPress.peek() === "held") ccPress.value = "idle";
    };
    for (const t of ["pointerup", "pointercancel", "keyup", "blur"] as const) window.addEventListener(t, done);
  }, CC_HOLD_MS);
}
/** The pointer moved while pressing: further than CC_SLOP and it is not a hold. */
export function pressMove(at: { x: number; y: number }): void {
  if (ccPress.peek() !== "pressing" || !from) return;
  if (Math.hypot(at.x - from.x, at.y - from.y) > CC_SLOP) { clearHold(); step("slop"); }
}
/** Escape while pressing: not a hold, and the release that follows is not a click either. */
export function pressAbort(): void {
  if (ccPress.peek() !== "pressing") return;
  clearHold();
  step("slop");
}
/** Let go: "click" (a short press: the card), "held" (the control centre opened), "cancelled" or "none". */
export function pressEnd(): PressResult {
  clearHold();
  from = null;
  return step("up") ?? "none";
}
/** The press went away (the pointer left, the window lost focus). */
export function pressCancel(): void {
  clearHold();
  from = null;
  if (ccPress.peek() !== "idle") ccPress.value = "idle";
}

// ---------------------------------------------------------------- the Island app's pill

/** A press the Island app reported that never ended (its frame went away mid-press) is let go after this. */
export const APP_PRESS_MAX_MS = CC_HOLD_MS * 4;
let appPressTimer: ReturnType<typeof setTimeout> | null = null;
const clearAppPress = () => { if (appPressTimer) clearTimeout(appPressTimer); appPressTimer = null; };

/**
 * The Island app's own pill was pressed and held (`island.hold`, a gesture only; frame/voice/IslandHost.tsx passes on only what
 * the Island app's presenting frame says). The app times the hold by the same rule as the island here (`ISLAND_HOLD`); the shell
 * only follows it: `start` keeps the island where it is while pressed, `held` opens the control centre, `end` lets go. With the
 * lab off nothing happens. It opens the controls and nothing else: every control still does only what its own button does.
 */
export function appHold(phase: "start" | "held" | "end"): void {
  if (!labIslandControls.peek()) return;
  if (phase === "start") {
    if (ccOpen.peek() || ccPress.peek() !== "idle") return;
    ccPress.value = "pressing";
    clearAppPress();
    appPressTimer = setTimeout(() => { appPressTimer = null; if (ccPress.peek() === "pressing") ccPress.value = "idle"; }, APP_PRESS_MAX_MS);
    return;
  }
  // A hold, or the press is over: the island no longer waits on it (once open, the control centre keeps the island's place).
  clearAppPress();
  if (phase === "held" && !holdTimer) { if (ccPress.peek() !== "idle") ccPress.value = "idle"; openControls(); return; }
  if (phase === "end" && !holdTimer && ccPress.peek() === "pressing") ccPress.value = "idle";
}

export function openControls(): boolean {
  if (!labIslandControls.peek()) return false;
  islandOpen.value = false;
  ccNote.value = "";
  ccPaused.value = prunePaused(ccPaused.peek(), deps.runs());
  ccOpen.value = true;
  return true;
}
export function closeControls(): void { ccOpen.value = false; }

// ---------------------------------------------------------------- the controls

/** The pause action's answer, when it ran. */
const outOf = (r: InvokeResponse) => (r.status === "ok" ? (r.output as { requested?: unknown; paused?: unknown; headless?: unknown } | null) : null);
const answered = (r: InvokeResponse) => r.status === "ok" && outOf(r)?.requested !== false;

async function pauseAll(): Promise<void> {
  const list = pausable(deps.runs(), ccPaused.peek());
  if (!list.length) { ccNote.value = pausedNote(0, 0); return; }
  ccBusy.value = true;
  let failed = 0, asked = 0, headless = false, said = false;
  const mine = new Set(ccPaused.peek());
  try {
    const res = await Promise.all(list.map((r) => deps.pause(r.runId, false).catch(() => null)));
    res.forEach((r, i) => {
      const run = list[i];
      if (!run) return;
      if (!r || !answered(r)) {
        failed++; asked++;
        if (r?.status === "pending") { said = true; toast("This needs your approval. Open Requests to decide.", { icon: "warn" }); }
        return;
      }
      // Already paused before this press (paused somewhere else): not ours to bring back.
      if (outOf(r)?.paused === true) return;
      asked++;
      mine.add(run.runId);
      if (outOf(r)?.headless === true) headless = true;
    });
  } finally {
    ccPaused.value = mine;
    ccBusy.value = false;
  }
  const note = asked ? pausedNote(asked, failed) : "Those runs were already paused.";
  ccNote.value = headless ? `${note} ${CC_HEADLESS_NOTE}` : note;
  // The live region is for a screen reader. A press that left a run unpaused, changed nothing on screen, or paused a run
  // that cannot wait for long, says so where it can be seen too.
  if (!said && (failed || !asked || headless)) toast(ccNote.value, { icon: "warn" });
}

async function resumeAll(): Promise<void> {
  const ids = resumable(deps.runs(), ccPaused.peek());
  if (!ids.length) { ccPaused.value = new Set(); ccNote.value = resumedNote(0, 0); return; }
  ccBusy.value = true;
  let failed = 0, gone = 0;
  const left = new Set<string>();
  try {
    const res = await Promise.all(ids.map((id) => deps.pause(id, true).catch(() => null)));
    res.forEach((r, i) => {
      if (r?.status !== "ok") { failed++; const id = ids[i]; if (id) left.add(id); }
      // The run ended meanwhile (the Agent answers `requested: false`): nothing was resumed, and it is not said to have been.
      else if (outOf(r)?.requested === false) gone++;
    });
  } finally {
    // One press brings them back: a run that could not be resumed stays in the list for another try.
    ccPaused.value = left;
    ccBusy.value = false;
  }
  ccNote.value = resumedNote(ids.length - gone, failed);
  if (failed) toast(ccNote.value, { icon: "warn" });
}

/** Press one control. */
export async function pressControl(id: ControlId): Promise<void> {
  const c = ccControls.peek().find((x) => x.id === id);
  if (!c || c.disabled || ccBusy.peek()) return;
  try {
    if (id === "mic") {
      if (c.pressed) { deps.stopMic(); ccNote.value = "Microphone stopped."; }
      else { deps.startVoice(); ccNote.value = "Voice started."; }
    } else if (id === "dnd") {
      await deps.setDnd(!c.pressed);
      ccNote.value = c.pressed ? "Do Not Disturb is off." : "Do Not Disturb is on until you turn it off.";
    } else if (id === "presenting") {
      deps.setPresenting(!c.pressed);
      ccNote.value = c.pressed ? "Presenting is off." : "Presenting is on: private details are hidden.";
    } else if (c.pressed) await resumeAll();
    else await pauseAll();
  } catch (e) {
    ccBusy.value = false;
    failToast(e);
  }
}

// ---------------------------------------------------------------- Open: the pane that owns it, or beside the focused one

/** Land in `appId`'s pane (or split beside the focused pane), then do `then` there. */
export async function landThen(appId: string, then: () => unknown): Promise<void> {
  const plan = openPlan(appId, deps.items(), deps.focusedId());
  if (plan.kind === "focus") deps.focus(plan.id);
  else if (!(await deps.openBeside(appId))) return;
  await then();
}

/** Open an island entry where it belongs (labs.islandcc on; with it off the island routes Open as before). */
export function openEntry(key: string, appId: string): void {
  islandOpen.value = false;
  closeControls();
  if (appId.startsWith("core")) { deps.route("open", key); return; }
  void landThen(appId, () => deps.route("open", key));
}

let wired = false;
/** Turning the lab off closes the control centre and forgets the press. Idempotent. */
export function wireIslandControls(): void {
  if (wired) return;
  wired = true;
  effect(() => { if (!labIslandControls.value) { pressCancel(); ccOpen.value = false; } });
}

/** Test hook: back to a clean slate. */
export function resetIslandControlsForTest(): void {
  clearAppPress();
  pressCancel();
  ccOpen.value = false;
  ccPaused.value = new Set();
  ccNote.value = "";
  ccBusy.value = false;
}
