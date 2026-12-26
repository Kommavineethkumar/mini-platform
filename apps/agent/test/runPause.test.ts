import { describe, expect, it } from "vitest";
import { runPauseState, runPauseWords } from "../src/ui/runPause";

type S = Parameters<typeof runPauseState>[0];
const state = (session: object, runs: object = {}, conv: object | undefined = { id: "c1" }): S =>
  ({ session: { queue: [], ...session }, runs, conv }) as never;
const going = { running: true, runId: "r1", conversationId: "c1" };

describe("runPauseState: what pausing offers for the open chat", () => {
  it("offers nothing without a run going", () => {
    expect(runPauseState(state({ running: false }))).toBeUndefined();
    expect(runPauseState(state({ running: false, runId: "r1", pauseRequested: true }))).toBeUndefined();
  });

  it("offers Pause for a run going, naming the run and chat it was read for", () => {
    expect(runPauseState(state(going))).toEqual({ kind: "pause", runId: "r1", conversationId: "c1" });
  });

  it("offers to cancel a pause the run has not reached yet", () => {
    expect(runPauseState(state({ ...going, pauseRequested: true }, { r1: { id: "r1" } }))?.kind).toBe("cancel");
  });

  it("offers Resume once the run holds", () => {
    expect(runPauseState(state({ ...going, pauseRequested: true }, { r1: { id: "r1", paused: true } }))?.kind).toBe("resume");
  });

  it("offers nothing while the run waits for a free slot", () => {
    expect(runPauseState(state({ running: true, waiting: true, conversationId: "c1" }))).toBeUndefined();
  });

  it("offers nothing in a bot's chat", () => {
    expect(runPauseState(state(going, {}, { id: "c1", bot: true }))).toBeUndefined();
  });

  it("offers nothing for a run the person took over (Hand back is its way on)", () => {
    expect(runPauseState(state({ ...going, pauseRequested: true }, { r1: { id: "r1", paused: true, takenOver: true } }))).toBeUndefined();
  });
});

describe("runPauseWords", () => {
  it("uses plain words, and no ids", () => {
    expect(Object.values(runPauseWords).map((w) => w.label)).toEqual(["Pause the run", "Cancel pause", "Resume the run"]);
  });
});
