import { describe, expect, it } from "vitest";
import { defaultCatchUp, parseSchedulePreset } from "../src/core";

describe("bot schedule presets", () => {
  it("parses time and interval hints", () => {
    expect(parseSchedulePreset("Weekdays 09:00")).toEqual({ kind: "weekdays", at: "09:00" });
    expect(parseSchedulePreset("Daily at 18:00")).toEqual({ kind: "daily", at: "18:00" });
    expect(parseSchedulePreset("Every 30m")).toEqual({ kind: "minutes", every: 30 });
    expect(parseSchedulePreset("Every 2 hours")).toEqual({ kind: "hours", every: 2 });
    expect(parseSchedulePreset("Daily 99:99")).toBeUndefined();
  });
  it("defaults catch-up according to the interval", () => {
    expect(defaultCatchUp({ kind: "minutes", every: 59 })).toBe(false);
    expect(defaultCatchUp({ kind: "minutes", every: 60 })).toBe(true);
    expect(defaultCatchUp({ kind: "weekdays", at: "09:00" })).toBe(true);
  });
});

import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

it.each([
  [{ every: "30m" }, false],
  [{ daily: "08:30" }, true],
  [{ every: "30m", catchUp: true }, true],
  [{ daily: "08:30", catchUp: false }, false],
])("passes catch-up to the host for %o", async (schedule, expected) => {
  const { ctx, caps } = fakeCtx();
  const result = await worker["recipes.routine.create.v1"]({ conversationId: "bot", prompt: "Check", ...schedule }, ctx);
  expect(result.routine.catchUp).toBe(expected);
  expect(caps.find((c) => c.capability === "schedule" && c.op === "set")?.args.catchUp).toBe(expected);
});
