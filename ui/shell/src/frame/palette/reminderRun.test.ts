// @vitest-environment happy-dom
// What was pressed on a reminder in the launcher, and its Undo, against a list of reminders that others change too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toasts } from "../../state/store";
import { waitsAgain, wentOff } from "../../state/reminderWent";
import { readReminders } from "../../pages/reminders/logic";
import { must } from "../../testSupport";
import { runReminder } from "./reminderRun";
import { reminderVerbs, wentVerbs, type ReminderJob } from "./reminders";

type Row = Record<string, unknown> & { id: string };
let rows: Row[] = [];
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  const does = (action: string, input: Row): unknown => {
    if (action === "platform.reminder.list.v1") return { reminders: rows };
    if (action === "platform.reminder.remove.v1") { const had = rows.length; rows = rows.filter((r) => r.id !== input.id); return { removed: rows.length < had }; }
    const { at, ...rest } = input, row = { ...rest, id: input.id ?? "new", when: at ? "Once" : "Daily", nextAt: at ? Date.parse(String(at)) : NOW + 5 * MIN };
    rows = [...rows.filter((r) => r.id !== row.id), row];
    return row;
  };
  return { ...m, api: { ...m.api, invoke: async (r: { action: string; input: Row }) => ({ status: "ok", invocation: "i", output: does(r.action, r.input) }) } };
});
const MIN = 60_000, NOW = new Date(2026, 11, 24, 11, 20).getTime(), WAS = new Date(2026, 11, 25, 9).getTime();
const mum = () => must(readReminders({ reminders: rows }).find((r) => r.id === "mum"));
const job = (verbs: { id: string; does: unknown }[], id: string) => must(verbs.find((v) => v.id === id)).does as ReminderJob;
const press = async (id: string) => runReminder(job(reminderVerbs(mum(), Date.now()), id));
const undo = async () => { must(toasts.value.at(-1)).onAction?.(); await new Promise((r) => setTimeout(r, 10)); };
const said = () => toasts.value.at(-1)?.text;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  toasts.value = []; wentOff.value = []; rows = [{ id: "mum", text: "Call mum", when: "Once", nextAt: WAS }];
});
afterEach(() => { vi.useRealTimers(); toasts.value = []; });

describe("Undo on a reminder", () => {
  it("puts it back while it is as the launcher left it", async () => {
    await press("in-60"); expect(mum().at).toBe(NOW + 60 * MIN);
    await undo(); expect(mum().at).toBe(WAS); expect(said()).toBe("The reminder is as it was.");
    await press("off"); await undo(); expect(mum().at).toBe(WAS);
  });
  it("leaves it alone when it was changed since, and says so", async () => {
    await press("in-60"); rows = [{ id: "mum", text: "Call mum and dad", when: "Once", nextAt: NOW + 60 * MIN }];
    await undo();
    expect(mum().text).toBe("Call mum and dad"); expect(said()).toBe("“Call mum and dad” was changed since, so it stays as it is.");
    toasts.value = []; await press("off"); rows = [{ id: "mum", text: "Call mum", when: "Once", nextAt: NOW + 5 * MIN }];
    await undo(); expect(mum().at).toBe(NOW + 5 * MIN);
  });
  it("does not bring back one that was taken off since, but does one that has only come", async () => {
    await press("in-60"); rows = [];
    await undo(); expect(rows).toEqual([]); expect(said()).toBe("It is no longer set.");
    toasts.value = []; rows = [{ id: "mum", text: "Call mum", when: "Once", nextAt: WAS }];
    await press("in-10"); rows = []; vi.setSystemTime(NOW + 11 * MIN);
    await undo(); expect(mum().at).toBe(WAS);
  });
  it("does not take a repeating one's next time for a change", async () => {
    const set = { id: "mum", text: "Call mum", daily: "09:30" };
    await runReminder({ do: "set", reminder: mum(), input: set });
    rows = [{ ...set, when: "Daily at 09:30", nextAt: NOW + 3000 * MIN }];
    await undo(); expect(mum()).toMatchObject({ repeat: null, at: WAS });
  });
  it("leaves one alone that was put off after it came and changed since", async () => {
    const went = { text: "Call mum", at: NOW - MIN }; waitsAgain(went);
    await runReminder(job(wentVerbs(went, NOW), "in-60"));
    rows = [{ ...must(rows.find((r) => r.id === "new")), nextAt: NOW + 90 * MIN }];
    await undo(); expect(rows).toHaveLength(1); expect(wentOff.value).toEqual([]);
  });
});
