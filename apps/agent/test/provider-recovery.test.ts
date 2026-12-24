import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { discardInterruptedRun, findInterruptedRuns, OWNER_TIMEOUT_MS, resumeRun } from "../src/core/resume";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { ModelChunk, Run } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const report: ModelChunk = { type: "agent_tool", id: "external", title: "Update file", kind: "edit", status: "completed" };

async function lostTurn(change: () => Promise<void>, beforeReport = false) {
  const p = new FakePlatform();
  const disk = new MemoryKv();
  let runId = "";
  let dispatched: Run | undefined;
  p.complete = async function* (req) {
    p.requests.push(req);
    dispatched = await new AgentStore(p.store).getRun(runId);
    await change();
    if (!beforeReport) yield report;
    // The provider has already acted. Simulate process death before Mini receives a complete reply.
    disk.data = structuredClone(p.store.data);
    throw new Error("Connection lost");
  };
  const failed = await runTurn(p, { text: "Update", options: opts(), onRun: run => { runId = run.id; } });
  expect(dispatched?.resume?.providerAttempt?.state).toBe("dispatched");
  expect(p.requests).toHaveLength(1);
  if (!beforeReport) expect(failed.run.reason).toBe("provider_outcome_unknown");
  p.store = disk;
  const store = new AgentStore(disk);
  const before = await store.getRun(runId);
  if (!before?.resume) throw new Error("Expected a persisted provider checkpoint");
  const [interrupted] = await findInterruptedRuns(store, before.resume.heartbeatAt + OWNER_TIMEOUT_MS + 1);
  expect(interrupted.id).toBe(runId);
  return { p, runId, store, interrupted };
}

it("never repeats a provider file change on restart, an unanswered question, or discard", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mini-provider-"));
  const file = join(dir, "change.txt");
  try {
    const { p, runId, store, interrupted } = await lostTurn(() => appendFile(file, "one change\n"));
    expect(interrupted.resume?.providerAttempt?.state).toBe("reported");
    expect(interrupted.steps.find(s => s.kind === "agent")?.providerAttemptId).toBe(interrupted.resume?.providerAttempt?.id);
    await expect(resumeRun(p, runId)).rejects.toThrow("unknown");
    p.answerWith(() => ({ status: "answered", choiceId: "hold" }));
    await expect(resumeRun(p, runId)).rejects.toThrow("unknown");
    expect(await store.getRun(runId)).toEqual(interrupted);
    expect(p.requests).toHaveLength(1);
    await discardInterruptedRun(store, runId);
    expect(await readFile(file, "utf8")).toBe("one change\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("asks even if the process died before the first provider report", async () => {
  const { p, runId } = await lostTurn(async () => {}, true);
  p.answerWith(() => ({ status: "cancelled" }));
  await expect(resumeRun(p, runId)).rejects.toThrow("unknown");
  expect(p.asked).toHaveLength(1);
  expect(p.requests).toHaveLength(1);
});

it("allows only one reviewed retry of the same interrupted attempt and gives it a new identity", async () => {
  const { p, runId, store, interrupted } = await lostTurn(async () => {});
  p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
  p.complete = FakePlatform.prototype.complete;
  p.requests = [];
  let retryId: string | undefined;
  p.script = [async () => {
    retryId = (await store.getRun(runId))?.resume?.providerAttempt?.id;
    return [text("Reviewed."), done()];
  }];
  const attempts = await Promise.allSettled([resumeRun(p, runId), resumeRun(p, runId)]);
  expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
  expect(retryId).toBeDefined();
  expect(retryId).not.toBe(interrupted.resume?.providerAttempt?.id);
  expect(p.requests).toHaveLength(1);
});

it("recognizes pre-upgrade external reports and retains them across an explicitly reviewed retry", async () => {
  const { p, runId, interrupted } = await lostTurn(async () => {});
  if (!interrupted.resume) throw new Error("Expected a checkpoint for the interrupted turn");
  delete interrupted.resume.providerAttempt;
  for (const step of interrupted.steps) delete step.providerAttemptId;
  await p.store.set(K.run(runId), interrupted);
  await expect(resumeRun(p, runId)).rejects.toThrow("unknown");
  p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
  p.complete = FakePlatform.prototype.complete;
  p.requests = [];
  p.script = [[text("Checked."), done()]];
  const result = await resumeRun(p, runId);
  expect(result.run.status).toBe("done");
  expect(result.run.steps.filter(s => s.kind === "agent").map(s => s.title)).toEqual(["Update file"]);
  expect(result.run.resume?.providerAttempt).toBeUndefined();
  expect(p.requests).toHaveLength(1);
});

it("holds a bot claim when a provider reports a change and closes without a final reply", async () => {
  const p = new FakePlatform({ script: [[report]] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, items: [], history: [] });
  const result = await runTurn(p, { text: "Work", conversationId: "bot", options: opts({ keepBotClaim: true, origin: "worker" }) });
  expect(result.run.reason).toBe("provider_outcome_unknown");
  expect(result.botOutcomeUnknown).toBe(true);
  expect(result.botAcknowledged).toBe(false);
  expect((await p.store.get<{ id: string }>(K.lock("bot")))?.id).toBe(result.run.id);
});

it("does not fall back after losing a local agent's buffered stream before any report arrives", async () => {
  const p = new FakePlatform({ script: [() => { throw new Error("Network timeout"); }, [text("Should not run"), done()]] });
  const { run } = await runTurn(p, { text: "Work", options: opts({ provider: "acp_fixture", fallbackModel: "other::fallback" }) });
  expect(run.reason).toBe("provider_outcome_unknown");
  expect(p.requests).toHaveLength(1);
});

it("never sends a provider request if its dispatch checkpoint failed", async () => {
  const p = new FakePlatform({ script: [[text("Should not run"), done()]] });
  const cas = p.store.compareExchange.bind(p.store);
  let failed = false;
  p.store.compareExchange = async (key, expected, value) => {
    if (!failed && key.startsWith("run:") && (value as Run | undefined)?.resume?.providerAttempt) {
      failed = true;
      throw new Error("Storage full");
    }
    return cas(key, expected, value);
  };
  const { run } = await runTurn(p, { text: "Run", options: opts() });
  expect(failed).toBe(true);
  expect(run.status).toBe("error");
  expect(p.requests).toHaveLength(0);
});

it.each(["delegate", "delegate_parallel"])("holds the parent bot and stops further requests when a %s child loses its provider reply", async (name) => {
  const child = { task: "Check the file", model: "acp_fixture::local" };
  const parallel = name === "delegate_parallel";
  const p = new FakePlatform({
    actions: [action("files.list.v1"), action("files.read.v1")],
    script: [
      [tool("d", name, parallel ? { tasks: [child, { task: "Check the folder" }] } : child), done("tool_use")],
      [report],
      [text("Finished."), done()],
      [text("Must not continue."), done()],
    ],
  });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, items: [], history: [] });
  const result = await runTurn(p, { text: "Check", conversationId: "bot", options: opts({ origin: "worker" }) });
  expect(result.run.steps.some(step => step.virtual === "delegate" || step.virtualKind === "fanout")).toBe(true);
  expect(result.run.reason).toBe("provider_outcome_unknown");
  expect(result.botOutcomeUnknown).toBe(true);
  expect(result.botAcknowledged).toBe(false);
  expect((await p.store.get<{ id: string }>(K.lock("bot")))?.id).toBe(result.run.id);
  expect(p.requests.length).toBeLessThanOrEqual(parallel ? 3 : 2);
});

it("allows a bot to use a child's completed provider reply and release its claim", async () => {
  const p = new FakePlatform({
    script: [
      [tool("d", "delegate", { task: "Check the file", model: "acp_fixture::local" }), done("tool_use")],
      [report, text("Checked."), done()],
      [text("Finished."), done()],
    ],
  });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, items: [], history: [] });
  const result = await runTurn(p, { text: "Check", conversationId: "bot", options: opts({ origin: "worker" }) });
  expect(p.requests[1].provider).toBe("acp_fixture");
  expect(result.run.status).toBe("done");
  expect(result.botAcknowledged).toBe(true);
  expect(await p.store.get(K.lock("bot"))).toBeUndefined();
});

it("asks again by itself for a reply an ordinary model lost, but not one of an outside agent", async () => {
  for (const [provider, asks] of [["anthropic", 0], ["acp_claude", 1]] as const) {
    const { p, runId, store } = await lostTurn(async () => {}, true);
    const run = await store.getRun(runId);
    if (!run?.resume?.providerAttempt) throw new Error("Expected a dispatched attempt");
    run.resume.providerAttempt.provider = provider;
    await p.store.set(K.run(runId), run);
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.complete = FakePlatform.prototype.complete;
    p.requests = [];
    p.script = [[text("Here it is."), done()]];
    const result = await resumeRun(p, runId);
    expect(result.text).toBe("Here it is.");
    expect(p.asked).toHaveLength(asks);
  }
});
