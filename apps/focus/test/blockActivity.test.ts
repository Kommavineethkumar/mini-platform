// The buttons on the running block's entry in the island: each runs one of Focus's own actions, for the workspace the block is in.
import { describe, expect, it } from "vitest";
import { parseActivityCall } from "@mini/sdk/activities";
import manifest from "../manifest.json";
import { blockCall, type Moment } from "../src/blockActivity";

const NOW = 1_800_000_000_000;
type Button = { id: string; label: string; action: string; input: unknown };
const buttons = (m: Moment, ws?: string) => blockCall(m, NOW, ws).actions as Button[];
const running: Moment = { state: "running", endsAt: NOW + 25 * 60_000, durationMin: 25, fresh: true };

describe("the block's entry in the island", () => {
  it("pauses, adds five minutes and goes on without opening Focus", () => {
    expect(buttons(running, "local:one")).toEqual([
      { id: "pause", label: "Pause", action: "focus.session.pause.v1", input: { expectedWorkspace: "local:one" } },
      { id: "more", label: "Add 5 min", action: "focus.session.extend.v1", done: "5 minutes added", input: { expectedWorkspace: "local:one" } },
    ]);
    expect(buttons({ state: "paused", remainingMs: 60_000 }, "local:one")).toEqual([{ id: "resume", label: "Resume", action: "focus.session.resume.v1", input: { expectedWorkspace: "local:one" } }]);
  });
  it("names only actions Focus declares, in calls the host takes", () => {
    for (const m of [running, { ...running, fresh: false }, { state: "paused", remainingMs: 60_000 }] as Moment[]) {
      expect(parseActivityCall(blockCall(m, NOW, "local:one"))).toMatchObject({ ok: true, ignored: [] });
      for (const b of buttons(m)) expect(manifest.actions.find((a) => a.id === b.action)).toMatchObject({ sideEffect: "local", handler: "worker" });
    }
  });
  it("says of a block ended within its first minute how long it was, not that it still counts down", () => {
    const end = (minutes: number) => (blockCall({ state: "done", minutes }, NOW).final as { subtitle?: string }).subtitle;
    // What the end leaves out stays as it was on the entry.
    expect(end(0)).toBe("Under a minute");
    expect(end(25)).toBe("25 min");
  });
});
