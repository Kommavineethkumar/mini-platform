// "Open 3 things" on the reminder card (readyCard.ts, readyPress.ts): the button, counting, and what a press does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { collabScopeKey, personalCollabScope } from "@mini/types";
import { notesOfAction } from "../src/aroundMeeting";
import { bringKey, bringTo } from "../src/bring";
import { expandEvents, type Occurrence, type ScheduleEvent } from "../src/model";
import { countReady, readyActionId, readyKey, readyLabel, readyOfAction, scheduleKey } from "../src/readyCard";
import { bindOpener, watchCardReady } from "../src/readyPress";
import { REMINDER_ACTIVITY_ID } from "../src/reminders";
import worker from "../src/worker";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const me = { id: "me-1", name: "Mia" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "meeting", start: on(5, 10), end: on(5, 11), host: me, attendees: [], ...o });
const occ = (o: Partial<ScheduleEvent> = {}, id = "e-1"): Occurrence => expandEvents([{ id, value: event(o), private: false, readOnly: false }], { start: on(5, 0), end: on(6, 0) })[0] as Occurrence;
const thing = (id: string, day?: string) => ({ id, title: id, what: { kind: "page", url: "https://a.example/" }, at: 1, ...(day ? { day } : {}) });

describe("the button", () => {
  it("names the event and its day, and is no Notes button", () => {
    expect(readyActionId(occ(), false)).toBe("ready.e-1.2024-02-05");
    expect(readyOfAction("ready.me.e-1.2024-02-05")).toEqual({ id: "e-1", onlyMe: true, day: "2024-02-05" });
    expect(notesOfAction("ready.e-1.2024-02-05")).toBeNull();
    for (const bad of ["notes.e-1.2024-02-05", "ready.", "ready.E!.2024-02-05", 7, `ready.${"x".repeat(80)}.2024-02-05`]) expect(readyOfAction(bad)).toBeNull();
    expect(readyActionId(occ({}, "x".repeat(60)), false)).toBeNull();
    expect([readyLabel(1), readyLabel(20)]).toEqual(["Open 1 thing", "Open 20 things"]);
    expect(readyLabel(20).length).toBeLessThanOrEqual(24);
  });
  it("counts what comes to that day", () => {
    const kept = { v: 1, items: [thing("a"), thing("b", "2024-02-05"), thing("c", "2024-02-06"), null, { id: "x" }, 4] };
    expect(countReady(kept, { repeating: true, day: "2024-02-05" })).toBe(2);
    expect(countReady(kept, { repeating: false, day: "2024-02-05" })).toBe(1);
    for (const none of [undefined, null, 3, {}, { items: "x" }]) expect(countReady(none, { repeating: false, day: "2024-02-05" })).toBe(0);
  });
  it("looks where the screen keeps the list", () => {
    expect(scheduleKey({ account: "a", org: "o", workspace: "w" })).toBe(collabScopeKey("workspace", { account: "a", orgId: "o", workspaceId: "w" }));
    expect(scheduleKey({ account: "a", org: "o", workspace: "w", project: "p" })).toBe(collabScopeKey("project", { account: "a", orgId: "o", workspaceId: "w", projectId: "p" }));
    expect(scheduleKey({ workspace: "local:home" })).toBe(personalCollabScope("local:home").key);
    expect(readyKey("k", { eventId: "e-1" }, true)).toBe(bringKey("k", bringTo("e-1", true, false, "").event));
  });
});

describe("the reminder", () => {
  const KEY = collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" });
  type Card = { op: string; title?: string; subtitle?: string; actions?: { id: string; label: string }[] | null };
  const run = async (settings: Record<string, unknown>, list: unknown, times: number[], fail = false) => {
    const kv = new Map<string, unknown>([["schedule.reminders.me.v1", [me.id]], [`collab/v1/t/${KEY}/schedule/e/e-1`, { value: event({ link: "https://meet.example/a" }), seq: 1 }], [bringKey(KEY, "e-1"), list]]);
    const cards: Card[] = [];
    const ctx = {
      context: { account: "acc", org: "org", workspace: "ws1" }, settings: { meetingReminders: true, ...settings }, log: vi.fn(), invoke: async () => ({}),
      cap: async (cap: string, op: string, a: Record<string, unknown>) => {
        if (cap === "actions.invoke") return { actions: [] };
        if (cap === "notify") { if (op === "activity") cards.push(a as unknown as Card); return {}; }
        if (cap !== "storage.kv") return {};
        if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
        if (op === "set") { kv.set(String(a.key), structuredClone(a.value)); return {}; }
        if (fail && String(a.key).startsWith("schedule.bring")) throw new Error("busy");
        return { value: structuredClone(kv.get(String(a.key))) };
      },
    } as never;
    for (const t of times) { vi.spyOn(Date, "now").mockReturnValue(t); await worker["schedule.reminder.tick.v1"](undefined, ctx); }
    return cards;
  };
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const READY = { id: "ready.e-1.2024-02-05", label: "Open 2 things" }, LIST = { v: 1, items: [thing("Secret plan"), thing("b")] };

  it("has the button before the event and while it is on, and never says what is on the list", async () => {
    // The host runs the worker where there is no `URL`.
    const cards = await run({ labsBring: true }, LIST, [on(5, 9, 56), on(5, 10)]);
    expect(cards.map((c) => c.actions?.map((a) => a.label))).toEqual([["Join", "Open 2 things"], ["Join", "Open 2 things"]]);
    expect(cards[0]?.actions).toContainEqual(READY);
    expect(JSON.stringify(cards)).not.toContain("Secret plan");
  });
  it("counts pages where the worker has no URL", async () => {
    vi.stubGlobal("URL", undefined);
    expect((await run({ labsBring: true }, LIST, [on(5, 9, 56)]))[0]?.actions).toContainEqual(READY);
  });
  it("has no button with the switch off, with nothing on the list, or when it cannot be read, and is shown all the same", async () => {
    for (const [s, list, fail] of [[{}, LIST, false], [{ labsBring: true }, { v: 1, items: [] }, false], [{ labsBring: true }, LIST, true]] as const) {
      const cards = await run(s, list, [on(5, 9, 56)], fail);
      expect(cards).toHaveLength(1);
      expect(cards[0]?.actions?.map((a) => a.label)).toEqual(["Join"]);
    }
  });
});

describe("a press", () => {
  let press: (o: { id: string; action: string }) => void = () => {};
  const m = { activities: { onAction: (fn: unknown) => { press = fn as typeof press; return () => {}; } } } as never;
  const wait = () => new Promise((r) => setTimeout(r, 30));
  afterEach(() => bindOpener(null));

  it("waits for the open schedule, opens once, and says what it is told", async () => {
    const say = vi.fn(), opener = vi.fn(async () => ({ said: "Mini shows 3 side by side." }));
    watchCardReady(m, say, 500, 5);
    press({ id: REMINDER_ACTIVITY_ID, action: "ready.e-1.2024-02-05" });
    press({ id: REMINDER_ACTIVITY_ID, action: "ready.e-1.2024-02-05" });
    await wait();
    expect(say).not.toHaveBeenCalled();
    bindOpener(opener);
    await wait();
    expect(opener).toHaveBeenCalledExactlyOnceWith({ id: "e-1", onlyMe: false, day: "2024-02-05" });
    expect(say).toHaveBeenCalledExactlyOnceWith("Mini shows 3 side by side.", false);
  });
  it("leaves other cards and buttons alone, and says so when it cannot", async () => {
    const say = vi.fn(), opener = vi.fn(async () => { throw new Error("no"); });
    bindOpener(opener);
    watchCardReady(m, say, 20, 5);
    press({ id: "other", action: "ready.e-1.2024-02-05" });
    press({ id: REMINDER_ACTIVITY_ID, action: "notes.e-1.2024-02-05" });
    await wait();
    expect(opener).not.toHaveBeenCalled();
    press({ id: REMINDER_ACTIVITY_ID, action: "ready.e-1.2024-02-05" });
    await wait();
    expect(say).toHaveBeenLastCalledWith("Could not open them. Open the event in Schedule instead.", true);
    bindOpener(null);
    press({ id: REMINDER_ACTIVITY_ID, action: "ready.e-1.2024-02-05" });
    await wait();
    expect(say).toHaveBeenLastCalledWith("Schedule is still opening. Try again in a moment.", true);
  });
});
