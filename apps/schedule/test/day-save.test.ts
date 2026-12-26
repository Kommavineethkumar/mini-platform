// Saving a day plan (daySave.ts): what it writes, and everything it refuses to touch.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindStarter, focusActionId, focusOfAction, startBlock, watchCardFocus } from "../src/focusCard";
import { bindSaver, runSave, saveDay, type SaveDeps } from "../src/daySave";
import { atMinute, dayFromKey, expandEvents, type ScheduleEvent, type Stored } from "../src/model";
import { planWayBack, putBackAsked, readBefore, type Before, type BeforeStore } from "../src/askedChange";
import { REMINDER_ACTIVITY_ID } from "../src/reminders";
import worker from "../src/worker";
import { FakeRoom } from "./labsHarness";

const DAY = "2024-02-05";
const at = (t: string, day = DAY) => atMinute(dayFromKey(day) ?? 0, Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const value = (from: string, to: string, o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Report", kind: "build", start: at(from), end: at(to), host: me, attendees: [], ...o });

function setup(own: Record<string, ScheduleEvent> = {}, shared: Record<string, ScheduleEvent> = {}, o: Partial<SaveDeps> = {}) {
  const room = new FakeRoom({ kind: "personal" });
  room.rows = Object.entries(own).map(([id, v], i) => ({ id, value: v, seq: i + 1 }));
  let made = 0;
  const events = (): Stored[] => [...room.rows.map((r) => ({ id: r.id, value: r.value as ScheduleEvent, private: true, readOnly: false })), ...Object.entries(shared).map(([id, v]) => ({ id, value: v, private: false, readOnly: false }))];
  const deps: SaveDeps = { me, now: at("08:00"), room: room as never, taking: (range) => expandEvents(events(), range), project: "", remindersOn: true, newId: () => `new${++made}`, ...o };
  return { room, save: (input: unknown) => saveDay(input, deps) };
}
const now = (room: FakeRoom) => room.rows.map((r) => { const v = r.value as ScheduleEvent, d = new Date(v.start); return `${r.id} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")} ${v.title}`; }).sort();

describe("saving a day plan", () => {
  it("adds, moves and takes off blocks as one change, each an Only me event for its task", async () => {
    const { room, save } = setup({ A: value("09:00", "10:00", { plan: at("09:00") }), B: value("11:00", "12:00", { title: "Old", plan: at("11:00") }) });
    const { answer, said, written } = await save({ date: DAY, remove: ["B"], blocks: [
      { id: "A", title: "Report", start: "14:00", minutes: 60, change: "move", was: "09:00", why: "…" }, { task: "board:t1", title: "Call the bank", start: "10:00", minutes: 30, end: "10:30", change: "new" },
      { task: "capital:b1", title: "Learn Rust", date: "2024-02-06", start: "08:00", minutes: 45 }, { title: "Water the plants", start: "16:00", minutes: 15 }] });
    expect(answer).toMatchObject({ saved: true, message: "3 blocks added, 1 moved, 1 taken off. Only the person sees these. Undo is in Schedule.", removed: 1 });
    expect(said).toBe("Day plan: 3 blocks added, 1 moved, 1 taken off");
    expect(written).toHaveLength(5);
    expect(room.batch).toHaveBeenCalledTimes(1);
    expect(now(room)).toEqual(["A 14:00 Report", "new1 10:00 Call the bank", "new2 8:00 Learn Rust", "new3 16:00 Water the plants"]);
    expect(room.get("new1")?.value).toEqual({ title: "Call the bank", kind: "build", start: at("10:00"), end: at("10:30"), host: me, attendees: [], plan: at("10:00"), about: { app: "dev.mini.teamboard", task: "t1", title: "Call the bank", project: "" } });
    expect(room.get("new2")?.value).toMatchObject({ start: at("08:00", "2024-02-06"), about: { app: "dev.mini.capital", task: "b1" } });
    expect(room.get("A")?.value).toMatchObject({ plan: at("14:00") });
    expect(answer.blocks?.map((b) => [b.date, b.start, b.task])).toEqual([[DAY, "10:00", "board:t1"], [DAY, "14:00", undefined], [DAY, "16:00", undefined], ["2024-02-06", "08:00", "capital:b1"]]);
  });

  it("goes back as one, but for a block that was changed since", async () => {
    const plan = { date: DAY, remove: ["B"], blocks: [{ id: "A", title: "Report", start: "14:00", minutes: 60 }, { title: "Call the bank", start: "10:00", minutes: 30 }] };
    const own = () => ({ A: value("09:00", "10:00", { plan: at("09:00") }), B: value("11:00", "12:00", { title: "Old", plan: at("11:00"), notes: "Bring the file" }) });
    const store = (): BeforeStore => { let all: Before[] = []; return { read: async () => readBefore(structuredClone(all)), write: async (x) => { all = x; } }; };
    const asRoom = (room: FakeRoom) => ({ entries: () => room.rows, update: (...a: Parameters<FakeRoom["update"]>) => room.update(...a), remove: (...a: Parameters<FakeRoom["remove"]>) => room.remove(...a) }) as never;
    for (const touched of [false, true]) {
      const { room, save } = setup(own()), kept = store(), { undo } = await planWayBack((await save(plan)).written, kept);
      expect(undo).toMatchObject({ action: "schedule.event.undo.v1", input: { also: [{}, {}] }, title: "Take the day plan back" });
      expect(JSON.stringify(undo)).not.toContain("Bring the file");
      if (touched) await room.update("new1", { ...(room.get("new1")?.value as ScheduleEvent), title: "Call the bank first" });
      const answer = await putBackAsked(undo?.input, null, asRoom(room), kept);
      expect(now(room)).toEqual(["A 9:00 Report", "B 11:00 Old", ...(touched ? ["new1 10:00 Call the bank first"] : [])]);
      expect(room.get("B")?.value).toEqual(own().B);
      expect(answer).toEqual(touched ? { removed: true, leftCount: 1, text: "1 block was changed since, so it was left as it is. The rest is as it was before the plan.", undo: expect.anything() } : { removed: true, undo: expect.anything() });
    }
  });

  it("never moves or removes an event, a meeting, or time the person set aside themselves", async () => {
    const own = {
      mine: value("09:00", "10:00"), meeting: value("10:00", "11:00", { plan: at("10:00"), attendees: [asha] }), series: value("11:00", "12:00", { plan: at("11:00"), repeat: "daily" }),
      aside: value("12:00", "13:00", { about: { app: "dev.mini.teamboard", task: "t1", title: "By hand" } }), block: value("15:00", "16:00", { plan: at("15:00") }),
    };
    for (const id of ["mine", "meeting", "series", "aside"]) for (const input of [{ remove: [id] }, { blocks: [{ id, title: "x", start: "17:00", minutes: 30 }] }, { remove: ["block", id] }]) {
      const { room, save } = setup(own), before = structuredClone(room.rows);
      const { answer } = await save({ date: DAY, ...input });
      expect(answer.saved, id).toBe(false);
      expect(answer.message).toMatch(/left alone/);
      expect(room.rows).toEqual(before);
      expect(room.batch).not.toHaveBeenCalled();
    }
  });

  it("saves nothing at all when something else is there by now, and does not say what", async () => {
    const { room, save } = setup({}, { m: value("10:00", "11:00", { title: "Secret review", attendees: [asha] }) });
    const { answer } = await save({ date: DAY, blocks: [{ title: "Fine", start: "08:30", minutes: 30 }, { title: "Clash", start: "10:30", minutes: 60 }] });
    expect(answer).toEqual({ saved: false, message: "Something else is at 10:30 now. Nothing was saved. Work out the plan again." });
    expect(room.batch).not.toHaveBeenCalled();
    expect((await save({ date: DAY, blocks: [{ title: "One", start: "08:30", minutes: 60 }, { title: "Two", start: "09:00", minutes: 30 }] })).answer.message).toMatch(/Two blocks are at 09:00/);
  });

  it("lets two blocks change places, and is not done twice by a second try", async () => {
    const { room, save } = setup({ A: value("09:00", "10:00", { plan: at("09:00") }), B: value("10:15", "11:15", { title: "Bank", plan: at("10:15") }) });
    const swap = { date: DAY, blocks: [{ id: "A", title: "Report", start: "10:15", minutes: 60 }, { id: "B", title: "Bank", start: "09:00", minutes: 60 }, { title: "New", start: "13:00", minutes: 30 }] };
    expect((await save(swap)).answer.saved).toBe(true);
    const after = now(room);
    expect(after).toEqual(["A 10:15 Report", "B 9:00 Bank", "new1 13:00 New"]);
    const again = await save(swap);
    expect(again.answer).toMatchObject({ saved: true, message: "That is already on the schedule. Only the person sees these. Undo is in Schedule." });
    expect(again.answer.blocks).toHaveLength(3);
    expect(now(room)).toEqual(after);
  });

  it("refuses what it cannot read, a time that has passed and a block that is gone, in a sentence", async () => {
    const { save } = setup({}, {}, { now: at("09:30") });
    for (const [input, words] of [
      [{}, /Give the blocks/], [{ blocks: [{ title: "x", start: "9am", minutes: 30 }] }, /HH:mm/], [{ blocks: [{ title: "x", start: "10:00", minutes: 2 }] }, /at least 5/],
      [{ date: DAY, blocks: [{ title: "x", start: "09:00", minutes: 30 }] }, /has passed/], [{ date: DAY, blocks: [{ id: "gone", title: "x", start: "10:00", minutes: 30 }] }, /no longer/],
      [{ date: DAY, blocks: [{ task: "mail:1", title: "x", start: "10:00", minutes: 30 }] }, /names no task/], [{ blocks: [{ title: "x", date: "soon", start: "10:00", minutes: 30 }] }, /YYYY/],
    ] as const) expect((await save(input)).answer, JSON.stringify(input)).toMatchObject({ saved: false, message: expect.stringMatching(words) });
    expect((await setup({}, {}, { room: null }).save({ remove: ["x"] })).answer.message).toMatch(/not available/);
  });

  it("says when no card will come before a block", async () => {
    expect((await setup({}, {}, { remindersOn: false }).save({ date: DAY, blocks: [{ title: "x", start: "10:00", minutes: 30 }] })).answer.reminders).toBe("off");
  });

  it("waits for the screen, and never throws", async () => {
    const input = { date: "2099-01-01", remove: ["a"] };
    expect(await runSave(input, 20, 5)).toEqual({ saved: false, message: "Schedule is still opening. Try again in a moment." });
    bindSaver(async () => { throw new Error("/secret/path"); });
    expect(await runSave(input, 20, 5)).toEqual({ saved: false, message: "Could not save the plan. Try again." });
    bindSaver(null);
  });
});

describe("Start focus on the reminder", () => {
  afterEach(() => { vi.restoreAllMocks(); bindStarter(null); });
  const occ = (v: ScheduleEvent, own = true) => expandEvents([{ id: "e-1", value: v, private: own, readOnly: false }], { start: at("00:00"), end: at("23:59") })[0];

  it("is only for a block of a plan", () => {
    expect(focusActionId(occ(value("09:00", "10:00", { plan: at("09:00") })), true)).toBe("focus.me.e-1.2024-02-05");
    expect(focusOfAction("focus.me.e-1.2024-02-05")).toEqual({ id: "e-1", onlyMe: true, day: DAY });
    expect(focusOfAction("notes.me.e-1.2024-02-05")).toBeNull();
    expect(focusActionId(occ(value("09:00", "10:00")), true)).toBeNull();
    expect(focusActionId(occ(value("09:00", "10:00", { plan: at("09:00"), attendees: [asha] })), true)).toBeNull();
  });

  it("starts a block for what is left of the time, linked to its task", async () => {
    const send = vi.fn(async () => ({ ok: true })), m = { intents: { send }, context: { workspace: "ws1" } } as never;
    const v = value("09:00", "10:00", { plan: at("09:00"), about: { app: "dev.mini.teamboard", task: "t1", title: "Report" } });
    expect(await startBlock(m, v, at("09:20"))).toEqual({ said: "Focus started." });
    expect(send).toHaveBeenCalledWith({ intent: "focus.start", data: { title: "Report", minutes: 40, linkedTaskId: "t1", expectedWorkspace: "ws1" } });
    expect(await startBlock(m, v, at("10:00"))).toMatchObject({ wrong: true });
    send.mockResolvedValueOnce({ ok: false, error: { code: "conflict" } } as never);
    expect((await startBlock(m, v, at("09:20"))).said).toMatch(/already running/);
  });

  it("answers a press once the schedule is open", async () => {
    let press: (o: { id: string; action: string }) => void = () => {};
    const say = vi.fn();
    watchCardFocus({ activities: { onAction: (fn: unknown) => { press = fn as typeof press; return () => {}; } } } as never, say, 200, 5);
    press({ id: REMINDER_ACTIVITY_ID, action: "focus.me.e-1.2024-02-05" });
    setTimeout(() => bindStarter(async (p) => ({ said: `Started ${p.id}` })), 15);
    await vi.waitFor(() => expect(say).toHaveBeenCalledWith("Started e-1", false));
    press({ id: "other", action: "focus.me.e-1.2024-02-05" });
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("is on the card before the block and while it is on, when Focus is here, and the card names nothing", async () => {
    const run = async (actions: string[]) => {
      const kv = new Map<string, unknown>([["collab/v1/p/schedule/e/e-1", { value: value("10:00", "11:00", { title: "Quit my job", plan: at("10:00") }), seq: 1 }]]), cards: { actions?: { label: string }[] | null }[] = [];
      const ctx = { context: { workspace: "local:home" }, settings: { meetingReminders: true }, log: () => {}, invoke: async () => ({}), cap: async (cap: string, op: string, a: Record<string, unknown>) => {
        if (cap === "actions.invoke") return { actions: actions.map((id) => ({ id })) };
        if (cap === "notify") { if (op === "activity") cards.push(a as never); return {}; }
        if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
        if (op === "set") { kv.set(String(a.key), structuredClone(a.value)); return {}; }
        return { value: structuredClone(kv.get(String(a.key))) };
      } } as never;
      for (const t of ["09:56", "10:00"]) { vi.spyOn(Date, "now").mockReturnValue(at(t)); await worker["schedule.reminder.tick.v1"](undefined, ctx); }
      expect(JSON.stringify(cards)).not.toContain("Quit");
      return cards.map((c) => c.actions?.map((a) => a.label) ?? []);
    };
    expect(await run(["focus.session.start.v1"])).toEqual([["Start focus"], ["Start focus"]]);
    expect(await run([])).toEqual([[], []]);
  });
});

describe("the plan as Schedule's worker answers it", () => {
  it("reads the Board and Capital itself, says when one did not answer, and keeps private titles to itself", async () => {
    const team = { account: "acc", org: "org", workspace: "ws1" }, asked: [string, unknown][] = [];
    const run = async (o: { fail?: string; context?: object; settings?: object; here?: string[] } = {}) => {
      const kv: Record<string, unknown> = { "collab/v1/p/schedule-private/e/t": { value: value("09:00", "10:00", { title: "Therapy" }), seq: 1 } };
      const ctx = {
        actor: { kind: "agent", agentId: "a" }, task: "run1", context: o.context ?? team, settings: o.settings ?? {}, log: () => {},
        cap: async (cap: string, op: string, a: { prefix?: string; key?: string }) => cap === "actions.invoke" ? { actions: (o.here ?? ["teamboard.tasks.list.v1", "capital.backlog.list.v1", "capital.hour.list.v1"]).map((id) => ({ id })) } : op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix ?? "")) } : { value: kv[a.key ?? ""] },
        invoke: async (action: string, input: unknown) => {
          asked.push([action, input]);
          if (action === o.fail) throw new Error("down");
          if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "a", title: "Report", columnId: "todo", column: "To do", assignee: "Rico", due: DAY }, { id: "bot", title: "Robot", columnId: "todo", assignee: "bot:x", due: DAY }] };
          return action === "capital.hour.list.v1" ? { hours: [{ id: "h", date: DAY, startTime: "10:00", intention: "Deep work", status: "planned" }] } : { backlog: [{ id: "b", title: "Learn", status: "open", minutes: 30 }] };
        },
      } as never;
      vi.spyOn(Date, "now").mockReturnValue(at("08:00"));
      try { return await worker["schedule.day.plan.v1"]({}, ctx); } finally { vi.restoreAllMocks(); }
    };
    const p = await run();
    expect(p.around).toEqual([{ title: "A private event", start: "09:00", end: "10:00" }, { title: "Deep work", start: "10:00", end: "11:00" }]);
    expect(p.blocks.map((b) => [b.title, b.start])).toEqual([["Report", "11:15"]]);
    expect(asked).toContainEqual(["teamboard.tasks.list.v1", { assignee: "me", limit: 500 }]);
    expect(JSON.stringify(p)).not.toMatch(/Therapy|Robot/);
    expect((await run({ settings: { chatReadsPrivate: true } })).around[0]?.title).toBe("Therapy");
    expect((await run({ fail: "teamboard.tasks.list.v1" })).notes).toContain("The Board did not answer, so its tasks are not in this plan.");
    expect((await run({ here: [] })).notes).toBeUndefined();
    asked.length = 0;
    await run({ context: { workspace: "local:home" } });
    expect(asked).toContainEqual(["teamboard.tasks.list.v1", { limit: 500 }]);
  });
});
