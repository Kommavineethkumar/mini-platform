import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { readStepOutput } from "../src/core/output-spill";
import { createGoal } from "../src/core/goal";
import { admitTriggerIdempotency, checkTriggerIdempotency, claimTriggerIdempotency } from "../src/core/bot-engine";
import { RunSlots } from "../src/core/control";
import { AgentSession, runTurn } from "../src/core/loop";
import { discardInterruptedRun, findInterruptedRuns, lastAlive, resumeRun } from "../src/core/resume";
import { AgentStore, K, MemoryKv, runSummary } from "../src/core/store";
import type { ContentBlock, Conversation, Run, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function cloneStore(store: MemoryKv): MemoryKv {
  const copy = new MemoryKv();
  copy.data = structuredClone(store.data);
  return copy;
}

/** The same storage as another process holds it: only the process a run is at work in knows that it is. */
const elsewhere = (store: MemoryKv) => new AgentStore(Object.create(store) as MemoryKv);

async function interrupted(phase: "intent" | "dispatched", sideEffect: "none" | "local" = "none", options: Partial<RunOptions> = {}, goal = false) {
  const started = deferred();
  const release = deferred();
  const p = new FakePlatform({
    actions: [action("files.change.v1", sideEffect)],
    script: [[tool("call-1", "files__change__v1", { text: "work" }), done("tool_use")], [text("Finished."), done()]],
    invoke: async () => {
      if (phase === "dispatched") { started.resolve(); await release.promise; }
      return { status: "ok", output: "tool output" };
    },
  });
  if (goal) {
    const made = createGoal({ objective: "Complete the work", limits: { maxContinuations: 0 }, now: 100, newId: () => "goal-1" });
    if ("error" in made) throw new Error(made.error);
    const conv: Conversation = { id: "goal-chat", title: "Goal", createdAt: 1, updatedAt: 1, items: [], history: [], goal: made.goal, goalRevision: "one" };
    await new AgentStore(p.store).saveConversation(conv);
  }
  let runId = "";
  const original = runTurn(p, {
    text: "Do the work", ...(goal ? { conversationId: "goal-chat" } : {}),
    options: opts({ ...options, hooks: phase === "intent" ? { beforeToolCall: async () => { started.resolve(); await release.promise; } } : undefined }),
    onRun: (run) => { runId = run.id; },
  });
  await started.promise;
  const disk = cloneStore(p.store);
  const before = await new AgentStore(disk).getRun(runId);
  if (!before?.resume) throw new Error("No saved execution checkpoint");
  release.resolve();
  await original;
  p.store = disk;
  p.requests = [];
  p.invocations = [];
  p.events = [];
  p.script = [[text("Finished after resume."), done()]];
  p.invokeImpl = () => ({ status: "ok", output: "resumed output" });
  const found = await findInterruptedRuns(new AgentStore(disk), before.resume.heartbeatAt + 30_001);
  expect(found.map((run) => run.id)).toEqual([runId]);
  return { p, runId, before, store: new AgentStore(disk) };
}

function results(content: string | ContentBlock[]): Extract<ContentBlock, { type: "tool_result" }>[] {
  return typeof content === "string" ? [] : content.filter((block): block is Extract<ContentBlock, { type: "tool_result" }> => block.type === "tool_result");
}

describe("resuming interrupted runs", () => {
  it("continues the recorded model turn and completes the same run", async () => {
    const { p, runId, before } = await interrupted("intent");
    const result = await resumeRun(p, runId);
    expect(result.run).toMatchObject({ id: runId, status: "done" });
    expect(result.conversation.items.filter((item) => item.kind === "user")).toHaveLength(1);
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0].messages.filter((message) => message.role === "assistant")).toHaveLength(1);
    expect(before.resume?.tokens).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(result.run.tokens).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  it("keeps follow-up messages queued behind a resumed run", async () => {
    const { p, runId, before } = await interrupted("intent");
    const entered = deferred();
    const release = deferred();
    p.script = [[text("Resumed."), done()], [text("Follow-up answered."), done()]];
    p.gate = async () => { if (p.requests.length === 1) { entered.resolve(); await release.promise; } };
    const session = new AgentSession(p, () => opts(), before.conversationId);
    const resuming = session.resumeInterrupted(runId);
    await entered.promise;
    session.send("Next question");
    expect(session.snapshot.queue.map((entry) => entry.text)).toEqual(["Next question"]);
    release.resolve();
    await resuming;
    expect(p.requests).toHaveLength(2);
    expect(JSON.stringify(p.requests[1].messages)).toContain("Next question");
    expect(session.snapshot.running).toBe(false);
  });

  it("leaves the interrupted run untouched when Stop wins before its granted slot is used", async () => {
    const { p, runId, before, store } = await interrupted("intent");
    const saved = await store.getRun(runId);
    const tools = vi.spyOn(p, "listTools");
    const slots = new RunSlots(() => 1);
    const session = new AgentSession(p, () => opts(), before.conversationId, undefined, slots);

    const resuming = session.resumeInterrupted(runId);
    session.stop();
    await resuming;
    expect(tools).not.toHaveBeenCalled();
    expect(p.invocations).toEqual([]);
    expect(await store.getRun(runId)).toEqual(saved);
    expect(session.snapshot.running).toBe(false);
    expect(slots.running).toBe(0);
  });

  it("keeps the interrupted checkpoint when Stop arrives during resume preparation", async () => {
    const { p, runId, before, store } = await interrupted("intent", "local");
    const saved = await store.getRun(runId);
    const originalChat = await store.getConversation(before.conversationId);
    const entered = deferred(), release = deferred();
    const readTools = p.listTools.bind(p);
    vi.spyOn(p, "listTools").mockImplementationOnce(async () => { entered.resolve(); await release.promise; return readTools(); });
    const claim = vi.spyOn(p.store, "compareExchange");
    const slots = new RunSlots(() => 1);
    const session = new AgentSession(p, () => opts(), before.conversationId, undefined, slots);

    const resuming = session.resumeInterrupted(runId);
    await entered.promise;
    expect(slots.running).toBe(1);
    session.stop();
    release.resolve();
    const completion = await Promise.allSettled([resuming]);
    expect(claim.mock.calls.filter(([key]) => key === K.run(runId))).toEqual([]);
    expect(await store.getRun(runId)).toEqual(saved);
    expect(await store.getConversation(before.conversationId)).toEqual(originalChat);
    expect(completion[0]?.status).toBe("fulfilled");
    expect(p.requests).toEqual([]);
    expect(p.invocations).toEqual([]);
    expect(session.snapshot.error).toBeUndefined();
    expect(session.snapshot.running).toBe(false);
    expect(slots.running).toBe(0);
  });

  it("runs an undispatched intent through the permission gate", async () => {
    const { p, runId, before } = await interrupted("intent", "local");
    expect(before.resume?.pendingTool?.state).toBe("intent");
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.invocations).toHaveLength(1);
    expect(p.invocations[0]).toMatchObject({ action: "files.change.v1", input: { text: "work" } });
  });

  it("does not bypass a permission rule when replaying an intent", async () => {
    const { p, runId } = await interrupted("intent", "local");
    const result = await resumeRun(p, runId, { options: { permissionRules: [{ id: "deny", actionPattern: "files.change.v1", decision: "deny", scope: "chat", createdAt: 1 }] } });
    expect(result.run.status).toBe("done");
    expect(p.invocations).toHaveLength(0);
    expect(results(p.requests[0].messages.at(-1)!.content)[0]).toMatchObject({ isError: true, content: expect.stringContaining("Denied") });
  });

  it("asks about a dispatched mutation and never replays it when skipped", async () => {
    const { p, runId, before } = await interrupted("dispatched", "local");
    expect(before.resume?.pendingTool?.state).toBe("dispatched");
    p.answerWith(() => ({ status: "answered", choiceId: "skip" }));
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0].q.choices?.map((choice) => choice.id)).toEqual(["retry", "done", "skip"]);
    expect(p.invocations).toHaveLength(0);
    expect(results(p.requests[0].messages.at(-1)!.content)[0]).toMatchObject({ toolUseId: "call-1", isError: true, content: expect.stringContaining("Outcome unknown") });
  });

  it.each([0, 500])("re-attaches the original approval after %i newer runs", async (newer) => {
    const waiting = deferred();
    const release = deferred();
    const p = new FakePlatform({
      actions: [action("files.change.v1", "local")],
      script: [[tool("call-1", "files__change__v1", { text: "work" }), done("tool_use")], [text("Finished."), done()]],
      invoke: () => ({ status: "pending", request: "req_original", expiresAt: Date.now() + 60_000, invocation: "" }),
    });
    p.waitImpl = async () => { waiting.resolve(); await release.promise; return { status: "denied" }; };
    let runId = "";
    const original = runTurn(p, { text: "Do the work", options: opts(), onRun: (run) => { runId = run.id; } });
    await waiting.promise;
    const disk = cloneStore(p.store);
    const before = await new AgentStore(disk).getRun(runId);
    expect(before?.status).toBe("waiting");
    if (!before?.resume) throw new Error("Expected the waiting run with its resume record");
    expect(before?.steps.find((step) => step.toolUseId === "call-1")).toMatchObject({ status: "waiting", request: "req_original" });
    release.resolve();
    await original;
    p.store = disk;
    p.requests = [];
    p.invocations = [];
    p.waits = [];
    p.script = [[text("Finished after resume."), done()]];
    const reopened = new AgentStore(disk);
    if (newer) {
      const bulk: Conversation = { id: "newer-runs", title: "Newer runs", createdAt: 1, updatedAt: 1, items: [], history: [] };
      await reopened.saveConversation(bulk);
      for (let i = 1; i <= newer; i++) {
        await reopened.saveRun({ ...before, id: `newer-${i}`, conversationId: bulk.id,
          startedAt: before.startedAt + i, status: "done", resume: undefined });
      }
      const recent = await reopened.listRuns();
      expect(recent).toHaveLength(newer);
      expect(recent.some(run => run.id === runId)).toBe(false);
    }
    const now = before.resume.heartbeatAt + 30_001;
    expect((await findInterruptedRuns(reopened, now)).map((run) => run.id)).toEqual([runId]);
    expect(await findInterruptedRuns(new AgentStore(disk), now)).toEqual([]);
    if (newer) expect(await reopened.listRuns()).toHaveLength(newer);
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.waitImpl = () => ({ status: "allowed", execution: "not_run" });
    p.invokeImpl = () => ({ status: "ok", output: "approved output" });
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    // The person decided on the original card; no second approval request was raised for the same call.
    expect(p.waits).toEqual(["req_original"]);
    expect(p.invocations).toHaveLength(1);
    expect(results(p.requests[0].messages.at(-1)!.content)[0]).toMatchObject({ toolUseId: "call-1", content: expect.stringContaining("approved output") });
  });

  it("invokes again, without re-using a request, when retrying a call that was past its approval", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.waits).toEqual([]);
    expect(p.invocations).toHaveLength(1);
  });

  it("automatically reruns a dispatched read", async () => {
    const { p, runId } = await interrupted("dispatched", "none");
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.invocations).toHaveLength(1);
    expect(p.asked).toHaveLength(0);
  });

  it("does not treat an old mutation as a read when the action catalog changes", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.actions = [action("files.change.v1", "none")];
    p.answerWith(() => ({ status: "answered", choiceId: "skip" }));
    await resumeRun(p, runId);
    expect(p.asked).toHaveLength(1);
    expect(p.invocations).toHaveLength(0);
  });

  it("retains the browser tab and cross-site approval context after a crash", async () => {
    const entered = deferred();
    const release = deferred();
    const nav = action("browser.navigate.v1", "local");
    nav.input = { type: "object", properties: { url: { type: "string" }, tabId: { type: "string" }, newTab: { type: "boolean" } } };
    const snapshot = action("browser.snapshot.v1");
    snapshot.input = { type: "object", properties: { tabId: { type: "string" } } };
    const click = action("browser.click.v1", "local");
    click.input = { type: "object", properties: { ref: { type: "string" }, tabId: { type: "string" } } };
    const p = new FakePlatform({ actions: [nav, snapshot, click], script: [
      [tool("nav1", "browser__navigate__v1", { url: "https://first.example" }), done("tool_use")],
      [tool("nav2", "browser__navigate__v1", { url: "https://second.example" }), done("tool_use")],
      [tool("snapshot", "browser__snapshot__v1", {}), done("tool_use")],
      [tool("click", "browser__click__v1", { ref: "e1" }), done("tool_use")],
      [text("Done."), done()],
    ], invoke: (name, input) => ({ status: "ok", output: name === "browser.navigate.v1" ? { url: (input as { url: string }).url, tabId: "tab-42" } : name === "browser.snapshot.v1" ? { url: "https://second.example", tabId: "tab-42", outline: '- button "Place order" [ref=e1]' } : { ok: true } }) });
    p.answerWith(() => ({ status: "answered", choiceId: "allow" }));
    let runId = "";
    const original = runTurn(p, { text: "Work in the browser", options: opts({ hooks: { beforeToolCall: async ({ action: id }) => { if (id === "browser.click.v1") { entered.resolve(); await release.promise; } } } }), onRun: (run) => { runId = run.id; } });
    await entered.promise;
    const disk = cloneStore(p.store);
    release.resolve();
    await original;
    p.store = disk;
    p.requests = [];
    p.invocations = [];
    p.asked = [];
    p.script = [[text("Done after recovery."), done()]];
    p.invokeImpl = () => ({ status: "ok", output: { ok: true } });
    const saved = await new AgentStore(disk).getRun(runId);
    await findInterruptedRuns(new AgentStore(disk), saved!.resume!.heartbeatAt + 30_001);
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.asked[0].q.prompt).toContain("second.example");
    expect(p.invocations[0]).toMatchObject({ action: "browser.click.v1", input: { ref: "e1", tabId: "tab-42" } });
  });

  it("retries an uncertain mutation only when the person chooses retry", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(results(p.requests[0].messages.at(-1)!.content)[0].content).toContain("previous dispatch had an unknown outcome");
  });

  it("stores each side-effecting call's retry key with its intent and sends it", async () => {
    const { p, runId, before } = await interrupted("dispatched", "local");
    const key = before.resume?.pendingTool?.idempotencyKey;
    expect(key).toMatch(new RegExp(`^${runId}:\\d+:call-1$`));
    expect(before.resume?.pendingTools?.map((tool) => tool.idempotencyKey)).toEqual([key]);
    // The call that was interrupted went out with that key.
    expect(p.extras).toEqual([{ idempotencyKey: key }]);
  });

  it("sends the stored key again when an interrupted call is retried", async () => {
    const { p, runId, before } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(p.extras.at(-1)).toEqual({ idempotencyKey: before.resume?.pendingTool?.idempotencyKey });
    expect(p.extras.at(-1)).toEqual(p.extras[0]);
  });

  it("sends the stored key when an undispatched intent runs after a restart", async () => {
    const { p, runId, before } = await interrupted("intent", "local");
    expect(before.resume?.pendingTool?.idempotencyKey).toBeTruthy();
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(p.extras.at(-1)).toEqual({ idempotencyKey: before.resume?.pendingTool?.idempotencyKey });
  });

  it("reports a retried call the host already ran instead of running it again", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.invokeImpl = () => ({ status: "denied", invocation: "inv_first", error: { code: "conflict", message: "This call already ran once and finished. It was not run again.", detail: { reason: "already_ran", outcome: "ok" } } });
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.invocations).toHaveLength(1);
    const block = results(p.requests[0].messages.at(-1)?.content ?? [])[0];
    expect(block.isError).toBeUndefined();
    expect(block.content).toContain("This action already ran once and finished. It was not run again; do not repeat it.");
    expect(result.run.steps.find((step) => step.toolUseId === "call-1" && step.status === "ok")).toMatchObject({ invocation: "inv_first", summary: "Already ran; not run again" });
  });

  it("reports a retried call that already ran and failed as an error", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.invokeImpl = () => ({ status: "denied", invocation: "inv_first", error: { code: "conflict", message: "This call already ran once and failed. It was not run again.", detail: { reason: "already_ran", outcome: "error", errorCode: "upstream_error" } } });
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(results(p.requests[0].messages.at(-1)?.content ?? [])[0]).toMatchObject({ isError: true, content: expect.stringContaining("already ran once and failed (upstream_error)") });
  });

  it("runs a retried call under a new key when the host cannot tell how the first attempt ended", async () => {
    const { p, runId, before, store } = await interrupted("dispatched", "local");
    const key = need(before.resume?.pendingTool?.idempotencyKey, "key");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    const stored: (string | undefined)[] = [];
    p.invokeImpl = async () => {
      // What a second interruption would find: the key this attempt went out with.
      stored.push((await store.getRun(runId))?.resume?.pendingTool?.idempotencyKey);
      return p.extras.at(-1)?.idempotencyKey === key
        ? { status: "denied", invocation: "inv_first", error: { code: "conflict", message: "This call was started and Mini cannot tell whether it finished. It was not run again.", detail: { reason: "outcome_unknown", startedAt: 5 } } }
        : { status: "ok", output: "ran on retry" };
    };
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    // The stored key first (a call that finished would have been reported, not repeated), then the person's retry.
    expect(p.extras.slice(-2)).toEqual([{ idempotencyKey: key }, { idempotencyKey: `${key}:retry1` }]);
    expect(stored).toEqual([key, `${key}:retry1`]);
    const block = results(p.requests[0].messages.at(-1)?.content ?? [])[0];
    expect(block.isError).toBeUndefined();
    expect(block.content).toContain("ran on retry");
    expect(block.content).not.toContain("Denied");
  });

  it("does not send a call again that the host says is still running", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.invokeImpl = () => ({ status: "denied", invocation: "inv_first", error: { code: "conflict", message: "This call is still running. It was not started again.", detail: { reason: "in_progress", startedAt: 5 } } });
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(results(p.requests[0].messages.at(-1)?.content ?? [])[0]).toMatchObject({ isError: true, content: expect.stringContaining("Denied (conflict)") });
  });

  it("does not take a new key for an unknown outcome the person was never asked about", async () => {
    const { p, runId } = await interrupted("intent", "local");
    p.invokeImpl = () => ({ status: "denied", invocation: "inv_first", error: { code: "conflict", message: "This call was started and Mini cannot tell whether it finished. It was not run again.", detail: { reason: "outcome_unknown", startedAt: 5 } } });
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(results(p.requests[0].messages.at(-1)?.content ?? [])[0]).toMatchObject({ isError: true, content: expect.stringContaining("Denied (conflict)") });
  });

  it("says a retried call first went out from another place instead of that nothing ran", async () => {
    const { p, runId } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    p.invokeImpl = () => ({ status: "denied", invocation: "inv_first", error: { code: "conflict", message: "That idempotency key was already used for a different call. Nothing was run.", detail: { reason: "idempotency_key_reused" } } });
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    const block = results(p.requests[0].messages.at(-1)?.content ?? [])[0];
    expect(block.isError).toBe(true);
    expect(block.content).toContain("first attempt may have run");
    expect(block.content).not.toContain("Nothing was run");
  });

  it("sends no key for a checkpoint written before calls had keys", async () => {
    const { p, runId, store } = await interrupted("dispatched", "local");
    const run = need(await store.getRun(runId), "run");
    for (const tool of run.resume?.pendingTools ?? []) delete tool.idempotencyKey;
    if (run.resume?.pendingTool) delete run.resume.pendingTool.idempotencyKey;
    await store.saveRun(run);
    p.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    await resumeRun(p, runId);
    expect(p.invocations).toHaveLength(1);
    expect(p.extras.at(-1)).toBeUndefined();
  });

  it("sends no key with a read", async () => {
    const { p, runId, before } = await interrupted("dispatched", "none");
    expect(before.resume?.pendingTool?.idempotencyKey).toBeUndefined();
    await resumeRun(p, runId);
    expect(p.extras.every((extra) => extra === undefined)).toBe(true);
  });

  it("keeps an unanswered uncertain action interrupted", async () => {
    const { p, runId, store } = await interrupted("dispatched", "local");
    p.answerWith(() => ({ status: "cancelled" }));
    await expect(resumeRun(p, runId)).rejects.toThrow("may already have happened");
    expect(p.invocations).toHaveLength(0);
    expect((await store.getRun(runId))?.status).toBe("interrupted");
  });

  it("preserves a completed parallel result and only repeats the unfinished read", async () => {
    const captured = deferred();
    const release = deferred();
    const p = new FakePlatform({
      actions: [action("files.first.v1"), action("files.second.v1")],
      script: [[tool("first", "files__first__v1", {}), tool("second", "files__second__v1", {}), done("tool_use")], [text("Finished."), done()]],
      invoke: async (name) => {
        if (name === "files.second.v1") await release.promise;
        return { status: "ok", output: name };
      },
    });
    let runId = "";
    const swap = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, replacement) => {
      const ok = await swap(key, expected, replacement);
      if (ok && key === K.run(runId)) {
        const saved = await new AgentStore(p.store).getRun(runId);
        if (saved?.resume?.pendingTools?.some((entry) => entry.toolUseId === "first" && entry.result)
          && saved.resume.pendingTools.some((entry) => entry.toolUseId === "second" && entry.state === "dispatched")) captured.resolve();
      }
      return ok;
    };
    const original = runTurn(p, { text: "Read both", options: opts(), onRun: (run) => { runId = run.id; } });
    await captured.promise;
    const disk = cloneStore(p.store);
    release.resolve();
    await original;
    p.store = disk;
    p.invocations = [];
    p.requests = [];
    p.script = [[text("Done after recovery."), done()]];
    p.invokeImpl = () => ({ status: "ok", output: "second after recovery" });
    const saved = await new AgentStore(disk).getRun(runId);
    await findInterruptedRuns(new AgentStore(disk), saved!.resume!.heartbeatAt + 30_001);
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(p.invocations.map((call) => call.action)).toEqual(["files.second.v1"]);
    expect(results(p.requests[0].messages.at(-1)!.content).map((entry) => entry.toolUseId)).toEqual(["first", "second"]);
  });

  it("finishes a saved final model turn without calling the model again", async () => {
    const captured = deferred();
    const release = deferred();
    const p = new FakePlatform({ script: [[text("Already answered."), done()]] });
    let runId = "";
    const swap = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, replacement) => {
      const ok = await swap(key, expected, replacement);
      const run = replacement && typeof replacement === "object" && "resume" in replacement ? replacement as Run : undefined;
      if (ok && key === K.run(runId) && run?.resume?.turn && !run.resume.pendingTools?.length) { captured.resolve(); await release.promise; }
      return ok;
    };
    const original = runTurn(p, { text: "Answer", options: opts(), onRun: (run) => { runId = run.id; } });
    await captured.promise;
    const disk = cloneStore(p.store);
    release.resolve();
    await original;
    p.store = disk;
    p.requests = [];
    p.script = [];
    const saved = await new AgentStore(disk).getRun(runId);
    await findInterruptedRuns(new AgentStore(disk), saved!.resume!.heartbeatAt + 30_001);
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(result.text).toBe("Already answered.");
    expect(p.requests).toHaveLength(0);
  });

  it("does not interrupt a different owner whose heartbeat is fresh", async () => {
    const { p, runId, before } = await interrupted("intent");
    const active: Run = { ...before, status: "running", resume: { ...before.resume!, ownerId: "another-live-process", heartbeatAt: Date.now() } };
    await p.store.set(K.run(runId), active);
    const store = new AgentStore(p.store);
    await store.saveRun(active);
    expect(await findInterruptedRuns(store)).toEqual([]);
    expect((await store.getRun(runId))?.status).toBe("running");
  });

  it("keeps heartbeating while a tool is running", async () => {
    vi.useFakeTimers();
    try {
      const entered = deferred();
      const release = deferred();
      const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("read", "files__read__v1", {}), done("tool_use")], [text("Done"), done()]], invoke: async () => { entered.resolve(); await release.promise; return { status: "ok", output: "read" }; } });
      let runId = "";
      const running = runTurn(p, { text: "Read", options: opts(), onRun: (run) => { runId = run.id; } });
      await entered.promise;
      const store = new AgentStore(p.store);
      const first = await store.getRun(runId);
      await vi.advanceTimersByTimeAsync(31_000);
      const latest = await store.getRun(runId);
      expect(latest!.resume!.heartbeatAt).toBeGreaterThan(first!.resume!.heartbeatAt);
      expect(await findInterruptedRuns(store)).toEqual([]);
      release.resolve();
      await running;
    } finally { vi.useRealTimers(); }
  });

  it("fences the old owner before it can save over a resumed conversation", async () => {
    const entered = deferred();
    const release = deferred();
    const old = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("read", "files__read__v1", {}), done("tool_use")], [text("Old answer"), done()]], invoke: async () => { entered.resolve(); await release.promise; return { status: "ok", output: "old" }; } });
    let runId = "";
    const oldResult = runTurn(old, { text: "Read", options: opts(), onRun: (run) => { runId = run.id; } }).catch((error: unknown) => error);
    await entered.promise;
    const store = new AgentStore(old.store);
    const before = await store.getRun(runId);
    await findInterruptedRuns(elsewhere(old.store), before!.resume!.heartbeatAt + 30_001);
    const next = new FakePlatform({ actions: old.actions, script: [[text("New answer"), done()]] });
    next.store = old.store;
    const resumed = await resumeRun(next, runId);
    release.resolve();
    expect(await oldResult).toBeInstanceOf(Error);
    expect((await store.getRun(runId))?.status).toBe("done");
    const saved = await store.getConversation(resumed.conversation.id);
    expect(JSON.stringify(saved?.history)).toContain("New answer");
    expect(JSON.stringify(saved?.history)).not.toContain("Old answer");
  });

  it("fences a conversation save already in flight when ownership changes", async () => {
    const entered = deferred();
    const releaseTool = deferred();
    const saveEntered = deferred();
    const releaseSave = deferred();
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("read", "files__read__v1", {}), done("tool_use")]], invoke: async () => { entered.resolve(); await releaseTool.promise; return { status: "ok", output: "old" }; } });
    let runId = "";
    const running = runTurn(p, { text: "Read", options: opts(), onRun: (run) => { runId = run.id; } }).catch((error: unknown) => error);
    await entered.promise;
    const store = new AgentStore(p.store);
    const oldRun = await store.getRun(runId);
    const oldChat = await store.getConversation(oldRun!.conversationId);
    oldChat!.history.push({ role: "assistant", content: "Stale write" });
    const swap = p.store.compareExchange.bind(p.store);
    let blocked = false;
    p.store.compareExchange = async (key, expected, replacement) => {
      if (!blocked && key === K.conv(oldChat!.id) && JSON.stringify(replacement).includes("Stale write")) {
        blocked = true;
        saveEntered.resolve();
        await releaseSave.promise;
      }
      return swap(key, expected, replacement);
    };
    const staleWrite = store.saveConversation(oldChat!, { expectedExecution: oldChat!.executionOwner }).catch((error: unknown) => error);
    await saveEntered.promise;
    await findInterruptedRuns(elsewhere(p.store), oldRun!.resume!.heartbeatAt + 30_001);
    releaseSave.resolve();
    expect(await staleWrite).toBeInstanceOf(Error);
    expect(JSON.stringify((await store.getConversation(oldChat!.id))?.history)).not.toContain("Stale write");
    releaseTool.resolve();
    expect(await running).toBeInstanceOf(Error);
  });

  it("lets only one process claim an interrupted run", async () => {
    const { p, runId } = await interrupted("intent");
    const attempts = await Promise.allSettled([resumeRun(p, runId), resumeRun(p, runId)]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === "rejected")).toHaveLength(1);
    expect(p.invocations).toHaveLength(1);
  });

  it("repairs an interruption that crashed before the chat status was updated", async () => {
    const { p, runId, store } = await interrupted("intent");
    const run = await store.getRun(runId);
    await store.modifyConversation(run!.conversationId, (conv) => { conv.lastStatus = "running"; });
    const summaries = await store.listRuns();
    await p.store.set(K.runIndex, summaries.map((summary) => summary.id === runId ? { ...summary, status: "running" } : summary));
    const found = await findInterruptedRuns(new AgentStore(p.store));
    expect(found.map((entry) => entry.id)).toEqual([runId]);
    expect((await store.getConversation(run!.conversationId))?.lastStatus).toBe("interrupted");
    expect((await store.listRuns()).find((summary) => summary.id === runId)?.status).toBe("interrupted");
  });

  it("still recovers a readable interrupted run when another candidate cannot be read", async () => {
    const { p, runId, before, store } = await interrupted("intent");
    const active: Run = { ...before, status: "running" };
    if (!active.resume) throw new Error("Missing fixture checkpoint");
    await p.store.set(K.run(runId), active);
    await p.store.set(K.runIndex, [{ ...runSummary(active), id: "unreadable" }, runSummary(active)]);
    const get = p.store.get.bind(p.store);
    vi.spyOn(p.store, "get").mockImplementation(async (key) => {
      if (key === K.run("unreadable")) throw new Error("This record is temporarily unreadable");
      return get(key);
    });
    const found = await findInterruptedRuns(store, active.resume.heartbeatAt + 30_001);
    expect(found.map((r) => r.id)).toEqual([runId]);
    expect((await store.getRun(runId))?.status).toBe("interrupted");
    expect(p.invocations).toEqual([]);
  });

  it("recovers a resume claim that crashed before its index was updated", async () => {
    const { p, runId, store } = await interrupted("intent");
    const run = await store.getRun(runId);
    const claimed: Run = { ...run!, status: "running", resume: { ...run!.resume!, generation: run!.resume!.generation + 1 } };
    await p.store.set(K.run(runId), claimed);
    expect((await store.listRuns()).find((summary) => summary.id === runId)?.status).toBe("interrupted");
    const found = await findInterruptedRuns(new AgentStore(p.store), claimed.resume!.heartbeatAt + 30_001);
    expect(found.map((entry) => entry.id)).toEqual([runId]);
    expect((await store.getRun(runId))?.status).toBe("interrupted");
  });

  it("keeps the existing bot claim until recovery and settles the resumed worker run", async () => {
    const entered = deferred();
    const release = deferred();
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("read", "files__read__v1", {}), done("tool_use")], [text("Done"), done()]], invoke: async () => { entered.resolve(); await release.promise; return { status: "ok", output: "read" }; } });
    const chat: Conversation = { id: "bot", title: "Bot", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] };
    await new AgentStore(p.store).saveConversation(chat);
    let runId = "";
    const original = runTurn(p, { text: "Read", conversationId: chat.id, options: opts({ origin: "worker", keepBotClaim: true }), onRun: (run) => { runId = run.id; } });
    await entered.promise;
    const disk = cloneStore(p.store);
    release.resolve();
    await original;
    p.store = disk;
    p.requests = [];
    p.invocations = [];
    p.script = [[text("Recovered."), done()]];
    p.invokeImpl = () => ({ status: "ok", output: "read again" });
    const store = new AgentStore(disk);
    const saved = await store.getRun(runId);
    await findInterruptedRuns(store, saved!.resume!.heartbeatAt + 30_001);
    await expect(resumeRun(p, runId)).rejects.toThrow("Recover the bot's existing claim");
    const claim = await disk.get(K.lock(chat.id));
    expect(await store.recoverBotLock(chat.id, claim, { holderStopped: true })).toBe(true);
    const result = await resumeRun(p, runId);
    expect(result.run.status).toBe("done");
    expect(await disk.get(K.lock(chat.id))).toBeUndefined();
    expect((await store.getConversation(chat.id))?.botHealth?.totalRuns).toBe(1);
  });

  it("settles a resumed trigger's idempotency key and automatic bot handoff", async () => {
    const entered = deferred();
    const release = deferred();
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("read", "files__read__v1", {}), done("tool_use")], [text("Done"), done()]], invoke: async () => { entered.resolve(); await release.promise; return { status: "ok", output: "read" }; } });
    const bot: Conversation = { id: "bot", title: "Source", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], botHandoffs: [{ id: "handoff", targetBotId: "target", on: "always", template: "Handle {{payload}}" }], botTriggers: [{ id: "trigger", kind: "event", label: "Event", enabled: true }] };
    const target: Conversation = { id: "target", title: "Target", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] };
    const store = new AgentStore(p.store);
    await store.saveConversation(bot);
    await store.saveConversation(target);
    await claimTriggerIdempotency(p.store, bot.id, "event-key", Date.now(), { fireId: "fire", triggerId: "trigger" });
    let runId = "";
    const original = runTurn(p, { text: "Read", conversationId: bot.id, options: opts({ origin: "worker", keepBotClaim: true, triggerSource: "event", triggerPayload: { ticket: "ABC-1" }, triggerFiring: { id: "trigger", fireId: "fire", firedAt: 123 }, admission: { record: { idempotency: { key: "event-key", fireId: "fire" } }, admit: (id) => admitTriggerIdempotency(p.store, bot.id, "event-key", "fire", id, Date.now()) } }), onRun: (run) => { runId = run.id; } });
    await entered.promise;
    const disk = cloneStore(p.store);
    release.resolve();
    await original;
    p.store = disk;
    p.requests = [];
    p.invocations = [];
    p.script = [[text("Recovered."), done()], [text("Handled."), done()]];
    p.invokeImpl = () => ({ status: "ok", output: "read again" });
    const handoffEntered = deferred();
    const finishHandoff = deferred();
    p.gate = async () => { if (p.requests.length === 2) { handoffEntered.resolve(); await finishHandoff.promise; } };
    const recoveredStore = new AgentStore(disk);
    const saved = await recoveredStore.getRun(runId);
    await findInterruptedRuns(recoveredStore, saved!.resume!.heartbeatAt + 30_001);
    await recoveredStore.recoverBotLock(bot.id, await disk.get(K.lock(bot.id)), { holderStopped: true });
    const resuming = resumeRun(p, runId);
    await handoffEntered.promise;
    const duringHandoff = cloneStore(disk);
    const claim = await duringHandoff.get(K.lock(bot.id));
    await expect(new AgentStore(duringHandoff).recoverBotLock(bot.id, claim, { holderStopped: true })).rejects.toMatchObject({ detail: { reason: "reconcile_unrepaired" } });
    finishHandoff.resolve();
    const result = await resuming;
    expect(result.run.status).toBe("done");
    expect(p.requests).toHaveLength(2);
    expect(JSON.stringify(p.requests[1].messages)).toContain("ABC-1");
    expect((await recoveredStore.getConversation("target"))?.botHealth?.totalRuns).toBe(1);
    expect(await disk.get(K.lock(bot.id))).toBeUndefined();
    expect(await disk.get(K.lock(target.id))).toBeUndefined();
    expect(await checkTriggerIdempotency(disk, bot.id, "event-key", Date.now())).toMatchObject({ duplicate: true, result: { runId, status: "done" } });
    expect((await recoveredStore.getConversation(bot.id))?.botTriggers?.[0].fireCount).toBe(1);
  });

  it("repairs a finished run whose final chat save was interrupted", async () => {
    const { p, runId, store } = await interrupted("intent");
    const run = await store.getRun(runId);
    const doneRun: Run = { ...run!, status: "done", reason: "end_turn", endedAt: Date.now() };
    await store.saveRun(doneRun);
    await store.modifyConversation(run!.conversationId, (conv) => { conv.lastStatus = "running"; });
    await findInterruptedRuns(new AgentStore(p.store));
    expect((await store.getConversation(run!.conversationId))?.lastStatus).toBe("done");
    expect((await store.listRuns()).find((summary) => summary.id === runId)?.status).toBe("done");
  });

  it("accounts goal usage and the token budget once across a restart", async () => {
    const { p, runId } = await interrupted("intent", "none", { tokenBudget: 100 }, true);
    const result = await resumeRun(p, runId);
    expect(result.run.tokens).toEqual({ inputTokens: 20, outputTokens: 10 });
    expect(result.conversation.goal?.usage.tokens).toBe(30);
    expect(result.run.budget).toBe(100);
  });

  it("retains a goal's previous final answer when the goal was already continuing", async () => {
    const entered = deferred();
    const release = deferred();
    const abort = new AbortController();
    const made = createGoal({ objective: "Keep working", now: 100, newId: () => "goal" });
    if ("error" in made) throw new Error(made.error);
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[text("Same answer"), done()], [tool("read", "files__read__v1", {}), done("tool_use")]] });
    const chat: Conversation = { id: "goal-chat", title: "Goal", createdAt: 1, updatedAt: 1, items: [], history: [], goal: made.goal, goalRevision: "one" };
    await new AgentStore(p.store).saveConversation(chat);
    let runId = "";
    const running = runTurn(p, { text: "Work", conversationId: chat.id, signal: abort.signal, options: opts({ hooks: { beforeToolCall: async () => { entered.resolve(); await release.promise; } } }), onRun: (run) => { runId = run.id; } });
    await entered.promise;
    const disk = cloneStore(p.store);
    abort.abort();
    release.resolve();
    await running;
    p.store = disk;
    p.requests = [];
    p.invocations = [];
    p.script = [[text("Same answer"), done()]];
    const saved = await new AgentStore(disk).getRun(runId);
    expect(saved?.resume?.goalState?.driven).toBe(true);
    await findInterruptedRuns(new AgentStore(disk), saved!.resume!.heartbeatAt + 30_001);
    const result = await resumeRun(p, runId);
    expect(result.run).toMatchObject({ status: "stopped", reason: "stalled" });
    expect(result.conversation.goal?.usage).toMatchObject({ tokens: 45, continuations: 1 });
  });

  it("honors a budget already reached before the interruption", async () => {
    const { p, runId } = await interrupted("intent", "none", { tokenBudget: 15 });
    const questions: number[] = [];
    p.budgetAnswer = async ({ used }) => { questions.push(used); return "stop"; };
    const result = await resumeRun(p, runId);
    expect(questions).toEqual([15]);
    expect(p.requests).toHaveLength(0);
    expect(result.run).toMatchObject({ status: "stopped", reason: "budget", tokens: { inputTokens: 10, outputTokens: 5 } });
  });

  it("stops discarded steps without inventing the outcome of a dispatched action", async () => {
    const { store, runId } = await interrupted("dispatched", "local");
    const discarded = await discardInterruptedRun(store, runId);
    expect(discarded.steps.find((step) => step.toolUseId === "call-1")).toMatchObject({
      status: "stopped", endedAt: discarded.endedAt, error: expect.stringContaining("outcome is unknown"),
    });
    expect(discarded.resume?.pendingTools).toMatchObject([{ toolUseId: "call-1", state: "dispatched" }]);
    expect(discarded.resume?.pendingTools?.[0].result).toBeUndefined();
  });

  it("discards an interrupted run as stopped", async () => {
    const { store, runId } = await interrupted("intent");
    await discardInterruptedRun(store, runId);
    expect(await store.getRun(runId)).toMatchObject({ status: "stopped", reason: "discarded" });
    const run = await store.getRun(runId);
    expect((await store.getConversation(run!.conversationId))?.lastStatus).toBe("stopped");
  });
});

describe("P18 team skills on explicit resume", () => {
  const scope = { workspace: "acct/ws", project: "project-a" };
  const skill = { id: "team:acme:project:project-a:triage", name: "triage", description: "Fixture guidance",
    source: "team:acme", version: 1, scope: "project" as const, scopeId: "project-a", body: "P18 fixture only" };
  const markSkill = async (uses: NonNullable<Run["skills"]>[number]["uses"]) => {
    const setup = await interrupted("intent", "none", { scope });
    const saved = need(await setup.store.getRun(setup.runId), "saved run");
    const { body: _, description: _summary, ...ref } = skill;
    const next = { ...saved, skills: [{ ...ref, uses }], skillsContext: scope };
    await setup.store.kv.set(K.run(setup.runId), next);
    return { ...setup, snapshot: next };
  };

  it.each(["retracted", "superseded", "inventory unavailable", "scope overridden"] as const)(
    "blocks resume before the claim when an applied skill is %s", async scenario => {
      const { p, runId, store, snapshot } = await markSkill(["listed", "read"]);
      const listed = scenario === "retracted" ? [] : [{ ...skill, version: scenario === "superseded" ? 2 : 1 }];
      p.listSkillsForResume = vi.fn(async () => {
        if (scenario === "inventory unavailable") throw new Error("Fixture inventory unreachable");
        return listed;
      });
      const options = scenario === "scope overridden" ? { scope: { ...scope, project: "project-b" } } : undefined;
      await expect(resumeRun(p, runId, { options })).rejects.toThrow(/Start a new run/);
      expect(await store.getRun(runId)).toEqual(snapshot);
      expect(p.requests).toEqual([]);
      expect(p.invocations).toEqual([]);
      if (scenario === "scope overridden") expect(p.listSkillsForResume).not.toHaveBeenCalled();
      else expect(p.listSkillsForResume).toHaveBeenCalledExactlyOnceWith(scope);
    },
  );

  it("does not treat a matching offline catalog as fresh authorization", async () => {
    const { p, runId, store, snapshot } = await markSkill(["read"]);
    p.listSkills = vi.fn(async () => [skill]);
    await expect(resumeRun(p, runId)).rejects.toThrow(/Start a new run/);
    expect(await store.getRun(runId)).toEqual(snapshot);
    expect(p.listSkills).not.toHaveBeenCalled();
    expect(p.requests).toEqual([]);
    expect(p.invocations).toEqual([]);
  });

  it("rechecks applied team skills before execution when the inventory changes after the claim", async () => {
    const { p, runId, store, snapshot } = await markSkill(["read"]);
    p.listSkillsForResume = vi.fn()
      .mockResolvedValueOnce([skill])
      .mockResolvedValueOnce([]);
    await expect(resumeRun(p, runId)).rejects.toThrow(/Start a new run/);
    expect(p.listSkillsForResume).toHaveBeenCalledTimes(2);
    expect(p.requests).toEqual([]);
    expect(p.invocations).toEqual([]);
    expect(await store.getRun(runId)).toMatchObject({ status: "interrupted", skills: snapshot.skills });
  });

  it("continues unchanged applied versions and does not require a merely listed skill", async () => {
    for (const uses of [["invoked"], ["listed"]] as const) {
      const { p, runId } = await markSkill([...uses]);
      const fresh = vi.fn(async () => [skill]);
      p.listSkillsForResume = fresh;
      const result = await resumeRun(p, runId);
      expect(result.run.status).toBe("done");
      expect(p.requests).toHaveLength(1);
      expect(fresh).toHaveBeenCalledTimes(uses[0] === "invoked" ? 2 : 0);
    }
  });
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it.skipIf(!process.env.MINI_P774_HOST)("reopens older Agent history and lets only one client resume the original approval after restart", async () => {
  const { MINI_P774_HOST: binary, MINI_P774_HOST_SHA256: hostHash, MINI_P774_APP_SHA256: appHash } = process.env;
  if (!binary || !/^[a-f0-9]{64}$/.test(appHash ?? "") ||
      createHash("sha256").update(await readFile(binary)).digest("hex") !== hostHash) {
    throw new Error("Expected a checksum-pinned disposable Host and Agent package.");
  }
  const app = "dev.mini.agent";
  const fixture = await guardedHostFixture(binary, app, (code, message, status) => Object.assign(new Error(message), { code, status }));
  type Host = Awaited<ReturnType<typeof fixture.open>>;
  const verify = async (host: Host) => {
    expect(await host.shell("GET", `/apps/${app}`)).toMatchObject({ id: app, sha256: appHash, firstParty: true, enabled: true });
    expect(await host.shell("GET", "/models/providers")).toEqual([]);
    const workspace = (await host.shell("GET", "/contexts")).active.workspace as string;
    expect(workspace.startsWith("local:")).toBe(true);
    return workspace;
  };
  const openStore = async (host: Host, workspace: string) => {
    const guarded = await host.appKv();
    return new AgentStore({
      get: (key) => guarded.get(key, workspace),
      compareExchange: (key, expected, replacement) => guarded.compareExchange(key, expected, replacement, workspace),
      set: async (key, value) => { await host.appRequest("POST", "/cap/storage.kv/setGuarded", { key, value, expectedWorkspace: workspace }); },
      delete: async (key) => { await host.appRequest("POST", "/cap/storage.kv/deleteGuarded", { key, expectedWorkspace: workspace }); },
    });
  };
  const finished: Run = { id: "old-answer", conversationId: "answer-chat", title: "Earlier answer", prompt: "Fixture question", status: "done",
    startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [{ id: "step", kind: "tool", title: "Read", status: "ok", startedAt: 1, outputRef: "out:old-answer:step" }],
    segments: [{ type: "text", text: "The original answer." }], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui" };
  try {
    const entered = deferred(), release = deferred();
    const platform = new FakePlatform({
      actions: [action("files.change.v1", "local")],
      script: [[tool("call-1", "files__change__v1", { text: "fixture work" }), done("tool_use")], [text("Finished."), done()]],
      invoke: () => ({ status: "pending", request: "fixture-original-approval", expiresAt: Date.now() + 60_000, invocation: "" }),
    });
    platform.waitImpl = async () => { entered.resolve(); await release.promise; return { status: "denied" }; };
    let waitingId = "";
    const original = runTurn(platform, { text: "Fixture approval", options: opts(), onRun: run => { waitingId = run.id; } });
    await entered.promise;
    const snapshot = new AgentStore(cloneStore(platform.store));
    release.resolve();
    await original;
    const waiting = await snapshot.getRun(waitingId);
    if (!waiting?.resume || waiting.status !== "waiting") throw new Error("Expected the original waiting checkpoint.");
    const waitingChat = await snapshot.getConversation(waiting.conversationId);
    if (!waitingChat) throw new Error("Expected the original waiting chat.");
    const fixtureRun = (i: number): Run => ({ ...finished, id: `newer-${i}`, conversationId: "recent-fixture",
      startedAt: waiting.startedAt + i, steps: [], segments: [] });
    const host = await fixture.open();
    const install = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
    if (install.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: ["storage.kv"] });
    const workspace = await verify(host);
    const first = await openStore(host, workspace);
    await first.saveConversation({ id: finished.conversationId, title: finished.title, createdAt: finished.startedAt, updatedAt: finished.startedAt,
      items: [{ kind: "run", id: "saved-message", runId: finished.id, at: finished.startedAt }], history: [], lastRunId: finished.id, lastStatus: "done" });
    await first.saveConversation(waitingChat, { raw: true });
    await first.saveRun(finished);
    await first.saveRun(waiting);
    await first.kv.set("out:old-answer:step", "The original full output.");
    await first.kv.set(K.runIndex, [...Array.from({ length: 498 }, (_, i) => runSummary(fixtureRun(i + 1))).reverse(), runSummary(waiting), runSummary(finished)]);
    await first.saveRun(fixtureRun(499));
    await first.saveRun(fixtureRun(500));
    expect((await first.listRuns()).map(r => r.id)).not.toContain(finished.id);

    const next = await fixture.restart();
    expect(next.pid).not.toBe(host.pid);
    expect(await verify(next)).toBe(workspace);
    const restored = await openStore(next, workspace);
    const recent = await restored.listRuns();
    expect(recent).toHaveLength(500);
    expect(recent.map(r => r.id)).not.toContain(waiting.id);
    expect((await restored.getConversation(finished.conversationId))?.items[0]).toMatchObject({ runId: finished.id });
    expect((await restored.getRun(finished.id))?.segments).toEqual(finished.segments);
    expect((await readStepOutput(restored.kv, "out:old-answer:step"))?.text).toBe("The original full output.");
    const expired = waiting.resume.heartbeatAt + 30_001;
    expect((await findInterruptedRuns(restored, expired)).map(r => r.id)).toEqual([waiting.id]);
    expect(await findInterruptedRuns(restored, expired)).toEqual([]);
    expect(await restored.getRun(waiting.id)).toMatchObject({ status: "interrupted", resume: { generation: waiting.resume.generation + 1 } });

    const ready = deferred();
    let contenders = 0;
    const scriptedClient = async () => {
      const adapter = (await openStore(next, workspace)).kv;
      if (!adapter.compareExchange) throw new Error("Expected a store with compare-and-swap");
      const cas = adapter.compareExchange.bind(adapter);
      const scripted = Object.assign(new FakePlatform({
        actions: [action("files.change.v1", "local")],
        script: [[text("Completed after restarting."), done()]],
        invoke: () => ({ status: "ok", output: "fixture approved output" }),
      }), { store: {
        ...adapter,
        async compareExchange(key: string, expected: unknown, replacement: unknown) {
          if (key === K.run(waiting.id) && (expected as Run | null)?.status === "interrupted") {
            if (++contenders === 2) ready.resolve();
            await ready.promise;
          }
          return cas(key, expected, replacement);
        },
      } });
      scripted.answerWith(() => ({ status: "answered", choiceId: "retry" }));
      scripted.waitImpl = () => ({ status: "allowed", execution: "not_run" });
      return scripted;
    };
    const clients = await Promise.all([scriptedClient(), scriptedClient()]);
    const results = await Promise.allSettled(clients.map(client => resumeRun(client, waiting.id)));
    const winner = results.findIndex(result => result.status === "fulfilled");
    expect(contenders).toBe(2);
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(results[winner]).toMatchObject({ status: "fulfilled", value: { run: { id: waiting.id, status: "done" } } });
    expect(results[1 - winner]).toMatchObject({ status: "rejected", reason: { message: "Another owner already took this run." } });
    expect(clients[winner].waits).toEqual(["fixture-original-approval"]);
    expect(clients[winner].invocations).toHaveLength(1);
    expect(clients[winner].requests).toHaveLength(1);
    expect(clients[1 - winner].waits).toEqual([]);
    expect(clients[1 - winner].invocations).toEqual([]);
    expect(clients[1 - winner].requests).toEqual([]);
    expect((await restored.getConversation(waiting.conversationId))?.lastStatus).toBe("done");
    await expect(resumeRun(clients[winner], waiting.id)).rejects.toThrow("This run is not available to resume.");
    expect(clients[winner].invocations).toHaveLength(1);
  } finally {
    await fixture.close();
  }
}, 30_000);

describe("the end an interrupted run records", () => {
  it("is the last moment the run was seen alive, not when the loss was noticed", async () => {
    const { runId, before, store } = await interrupted("intent");
    const run = await store.getRun(runId);
    if (!run?.endedAt || !before.resume) throw new Error("No end recorded");
    expect(run.status).toBe("interrupted");
    expect(run.endedAt).toBe(lastAlive(before));
    expect(run.endedAt).toBeGreaterThanOrEqual(before.resume.heartbeatAt);
    expect(run.endedAt).toBeLessThan(before.resume.heartbeatAt + 30_001);
    // Steps keep their state for resume and discard to read.
    expect(run.steps.map((step) => step.status)).toEqual(before.steps.map((step) => step.status));
  });

  it("is not the time of the sweep when the owner went quiet long ago", async () => {
    const { p, runId, before } = await interrupted("intent");
    const store = new AgentStore(p.store);
    const heartbeatAt = before.startedAt + 12_000;
    if (!before.resume) throw new Error("No resume recorded");
    const quiet: Run = { ...before, status: "running", endedAt: undefined, steps: before.steps.map((step) => ({ ...step, startedAt: before.startedAt + 1000, endedAt: before.startedAt + 2000 })), resume: { ...before.resume, heartbeatAt } };
    await p.store.set(K.run(runId), quiet);
    await store.saveRun(quiet);
    const sweep = heartbeatAt + 3_600_000;
    const found = await findInterruptedRuns(store, sweep);
    expect(found.map((run) => run.id)).toEqual([runId]);
    expect(found[0]?.endedAt).toBe(heartbeatAt);
    expect((await store.getRun(runId))?.endedAt).toBe(heartbeatAt);
  });

  it("takes the latest step, heartbeat or start, whichever is later", () => {
    const base = { startedAt: 1000, steps: [] as Run["steps"], resume: undefined };
    expect(lastAlive(base)).toBe(1000);
    const step = (startedAt: number, endedAt?: number): Run["steps"][number] => ({ id: `s${startedAt}`, kind: "tool", title: "Step", status: endedAt ? "ok" : "waiting", startedAt, ...(endedAt ? { endedAt } : {}) });
    expect(lastAlive({ ...base, steps: [step(2000, 3000), step(4000)] })).toBe(4000);
    const resume = { heartbeatAt: 9000 } as Run["resume"];
    expect(lastAlive({ ...base, steps: [step(2000, 3000)], resume })).toBe(9000);
  });

  it("is cleared when the run is resumed", async () => {
    const { p, runId } = await interrupted("intent");
    const seen: (number | undefined)[] = [];
    const result = await resumeRun(p, runId, { onRun: (run) => { seen.push(run.endedAt); } });
    expect(seen[0]).toBeUndefined();
    expect(result.run.status).toBe("done");
  });
});
