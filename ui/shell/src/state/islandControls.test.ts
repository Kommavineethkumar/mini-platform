// One island as a controller (labs.islandcc), the model: which controls show, what Pause all and Resume all touch, where Open
// lands, and the press that is a click or a hold.
import { describe, expect, it } from "vitest";
import { AGENT_APP, type TailRun } from "./pointerTail";
import { controlsFor, openPlan, pausable, pausedNote, pressNext, prunePaused, resumable, resumedNote, type ControlsInput, type PressPhase } from "./islandControls";

const run = (runId: string, over: Partial<TailRun> = {}): TailRun => ({
  appId: AGENT_APP, runId, title: `Run ${runId}`, waiting: false,
  entry: { appId: AGENT_APP, id: `run:${runId}`, kind: "run", title: "Working…", state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run" }] },
  ...over,
});
const base = (over: Partial<ControlsInput> = {}): ControlsInput => ({
  mic: { on: false }, voiceAvailable: true, dnd: false, quietHour: false, presenting: false, runs: [], pausedHere: new Set(), ...over,
});
const ids = (i: ControlsInput) => controlsFor(i).map((c) => c.id);
const ctl = (i: ControlsInput, id: string) => {
  const c = controlsFor(i).find((x) => x.id === id);
  if (!c) throw new Error(`no ${id}`);
  return c;
};

describe("controlsFor", () => {
  it("offers Mic, Do Not Disturb, Presenting and Pause all, in the hub's order", () => {
    expect(ids(base({ runs: [run("a")] }))).toEqual(["mic", "dnd", "presenting", "pause"]);
  });

  it("leaves Mic out when the shell has no voice capture and nothing holds the microphone", () => {
    expect(ids(base({ voiceAvailable: false }))).toEqual(["dnd", "presenting", "pause"]);
    // Something else holds the microphone: Mic is there, to stop it.
    const m = ctl(base({ voiceAvailable: false, mic: { on: true, who: "Notes" } }), "mic");
    expect(m).toMatchObject({ pressed: true });
    expect(m.sub).toContain("Notes is listening");
  });

  it("mirrors the shell's own switches", () => {
    const on = base({ mic: { on: true }, dnd: true, presenting: true });
    expect(ctl(on, "mic").pressed).toBe(true);
    expect(ctl(on, "dnd")).toMatchObject({ pressed: true, sub: "On: only urgent alerts come through" });
    expect(ctl(on, "presenting")).toMatchObject({ pressed: true, icon: "eyeoff" });
    const off = base();
    expect(ctl(off, "mic")).toMatchObject({ pressed: false, sub: "Start voice" });
    expect(ctl(off, "dnd").pressed).toBe(false);
    expect(ctl(off, "presenting")).toMatchObject({ pressed: false, icon: "eye" });
  });

  it("only shows Do Not Disturb while a quiet hour holds it: the hour's own chip ends it", () => {
    expect(ctl(base({ quietHour: true }), "dnd")).toMatchObject({ pressed: true, disabled: true });
  });

  it("Pause all counts the working Agent runs and waits when there are none", () => {
    expect(ctl(base(), "pause")).toMatchObject({ label: "Pause all", disabled: true, sub: "No Agent run is working" });
    expect(ctl(base({ runs: [run("a"), run("b")] }), "pause")).toMatchObject({ label: "Pause all", pressed: false, sub: "Pause 2 Agent runs" });
    expect(ctl(base({ runs: [run("a")] }), "pause").disabled).toBeFalsy();
  });

  it("turns into Resume all while a run paused here is still live", () => {
    const c = ctl(base({ runs: [run("a"), run("b")], pausedHere: new Set(["a"]) }), "pause");
    expect(c).toMatchObject({ label: "Resume all", pressed: true, icon: "play", sub: "Resume the 1 run paused here" });
    // The run paused here has ended: back to Pause all.
    expect(ctl(base({ runs: [run("b")], pausedHere: new Set(["a"]) }), "pause").label).toBe("Pause all");
  });
});

describe("Pause all and Resume all", () => {
  it("pauses only the Agent's working runs: not another app's, not one waiting on you, not one already paused here", () => {
    const runs = [run("a"), run("w", { waiting: true }), run("x", { appId: "dev.other.app" }), run("p")];
    expect(pausable(runs, new Set(["p"])).map((r) => r.runId)).toEqual(["a"]);
  });

  it("resumes exactly the runs paused here that are still live, nothing else", () => {
    const runs = [run("a"), run("b"), run("c")];
    expect(resumable(runs, new Set(["a", "gone"]))).toEqual(["a"]);
    expect(resumable(runs, new Set())).toEqual([]);
  });

  it("forgets paused runs that ended, and keeps the same set when nothing did", () => {
    const here = new Set(["a", "b"]);
    expect(prunePaused(here, [run("a"), run("b")])).toBe(here);
    expect([...prunePaused(here, [run("a")])]).toEqual(["a"]);
  });

  it("says what happened in plain words", () => {
    expect(pausedNote(0, 0)).toBe("No Agent run is working.");
    expect(pausedNote(2, 0)).toBe("Paused 2 runs. Resume all brings them back.");
    expect(pausedNote(2, 1)).toBe("Paused 1 run; 1 run could not be paused. Resume all brings it back.");
    expect(pausedNote(1, 1)).toBe("Could not pause the run.");
    expect(resumedNote(2, 0)).toBe("Resumed 2 runs.");
    expect(resumedNote(0, 0)).toBe("Nothing paused here is still running.");
    expect(resumedNote(1, 1)).toBe("Could not resume the run.");
  });
});

describe("openPlan", () => {
  const items = [
    { id: "n1", appId: "dev.mini.notes", slot: "pane" },
    { id: "a1", appId: AGENT_APP, slot: "pane" },
    { id: "a2", appId: AGENT_APP, slot: "pane" },
    { id: "s1", appId: "dev.mini.files", slot: "sidebar-panel" },
  ];
  it("lands in the pane that owns it, the focused one first", () => {
    expect(openPlan(AGENT_APP, items, "n1")).toEqual({ kind: "focus", id: "a1" });
    expect(openPlan(AGENT_APP, items, "a2")).toEqual({ kind: "focus", id: "a2" });
  });
  it("splits beside the focused pane when no pane of the app is open (a sidebar panel is not a pane)", () => {
    expect(openPlan("dev.mini.files", items, "n1")).toEqual({ kind: "beside" });
    expect(openPlan("dev.mini.browser", items, "n1")).toEqual({ kind: "beside" });
  });
});

describe("the press", () => {
  const run2 = (evs: ("down" | "timer" | "slop" | "up")[]) => {
    let phase: PressPhase = "idle";
    let result: string | undefined, opened = false;
    for (const e of evs) { const r = pressNext(phase, e); phase = r.phase; if (r.result) result = r.result; if (r.open) opened = true; }
    return { phase, result, opened };
  };
  it("a short press is a click: the card", () => { expect(run2(["down", "up"])).toEqual({ phase: "idle", result: "click", opened: false }); });
  it("held past the time it opens the control centre, and the release is not a click", () => { expect(run2(["down", "timer", "up"])).toEqual({ phase: "idle", result: "held", opened: true }); });
  it("moving away while pressing is neither", () => { expect(run2(["down", "slop", "timer", "up"])).toEqual({ phase: "idle", result: "cancelled", opened: false }); });
  it("a release with no press does nothing", () => { expect(run2(["up"]).result).toBe("none"); expect(run2(["timer"]).opened).toBe(false); });
});
