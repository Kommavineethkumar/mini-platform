import { expect, it, vi } from "vitest";
import type { ChatSchedule } from "../src/core/types";
import { startControllerScheduler } from "../src/ui/controllerSchedules";
import { FakePlatform, opts } from "./fake";

const fixture = vi.hoisted(() => ({ loadEngine: vi.fn(), runTurn: vi.fn(async () => {}) }));
vi.mock("../src/core/session", async importOriginal => ({
  ...await importOriginal<typeof import("../src/core/session")>(),
  loadEngine: fixture.loadEngine,
}));

it("does not launch a scheduled chat after its controller closes during engine loading", async () => {
  let disposed = false;
  let row: ChatSchedule = { id: "fixture", chatId: "chat", enabled: true, bot: false, expression: "every 1m", prompt: "Read the fixture.", nextRunAt: Date.now() - 10 };
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  fixture.loadEngine.mockImplementation(async () => { await waiting; return { runTurn: fixture.runTurn }; });
  const platform = new FakePlatform();
  const reload = vi.fn(async () => {});
  const host = {
    get disposed() { return disposed; },
    state: { convs: [], sessions: {}, mode: "read", conv: { id: "chat" } },
    store: { listSchedules: async () => [row], saveSchedule: async (value: ChatSchedule) => { row = value; return true; },
      getConversation: async () => ({ id: "chat", createdAt: 1 }) },
    mini: { context: {} }, platform, note: vi.fn(), reload,
    refreshSchedules: async () => {}, runOptions: () => opts({ mode: "read" }),
  } as unknown as Parameters<typeof startControllerScheduler>[0];
  const scheduler = await startControllerScheduler(host);
  if (!scheduler) throw new Error("Missing scheduler");
  try {
    await vi.waitFor(() => expect(fixture.loadEngine).toHaveBeenCalledTimes(1));
    expect(fixture.runTurn).not.toHaveBeenCalled();
    disposed = true;
    scheduler.stop();
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fixture.runTurn).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  } finally {
    release();
    scheduler.stop();
  }
});
