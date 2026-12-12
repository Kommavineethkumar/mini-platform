import { expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { resumeRun } from "../src/core/resume";
import { AgentStore, K } from "../src/core/store";
import type { Conversation, Run, WorkTrigger } from "../src/core/types";
import { workChat, type WorkTask } from "../src/core/work";
import { registerLease } from "../src/core/work-lease";
import { runTask, type WorkHost } from "../src/core/work-run";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

// Jump the wall clock without advancing timers, as when an approval resolves just after wake.
async function wakeDuring(phase: "provider" | "marker" | "approval") {
  let clock = 1;
  const sleep = () => { clock += 16 * 60_000; };
  const p = new FakePlatform({
    actions: [action("files.change.v1", "local")],
    script: [[tool("change", "files__change__v1", { text: "Work" }), done("tool_use")], [text("Done."), done()]],
    invoke: () => ({ status: "pending", request: "request", expiresAt: Date.now() + 60_000, invocation: "first" }),
  });
  p.waitImpl = () => {
    if (phase === "approval") sleep();
    return { status: "allowed", execution: "not_run" };
  };
  const task = {
    id: "task", title: "Update", notes: "", assignee: "bot:me/lead", assignedBy: "user:me", trust: "owner",
    workspaceId: "ws", projectId: null, column: "doing", depth: 0,
    work: { state: "claimed", host: "one", claimedAt: 1, wait: null, error: null },
    bot: { address: "bot:me/lead", name: "Lead", acceptsFrom: "owner", workspaceId: "ws" },
  } satisfies WorkTask;
  const bot: Conversation = { id: "lead", bot: true, title: "Lead", createdAt: 1, updatedAt: 1, items: [], history: [] };
  const chat = workChat(bot, task.id, clock);
  await new AgentStore(p.store).saveConversation(chat);
  const cas = p.store.compareExchange.bind(p.store);
  p.store.compareExchange = async (key, expected, value) => {
    const committed = await cas(key, expected, value);
    if (committed && clock === 1) {
      if (phase === "provider" && key.startsWith("run:") && (value as Run)?.resume?.providerAttempt) sleep();
      if (phase === "marker" && key === K.lock(chat.id) && JSON.stringify(value)?.includes("unnamed:")) sleep();
    }
    return committed;
  };
  const moves: string[] = [];
  const h: WorkHost = {
    owner: "me", kv: p.store, bot: async () => bot, now: () => clock,
    portal: {
      task: async () => task, queue: async () => [task], column: async () => {}, renew: async () => {},
      move: async (_, m) => { moves.push(m.to); return { ...task, work: { ...task.work, state: m.to } }; },
    },
    run: async (_, prompt, trigger, signal) => {
      const { run, text } = await runTurn(p, {
        conversationId: chat.id, text: prompt, signal, options: opts({ work: structuredClone(trigger) }),
      });
      return { runId: run.id, status: run.status, text };
    },
  };
  expect((await runTask(h, task.id, "one")).outcome).toBe("skipped");
  expect(moves).toEqual(["running"]);
  return p;
}

it("checks a task's lease after saving the provider dispatch checkpoint", async () => {
  const p = await wakeDuring("provider");
  expect(p.requests).toHaveLength(0);
});

it("checks again after writing a bot's pending request marker", async () => {
  const p = await wakeDuring("marker");
  expect(p.requests).toHaveLength(1);
  expect(p.invocations).toHaveLength(0);
});

it("does not execute an approved action after sleep when the lease expired before its timer fired", async () => {
  const p = await wakeDuring("approval");
  expect(p.waits).toEqual(["request"]);
  expect(p.invocations).toHaveLength(1);
});

it("cannot reuse an old trigger or resume a task checkpoint under a new claim for the same task", async () => {
  const task: WorkTrigger = { taskId: "task", bot: "bot:me/lead", botName: "Lead", depth: 0, own: true, workspaceId: "ws", projectId: null };
  const p = new FakePlatform({ script: [[text("Done"), done()]] });
  const release = registerLease(task, () => true);
  const first = structuredClone(task);
  release();
  const end = registerLease(task, () => true);
  try {
    await expect(runTurn(p, { text: "Old", options: opts({ work: first }) })).rejects.toThrow("claim expired");
    const { run } = await runTurn(p, { text: "Current", options: opts({ work: task }) });
    expect(run.status).toBe("done");
    // A pre-upgrade checkpoint lacks a lease ID and cannot rejoin the task's renewal loop.
    const work = run.resume?.options?.work;
    if (!work) throw new Error("Expected a work checkpoint before removing its lease ID");
    delete work.leaseId;
    await p.store.set(K.run(run.id), { ...run, status: "interrupted" });
    await expect(resumeRun(p, run.id)).rejects.toThrow("Return to the task");
    expect(p.requests).toHaveLength(1);
  } finally {
    end();
  }
});
