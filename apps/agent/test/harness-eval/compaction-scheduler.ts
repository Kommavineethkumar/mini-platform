import { expect, vi } from "vitest";
import { compactConversation } from "../../src/core/compact";
import { Scheduler } from "../../src/core/scheduler";
import type { ChatSchedule } from "../../src/core/types";
import { FakePlatform, done, text } from "../fake";
import { deferred, goal, plan, seed, type Scenario } from "./fixture";
export const scenarios: Scenario[] = [
  { name: "compaction / 25 todos 35 steps and goal survive omission", run: async e => {
    const p = new FakePlatform({ script: [[text("A vague summary omitting all task state"), done()], [text("Still working"), done()]] });
    e.watch(p);
    const chat = await seed(p, { goal: goal({ limits: { maxContinuations: 0 } }), activePlan: plan(35),
      todo: Array.from({ length: 25 }, (_, i) => ({ id: `todo-${i}`, text: `Check release item ${i}`, status: "pending" })),
      history: [{ role: "user", content: "Old task" }, { role: "assistant", content: "Old answer" }, { role: "user", content: "Recent task" }, { role: "assistant", content: "Recent answer" }],
    });
    await compactConversation(p, chat, { now: 100, newId: prefix => prefix });
    const serialized = JSON.stringify(chat.history);
    for (const t of chat.todo ?? []) expect(serialized).toContain(t.text);
    for (const s of chat.activePlan?.steps ?? []) expect(serialized).toContain(s.text);
    expect(serialized).toContain("Verify the release");
    const { AgentStore } = await import("../../src/core/store"); await new AgentStore(p.store).saveConversation(chat);
    const r = await e.run(p, { autoCompact: false }, chat.id);
    expect(r.conversation.todo).toHaveLength(25); expect(r.conversation.activePlan?.steps).toHaveLength(35);
    expect(p.requests[1].system).toContain("Verify the release");
  } },
  { name: "scheduler / one catch up and no overlapping runs", run: async e => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-17T00:00:00Z"));
    const release = deferred(); const entered = deferred();
    const p = new FakePlatform({ script: [async () => { entered.resolve(); await release.promise; return [text("Scheduled check done"), done()]; }, [text("Next check"), done()]] });
    let schedules: ChatSchedule[] = [{ id: "schedule", chatId: "eval", bot: false, enabled: true, expression: "every 1m", prompt: "Check release", nextRunAt: Date.now() - 86400000 }];
    const running: Promise<unknown>[] = [];
    const runner = new Scheduler({ list: async () => schedules, save: async s => { schedules = [s]; }, busy: () => false, recipesAvailable: async () => false,
      run: async () => { const promise = e.run(p); running.push(promise); await promise; }, error: error => { throw error; } });
    try {
      runner.start(); await vi.advanceTimersByTimeAsync(1); await entered.promise;
      expect(p.requests).toHaveLength(1); expect(schedules[0].nextRunAt).toBe(Date.now() - 1 + 60000);
      await vi.advanceTimersByTimeAsync(180000); expect(p.requests).toHaveLength(1); expect(schedules[0].lastStatus).toBe("skipped");
      release.resolve(); await Promise.all(running);
      await vi.advanceTimersByTimeAsync(60000); await Promise.all(running); expect(p.requests).toHaveLength(2);
    } finally { runner.stop(); release.resolve(); await Promise.all(running); vi.useRealTimers(); }
  } },
];
