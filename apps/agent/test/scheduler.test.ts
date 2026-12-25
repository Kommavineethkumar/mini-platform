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
describe("schedule runner", () => {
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
