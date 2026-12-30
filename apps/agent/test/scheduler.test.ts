import { afterEach, describe, expect, it, vi } from "vitest";
import { nextRun, parseScheduleCommand, Scheduler } from "../src/core/scheduler";
import type { ChatSchedule } from "../src/core/types";
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
afterEach(() => vi.useRealTimers());
describe("schedule expressions", () => {
  it("computes cron lists, ranges, steps and month boundaries", () => {
    expect(nextRun("*/15 8-10 * * *", local(2026, 1, 31, 10, 59))).toBe(local(2026, 2, 1, 8));
    expect(nextRun("0 9 1 2,3 *", local(2026, 2, 1, 9))).toBe(local(2026, 3, 1, 9));
    expect(nextRun("0 0 29 2 *", local(2026, 3, 1))).toBe(local(2028, 2, 29));
  });
  it("uses OR for restricted dom/dow and accepts Sunday 7", () => {
    expect(nextRun("0 0 15 * 1", local(2026, 11, 10))).toBe(local(2026, 11, 15));
    expect(nextRun("0 0 * * 7", local(2026, 11, 10))).toBe(local(2026, 11, 15));
  });
  it("computes intervals and rejects invalid fields", () => {
    expect(nextRun("every 30m", 123)).toBe(1800123);
    expect(nextRun("every 2h", 0)).toBe(7200000);
    expect(nextRun("every 1d", 0)).toBe(86400000);
    for (const value of ["every 0m", "60 * * * *", "*/0 * * * *", "5-1 * * * *"]) expect(() => nextRun(value, 0)).toThrow();
  });
  it("parses slash prompts without consuming the inner command", () => {
    expect(parseScheduleCommand("/schedule every 30m /goal check CI")).toEqual({ kind: "create", expression: "every 30m", prompt: "/goal check CI" });
    expect(parseScheduleCommand("/schedule 0 9 * * 1-5 review")).toEqual({ kind: "create", expression: "0 9 * * 1-5", prompt: "review" });
    expect(parseScheduleCommand("/schedule delete abc")).toEqual({ kind: "delete", id: "abc" });
    expect(parseScheduleCommand("/schedule list")).toEqual({ kind: "list" });
  });
});
describe("the days the clocks change", () => {
  const NY = "America/New_York";
  const runs = (expression: string, from: string, n: number, zone = NY) => {
    const out: string[] = [];
    for (let at = Date.parse(from); out.length < n;) { at = nextRun(expression, at, zone); out.push(new Date(at).toISOString().slice(0, 16)); }
    return out;
  };
  it("runs a daily time that comes twice once, the first time", () => {
    // New York goes back an hour on 1 November 2026 at 06:00 UTC: 01:30 is at 05:30 and again at 06:30
    expect(runs("30 1 * * *", "2026-10-31T12:00:00Z", 2)).toEqual(["2026-11-01T05:30", "2026-11-02T06:30"]);
    expect(runs("0,30 1 1 11 *", "2026-10-31T12:00:00Z", 2)).toEqual(["2026-11-01T05:00", "2026-11-01T05:30"]);
  });
  it("runs a daily time that is skipped when the clocks have gone ahead, not a day later", () => {
    // and ahead on 8 March 2026 at 07:00 UTC: there is no 02:30
    expect(runs("30 2 * * *", "2026-03-07T12:00:00Z", 2)).toEqual(["2026-03-08T07:00", "2026-03-09T06:30"]);
    expect(runs("30 2 * * 1-5", "2026-03-07T12:00:00Z", 1)).toEqual(["2026-03-09T06:30"]);
  });
  it("keeps one that runs every hour or few minutes going through both", () => {
    expect(runs("0 * * * *", "2026-11-01T04:30:00Z", 4)).toEqual(["2026-11-01T05:00", "2026-11-01T06:00", "2026-11-01T07:00", "2026-11-01T08:00"]);
    expect(runs("*/30 * * * *", "2026-03-08T06:20:00Z", 3)).toEqual(["2026-03-08T06:30", "2026-03-08T07:00", "2026-03-08T07:30"]);
  });
  it("does so in a zone that moves by half an hour, and leaves one that never moves alone", () => {
    // Lord Howe goes back 30 minutes on 5 April 2026 at 15:00 UTC the day before: 01:45 comes twice
    expect(runs("45 1 * * *", "2026-04-04T00:00:00Z", 2, "Australia/Lord_Howe")).toEqual(["2026-04-04T14:45", "2026-04-05T15:15"]);
    expect(runs("30 2 * * *", "2026-03-07T00:00:00Z", 2, "Asia/Kolkata")).toEqual(["2026-03-07T21:00", "2026-03-08T21:00"]);
  });
});
describe("schedule runner", () => {
  it("starts the others when one of them cannot be looked at or saved, and tries that one again", async () => {
    vi.useFakeTimers(); vi.setSystemTime(local(2026, 11, 17));
    const row = (id: string, expression = "every 1h"): ChatSchedule => ({ id, chatId: `chat_${id}`, bot: false, enabled: true, expression, prompt: id, nextRunAt: Date.now() });
    let schedules = [row("unread"), row("nonsense", "whenever"), row("unsaved"), row("fine")];
    let broken = true;
    const ran: string[] = [], errors: string[] = [];
    const runner = new Scheduler({
      list: async () => schedules,
      save: async (s) => { if (broken && s.id === "unsaved") throw new Error("not saved"); schedules = schedules.map((x) => (x.id === s.id ? s : x)); },
      busy: async (chat) => { if (broken && chat === "chat_unread") throw new Error("not read"); return false; },
      run: async (s) => void ran.push(s.id),
      error: (e) => void errors.push((e as Error).message),
    });
    runner.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(ran).toEqual(["fine"]);
    expect(errors).toHaveLength(3);
    broken = false;
    await vi.advanceTimersByTimeAsync(60_000);
    runner.stop();
    expect(ran).toEqual(["fine", "unread", "unsaved"]);
  });
  it("catches up once, skips overlapping runs and stops its timer", async () => {
    vi.useFakeTimers(); vi.setSystemTime(local(2026, 11, 17));
    let schedules: ChatSchedule[] = [{ id: "s", chatId: "c", bot: false, enabled: true, expression: "every 1m", prompt: "hello", nextRunAt: Date.now() - 86400000 }];
    let release: (() => void) | undefined;
    const run = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const runner = new Scheduler({ list: async () => schedules, save: async s => { schedules = [s]; }, busy: () => false, run, error: e => { throw e; } });
    runner.start(); await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(schedules[0].nextRunAt).toBe(local(2026, 11, 17, 0, 1));
    await vi.advanceTimersByTimeAsync(60000);
    expect(run).toHaveBeenCalledTimes(1); expect(schedules[0].lastStatus).toBe("skipped");
    release?.(); await vi.advanceTimersByTimeAsync(60000);
    expect(run).toHaveBeenCalledTimes(2);
    runner.stop(); release?.(); await vi.advanceTimersByTimeAsync(120000);
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("never fires a bot's schedule from the view (the host owns it) and still fires ordinary chats", async () => {
    vi.useFakeTimers(); vi.setSystemTime(local(2026, 11, 17));
    const base = { enabled: true, expression: "every 1m", prompt: "hello", nextRunAt: Date.now() };
    let schedules: ChatSchedule[] = [{ ...base, id: "bot", chatId: "b", bot: true }, { ...base, id: "chat", chatId: "c", bot: false }];
    const run = vi.fn(async (_schedule: ChatSchedule) => undefined);
    const runner = new Scheduler({ list: async () => schedules, save: async s => { schedules = schedules.map(p => p.id === s.id ? s : p); }, busy: () => false, run, error: e => { throw e; } });
    runner.start(); await vi.advanceTimersByTimeAsync(120_000); runner.stop();
    expect(run.mock.calls.map(([s]) => s.id)).toEqual(["chat", "chat", "chat"]);
    expect(schedules[0]).toMatchObject({ id: "bot", nextRunAt: base.nextRunAt });
    expect(schedules[0].lastStatus).toBeUndefined();
  });
});

it("claims each due firing once across two store users", async () => {
  const { AgentStore, MemoryKv } = await import("../src/core/store");
  const kv = new MemoryKv();
  const first = new AgentStore(kv), second = new AgentStore(kv);
  const s: ChatSchedule = { id: "same", chatId: "chat", bot: false, enabled: true, expression: "every 1m", prompt: "hi", nextRunAt: 1000 };
  await first.saveSchedule(s);
  const claims = await Promise.all([first.saveSchedule({ ...s, nextRunAt: 61000 }, 1000), second.saveSchedule({ ...s, nextRunAt: 61000 }, 1000)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await first.listSchedules()).toEqual([{ ...s, nextRunAt: 61000 }]);
});

describe("nextRun performance (integration review)", () => {
  it("finds a yearly occurrence and rejects an impossible date quickly", async () => {
    const { nextRun } = await import("../src/core/scheduler");
    const t0 = performance.now();
    const after = new Date(2026, 1, 2, 10, 0).getTime();
    const next = new Date(nextRun("30 9 1 1 *", after));
    expect([next.getFullYear(), next.getMonth(), next.getDate(), next.getHours(), next.getMinutes()]).toEqual([2027, 0, 1, 9, 30]);
    expect(() => nextRun("0 0 31 2 *", after)).toThrow(/no occurrence/);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe("controller scheduler lifecycle", () => {
  it("does not start when the controller is disposed while it loads", async () => {
    const { startControllerScheduler } = await import("../src/ui/controllerSchedules");
    let disposed = false;
    const host = {
      get disposed() { return disposed; },
      state: { convs: [], sessions: {} },
      store: { listSchedules: async () => [], saveSchedule: async () => true, getConversation: async () => undefined },
      mini: {}, platform: {}, note: () => {}, runOptions: () => ({}), reload: async () => {},
      refreshSchedules: async () => { disposed = true; },
    } as never;
    expect(await startControllerScheduler(host)).toBeUndefined();
  });

  it("makes a bot's /schedule rows from before its triggers, registers them with the host, and never fires them itself", async () => {
    vi.useRealTimers();
    const { startControllerScheduler } = await import("../src/ui/controllerSchedules");
    let bot: any = { id: "bot_1", title: "B", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] };
    const rows = [{ id: "schedule_x", chatId: "bot_1", bot: true, enabled: true, expression: "every 1m", prompt: "Look.", nextRunAt: Date.now() - 1000 }];
    const invoked: unknown[] = [];
    const run = vi.fn();
    const host = {
      disposed: false,
      state: { convs: [{ id: "bot_1", bot: true }], sessions: {} },
      store: {
        listSchedules: async () => rows, saveSchedule: async () => true, deleteSchedule: async () => {},
        getConversation: async () => bot,
        modifyConversation: async (_id: string, fn: (c: unknown) => void) => { const c = JSON.parse(JSON.stringify(bot)); fn(c); bot = c; return c; },
      },
      mini: { invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return { status: "ok", output: { schedules: [] } }; } },
      platform: {}, note: run, runOptions: () => ({}), reload: async () => {}, refreshSchedules: async () => {},
    } as never;
    const scheduler = await startControllerScheduler(host);
    await new Promise((r) => setTimeout(r, 20));
    scheduler?.stop();
    expect(bot.botTriggers).toEqual([expect.objectContaining({ id: "schedule_x", kind: "schedule", scheduleHint: "every 1 minute", prompt: "Look." })]);
    expect(invoked).toEqual([{ action: "agent.bot.work.v1", input: expect.objectContaining({ op: "schedules" }) }]);
    expect(run).not.toHaveBeenCalled();
  });
});

it("asks the host again for a wake-up a bot set, also when it has no schedule of its own", async () => {
  const { startControllerScheduler } = await import("../src/ui/controllerSchedules");
  const { botWakesKey, WAKE_PREFIX } = await import("../src/core/bot-wakes");
  const { MemoryKv } = await import("../src/core/store");
  const invoked = async (labsWakeLater: boolean) => {
    const kv = new MemoryKv(), calls: unknown[] = [];
    await kv.set(botWakesKey("bot_1"), [{ id: `${WAKE_PREFIX}a`, at: Date.now() - 30 * 3_600_000, note: "Look again", createdAt: 1 }]);
    const host = {
      disposed: false, state: { convs: [{ id: "bot_1", bot: true }], sessions: {} }, platform: { store: kv },
      store: { listSchedules: async () => [], getConversation: async () => ({ id: "bot_1", bot: true, title: "B", items: [], history: [] }) },
      mini: { settings: { labsWakeLater }, invoke: async (_a: string, input: unknown) => { calls.push(input); return { status: "ok", output: { schedules: [] } }; } },
      note: () => {}, runOptions: () => ({}), reload: async () => {}, refreshSchedules: async () => {},
    } as never;
    (await startControllerScheduler(host))?.stop();
    return calls;
  };
  expect(await invoked(true)).toEqual([expect.objectContaining({ op: "schedules" })]);
  expect(await invoked(false)).toEqual([]);
});

it("recovers the scheduled chat after a temporary list failure without duplicating or running after stop", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(local(2026, 11, 17));
  let row: ChatSchedule = { id: "fixture", chatId: "chat", bot: false, enabled: true, expression: "every 1m", prompt: "fixture only", nextRunAt: Date.now() };
  const failure = new Error("Temporary schedule list failure");
  const list = vi.fn(async () => [row]).mockRejectedValueOnce(failure);
  const save = vi.fn(async (next: ChatSchedule) => { row = next; });
  const run = vi.fn(async () => {});
  const error = vi.fn();
  const runner = new Scheduler({ list, save, run, error, busy: () => false });
  try {
    runner.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(error.mock.calls).toEqual([[failure]]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(row.nextRunAt).toBe(local(2026, 11, 17, 0, 2));
    runner.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(list).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledTimes(1);
  } finally { runner.stop(); }
});
