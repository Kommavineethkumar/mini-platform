import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";

const host = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, entries: [] as { id: string; spec: { at: string } }[], did: [] as string[], refuse: false }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: async () => ({}),
  get settings() { return host.settings; },
  updateSettings: async (patch: object) => { host.did.push("settings"); host.settings = { ...host.settings, ...patch }; return host.settings; },
  cap: async (_c: string, op: string, a: { id: string; daily: string }) => {
    if (host.refuse) throw new Error("Mini said no.");
    if (op === "list") return { schedules: host.entries };
    host.did.push(op);
    host.entries = op === "set" ? [{ id: a.id, spec: { at: a.daily } }] : [];
    return {};
  },
} }));
import { REMINDER_ACTION, setReminder } from "../src/reminderAction";

beforeEach(() => { Object.assign(host, { settings: {}, entries: [], did: [], refuse: false }); });

describe("the morning reminder, set by an agent", () => {
  it("is turned on once Mini has taken it, and off again with its time kept", async () => {
    const on = await setReminder({ on: true, time: "07:30" });
    expect(on).toMatchObject({ on: true, time: "07:30", undo: { action: REMINDER_ACTION, input: { on: false, time: "09:00", mondays: false } } });
    expect(host.did).toEqual(["set", "settings"]);
    expect(host.settings).toEqual({ remind: true, remindAt: "07:30", remindHello: false });
    expect(host.entries).toMatchObject([{ id: "morning", spec: { at: "07:30" } }]);
    host.did = [];
    expect(await setReminder({ on: false })).toMatchObject({ on: false, time: "07:30", message: "The morning reminder is off." });
    expect(host.did).toEqual(["settings", "remove"]);
    expect(host.settings).toMatchObject({ remind: false, remindAt: "07:30" });
  });
  it("is taken back by its undo, and offers none when nothing changed", async () => {
    host.settings = { remind: true, remindAt: "08:15", remindHello: true };
    const was = host.settings, { undo } = await setReminder({ on: true, time: "10:00", mondays: false });
    await setReminder(undo?.input);
    expect(host.settings).toEqual(was); expect(host.entries[0]?.spec.at).toBe("08:15");
    expect((await setReminder({ on: true })).undo).toBeUndefined();
  });
  it("refuses a time that is none, and changes nothing", async () => {
    for (const time of ["9", "25:00", "", 9]) await expect(setReminder({ on: true, time })).rejects.toMatchObject({ code: "invalid_input", message: "Give a time like 09:00." });
    for (const bad of [undefined, {}, { on: "yes" }, { on: true, mondays: "yes" }]) await expect(setReminder(bad)).rejects.toMatchObject({ code: "invalid_input" });
    expect(host.did).toEqual([]);
  });
  it("stays off when Mini refuses it, and goes off whatever Mini says", async () => {
    host.refuse = true;
    await expect(setReminder({ on: true })).rejects.toThrow("Mini said no."); expect(host.settings).toEqual({});
    host.settings = { remind: true, remindAt: "09:00" };
    await setReminder({ on: false }); expect(host.settings).toMatchObject({ remind: false });
  });
  it("keeps Mondays as they were when they are left out", async () => {
    expect(await setReminder({ on: true, mondays: true })).toMatchObject({ mondays: true, message: "The morning reminder is on, at 09:00, with people to say hello to on Mondays. It works while Mini is open." });
    expect(await setReminder({ on: true, time: "08:00" })).toMatchObject({ mondays: true });
    expect(host.settings).toEqual({ remind: true, remindAt: "08:00", remindHello: true });
  });
  it("is answered by the view, since only a view may change settings", () => {
    expect(manifest.actions.find((a) => a.id === REMINDER_ACTION)).toMatchObject({ handler: "ui", view: "main", sideEffect: "local" });
  });
});
