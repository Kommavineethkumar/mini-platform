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
  it("reads every schedule Bot Studio, the Portal and bots write (the Agent's scheduleArgsFromHint grammar)", () => {
    const cases: [string, unknown][] = [
      ["Every hour", { kind: "hours", every: 1 }],
      ["Hourly", { kind: "hours", every: 1 }],
      ["Every minute", { kind: "minutes", every: 1 }],
      ["Every 15 minutes", { kind: "minutes", every: 15 }],
      ["Every 2 hrs", { kind: "hours", every: 2 }],
      ["Every 1d", { kind: "hours", every: 24 }],
      ["Every weekday at 9:00", { kind: "weekdays", at: "09:00" }],
      ["Weekdays at 8:30am", { kind: "weekdays", at: "08:30" }],
      ["Mon-Fri 07:15", { kind: "weekdays", at: "07:15" }],
      ["Mon, Tue, Wed, Thu, Fri 10:00", { kind: "weekdays", at: "10:00" }],
      ["Daily at 18:00", { kind: "daily", at: "18:00" }],
      ["Every day at 6:30 am", { kind: "daily", at: "06:30" }],
      ["Daily at 17:00.", { kind: "daily", at: "17:00" }],
      ["8:30am", { kind: "daily", at: "08:30" }],
      ["at 9", { kind: "daily", at: "09:00" }],
      ["5 pm", { kind: "daily", at: "17:00" }],
      ["Mon, Wed at 9am", { kind: "days", at: "09:00", days: [1, 3] }],
      ["Mon, Wed and Fri at 9", { kind: "days", at: "09:00", days: [1, 3, 5] }],
      ["Tue Thu 7:05pm", { kind: "days", at: "19:05", days: [2, 4] }],
      ["Weekends 10:00", { kind: "days", at: "10:00", days: [0, 6] }],
      ["Every Sunday at 20.30", { kind: "days", at: "20:30", days: [0] }],
    ];
    for (const [hint, form] of cases) expect([hint, parseSchedulePreset(hint)]).toEqual([hint, form]);
    for (const bad of ["Mon 9", "9", "Daily", "Daily 25:00", "Every 0 minutes", "When the build breaks", "Funday at 9", "", undefined]) expect(parseSchedulePreset(bad)).toBeUndefined();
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
