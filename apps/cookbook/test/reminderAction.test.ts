import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { fakeSchedule } from "./schedule";

const shell = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, cap: (async () => ({})) as (c: string, op: string, a: unknown) => Promise<unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return shell.settings; },
  updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
  cap: (c: string, op: string, a: unknown) => shell.cap(c, op, a),
} }));
import { clock } from "../src/remind";
import { REMINDER_ACTION, setReminder } from "../src/reminderAction";

let schedule: ReturnType<typeof fakeSchedule>;
beforeEach(() => {
  schedule = fakeSchedule(); shell.settings = {};
  shell.cap = async (_c, op, a) => schedule.caps.schedule(op, a as never);
});

describe("the morning reminder, set by the agent", () => {
  it("turns it on at a time, and its undo turns it off with the time it had", async () => {
    const set = await setReminder({ on: true, time: "07:30" });
    expect(set).toEqual({ on: true, time: "07:30", message: `Morning reminder on, at ${clock("07:30")}. It shows only while Mini is open.`, undo: { action: REMINDER_ACTION, input: { on: false, time: "09:00" }, title: "Turn the morning reminder off again" } });
    expect(shell.settings).toEqual({ remind: true, remindAt: "07:30" });
    expect(schedule.entries.get("morning")).toMatchObject({ action: "cookbook.remind.v1", spec: { at: "07:30" } });
    await setReminder(set.undo!.input);
    expect(shell.settings).toEqual({ remind: false, remindAt: "09:00" }); expect(schedule.entries.size).toBe(0);
  });
  it("keeps the time when none is given, and has nothing to undo when it was so already", async () => {
    await setReminder({ on: true, time: "06:15" });
    expect(await setReminder({ on: true })).toMatchObject({ on: true, time: "06:15", undo: null });
    expect(await setReminder({ on: false })).toMatchObject({ on: false, time: "06:15", message: "Morning reminder off.", undo: { input: { on: true, time: "06:15" } } });
    expect(shell.settings).toEqual({ remind: false, remindAt: "06:15" });
  });
  it("changes nothing for a time it cannot read, or with no on or off", async () => {
    for (const time of ["9", "25:00", "9 am", "", null]) await expect(setReminder({ on: true, time })).rejects.toMatchObject({ code: "invalid_input", message: "Give a time like 09:00." });
    for (const input of [undefined, {}, { on: "yes" }]) await expect(setReminder(input)).rejects.toMatchObject({ code: "invalid_input" });
    expect(shell.settings).toEqual({}); expect(schedule.entries.size).toBe(0);
  });
  it("stays off when Mini refuses to turn it on, and goes off whatever Mini says", async () => {
    shell.cap = async () => { throw new Error("Not allowed."); };
    await expect(setReminder({ on: true })).rejects.toThrow("Not allowed.");
    expect(shell.settings).toEqual({});
    shell.settings = { remind: true, remindAt: "07:00" };
    expect(await setReminder({ on: false })).toMatchObject({ on: false, time: "07:00" });
    expect(shell.settings).toEqual({ remind: false, remindAt: "07:00" });
  });
  it("runs in the main view, where the settings can be changed", () => {
    expect(manifest.actions.find((x) => x.id === REMINDER_ACTION)).toMatchObject({ handler: "ui", view: "main", sideEffect: "local" });
  });
});
