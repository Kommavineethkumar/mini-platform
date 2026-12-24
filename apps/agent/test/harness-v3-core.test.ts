// Harness v3 core: lossless checkpoints and conflict-checked restore, storage resilience and serialized run saves,
// sandbox (ephemeral) runs, parallel sub-agents with a shared budget, escalation, bot skills and structured output,
// todos v2, output spill, post-edit verification, project instructions and structured bot memory.
import { describe, expect, it } from "vitest";
import { checkpointRestorePlan } from "../src/core/branch";
import { preservationHint } from "../src/core/compact";
import { finalJsonBlock, runTurn } from "../src/core/loop";
import { readStepOutput, spillOutput } from "../src/core/output-spill";
import { isProjectInstructionPath } from "../src/core/project-context";
import { rewindFiles } from "../src/core/rewind-files";
import { contentHash, isUnsafeSnapshot, SnapshotRecorder } from "../src/core/snapshots";
import { AgentStore, MAX_COMPACT_STATE_BYTES, MemoryKv, convKeys, storableConversation } from "../src/core/store";
import { BudgetPool } from "../src/core/subagents";
import type { ContentBlock, Conversation, ModelMessage, Run, RunCheckpoint, RunSummary, Step } from "../src/core/types";
import { applyTodoOps, parseDelegateParallel, parseTodo, todoBlock } from "../src/core/virtual";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const results = (m: ModelMessage) => blocks(m).filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result");
const resultText = (b: Extract<ContentBlock, { type: "tool_result" }>) => (typeof b.content === "string" ? b.content : b.content.map((x) => (x.type === "text" ? x.text : "")).join(""));
const lastText = (m: ModelMessage) => blocks(m).map((b) => (b.type === "text" ? b.text : b.type === "tool_result" ? resultText(b) : "")).join("\n");
const toolNames = (p: FakePlatform, n = 0) => p.requests[n].tools?.map((t) => t.name) ?? [];
const chat = (id: string, extra: Partial<Conversation> = {}): Conversation => ({ id, title: "t", createdAt: 1, updatedAt: 1, items: [], history: [], ...extra });
const botConv = (id: string, extra: Partial<Conversation> = {}): Conversation => chat(id, { title: "Watcher", bot: true, botRole: "Watches", botInstructions: "Watch things.", ...extra });
const editor = () => [action("editor.read.v1", "none", "editor"), action("editor.write.v1", "local", "editor")];

// ---------------------------------------------------------------- lossless checkpoints

describe("lossless workspace checkpoints", () => {
  const big = `${"x".repeat(5_000)}\nend\n`;

  it("keeps a large file's full before/after text out of band with hashes, and no truncated inline copy", async () => {
    const p = new FakePlatform({
      actions: editor(),
      invoke: (a) => (a === "editor.read.v1" ? { status: "ok", output: { content: big } } : { status: "ok", output: { path: "/w/big.md" } }),
      script: [[tool("w", "editor__write__v1", { path: "/w/big.md", content: "short" }), done("tool_use")], [text("Edited."), done()]],
    });
    const r = await runTurn(p, { text: "shorten it", options: opts() });
    const ck = r.conversation.checkpoints!.find((c) => c.id === r.run.checkpointId)!;
    const f = ck.files[0];
    expect(f).toMatchObject({ action: "editor.write.v1", path: "/w/big.md", existed: true, size: big.length, afterContent: "short" });
    expect(f.beforeContent).toBeUndefined();
    expect(f.truncated).toBeUndefined();
    expect(f.contentRef).toMatch(/^snap:run_\d+:1:before$/);
    expect(f.afterRef).toMatch(/^snap:run_\d+:1:after$/);
    expect(f.sha256).toBe(await contentHash(big));
    expect(f.afterSha256).toBe(await contentHash("short"));
    expect(await p.store.get(f.contentRef!)).toBe(big);
    // The synchronous plan cannot load the out-of-band copy, so it never writes a partial file back.
    expect(checkpointRestorePlan(ck)).toEqual([]);
    expect(JSON.stringify(await p.store.get(`conv:${r.conversation.id}`))).not.toContain("x".repeat(4_100));
  });

  it("marks a text over 256 KB truncated, stores no copy, and never plans to restore it", async () => {
    const store = new MemoryKv();
    const rec = new SnapshotRecorder(store, "r1");
    const huge = "y".repeat(300 * 1024);
    const snap = await rec.record({ action: "editor.write.v1", app: "dev.mini.editor", path: "/h.md", existed: true, before: huge, after: "z", at: 1 });
    expect(snap).toMatchObject({ truncated: true, size: huge.length });
    expect(snap.contentRef).toBeUndefined();
    expect(isUnsafeSnapshot(snap)).toBe(true);
    expect(checkpointRestorePlan({ id: "c", runId: "r1", label: "l", itemCount: 0, historyLength: 0, createdAt: 1, files: [snap] })).toEqual([]);
  });

  it("skips legacy inline snapshots cut with the old suffix, and deletes created notes with their deleteAction", () => {
    const cp: RunCheckpoint = {
      id: "c", runId: "r", label: "l", itemCount: 0, historyLength: 0, createdAt: 1,
      files: [
        { action: "editor.write.v1", app: "dev.mini.editor", path: "/legacy.md", existed: true, beforeContent: "abc…[12,000 more characters]", at: 1 },
        { action: "editor.write.v1", app: "dev.mini.editor", path: "/marked.md", existed: true, beforeContent: "abc", truncated: true, at: 2 },
        { action: "notes.create.v1", app: "dev.mini.notes", id: "n_9", existed: false, deleteAction: "notes.remove.v1", at: 3 },
      ],
    };
    expect(checkpointRestorePlan(cp)).toEqual([{ action: "notes.remove.v1", input: { id: "n_9" }, description: "Delete n_9, which the run created" }]);
  });

  it("takes a checkpoint at the start of every turn that may change something, but not in a dry run", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()], [text("again"), done()]] });
    const r = await runTurn(p, { text: "hello", options: opts() });
    expect(r.conversation.checkpoints).toEqual([{ id: `ckpt_${r.run.id}`, runId: r.run.id, label: "Before “hello”", itemCount: 0, historyLength: 0, createdAt: r.run.startedAt, files: [] }]);
    expect(r.run.checkpointId).toBe(`ckpt_${r.run.id}`);
    const dry = await runTurn(p, { text: "dry", conversationId: r.conversation.id, options: opts({ dryRun: true }) });
    expect(dry.conversation.checkpoints).toHaveLength(1);
    expect(dry.run.checkpointId).toBeUndefined();
  });

  it("records a created note so the checkpoint can delete it", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("notes.get.v1", "none"), action("notes.delete.v1", "local")],
      invoke: (a) => (a === "notes.create.v1" ? { status: "ok", output: { id: "n_1" } } : a === "notes.get.v1" ? { status: "ok", output: { text: "buy milk" } } : { status: "ok", output: {} }),
      script: [[tool("c", "notes__create__v1", { text: "buy milk" }), done("tool_use")], [text("Saved."), done()]],
    });
    const r = await runTurn(p, { text: "note", options: opts() });
    const f = r.conversation.checkpoints![0].files[0];
    expect(f).toMatchObject({ action: "notes.create.v1", id: "n_1", existed: false, deleteAction: "notes.delete.v1", afterContent: "buy milk" });
    const out = await rewindFiles(p, r.conversation, r.run.checkpointId!);
    expect(out).toMatchObject({ deleted: 1, restored: 0, conflicts: [], errors: [] });
    expect(p.invocations.at(-1)).toMatchObject({ action: "notes.delete.v1", input: { id: "n_1" } });
  });
});

describe("rewindFiles: conflict-checked restore", () => {
  const big = `${"b".repeat(6_000)}\n`;
  async function editedChat() {
    let current = big;
    const p = new FakePlatform({
      actions: editor(),
      invoke: (a, input) => {
        if (a === "editor.read.v1") return { status: "ok", output: { content: current } };
        current = (input as { content: string }).content;
        return { status: "ok", output: { path: "/w/a.md" } };
      },
      script: [[tool("w", "editor__write__v1", { path: "/w/a.md", content: "after" }), done("tool_use")], [text("Done."), done()]],
    });
    const r = await runTurn(p, { text: "edit", options: opts() });
    return { p, r, setCurrent: (t: string) => (current = t), getCurrent: () => current };
  }

  it("plans the exact restore in a dry run without writing, then restores the full text", async () => {
    const { p, r, getCurrent } = await editedChat();
    const writes = () => p.invocations.filter((i) => i.action === "editor.write.v1").length;
    const before = writes();
    const dry = await rewindFiles(p, r.conversation, r.run.checkpointId!, { dryRun: true });
    expect(dry.plan).toEqual([{ path: "/w/a.md", action: "editor.write.v1", op: "restore", input: { path: "/w/a.md", content: big } }]);
    expect(dry.conflicts).toEqual([]);
    expect(writes()).toBe(before);
    const real = await rewindFiles(p, r.conversation, r.run.checkpointId!);
    expect(real).toMatchObject({ restored: 1, conflicts: [], errors: [] });
    expect(getCurrent()).toBe(big);
  });

  it("reports a file changed since the run as a conflict and leaves it without a matching review", async () => {
    const { p, r, setCurrent, getCurrent } = await editedChat();
    setCurrent("the person edited this");
    const out = await rewindFiles(p, r.conversation, r.run.checkpointId!);
    expect(out.conflicts).toEqual([{ path: "/w/a.md", action: "editor.write.v1", reason: "modified_since_run" }]);
    expect(out).toMatchObject({ restored: 0, skipped: 1 });
    expect(getCurrent()).toBe("the person edited this");
    const forced = await rewindFiles(p, r.conversation, r.run.checkpointId as string, { reviewed: out.reviewedFiles });
    expect(forced.restored).toBe(1);
    expect(getCurrent()).toBe(big);
  });

  it("does not restore when the current contents or expected contents cannot be verified", async () => {
    const conv = chat("c", { checkpoints: [{ id: "k", runId: "r", label: "l", itemCount: 0, historyLength: 0, createdAt: 1, files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "/x.md", existed: true, beforeContent: "before", at: 1 }] }] });
    const unreadable = new FakePlatform({ actions: [action("editor.write.v1", "local")] });
    const a = await rewindFiles(unreadable, conv, "k");
    expect(a).toMatchObject({ restored: 0, skipped: 1 });
    expect(unreadable.invocations.some((i) => i.action === "editor.write.v1")).toBe(false);
    const readable = new FakePlatform({ actions: editor(), invoke: () => ({ status: "ok", output: { content: "current" } }) });
    const b = await rewindFiles(readable, conv, "k");
    expect(b).toMatchObject({ restored: 0, skipped: 1 });
    expect(readable.invocations.some((i) => i.action === "editor.write.v1")).toBe(false);
  });

  it("does not grant an overwrite from a legacy force flag with no reviewed file", async () => {
    const { p, r, setCurrent, getCurrent } = await editedChat();
    setCurrent("Keep this edit without a matching review");
    const legacy = { paths: ["/w/a.md"], force: true };
    const result = await rewindFiles(p, r.conversation, r.run.checkpointId as string, legacy);
    expect(result).toMatchObject({ restored: 0, skipped: 1 });
    expect(getCurrent()).toBe("Keep this edit without a matching review");
  });

  it("only overwrites the exact reviewed version of a modified file", async () => {
    const { p, r, setCurrent, getCurrent } = await editedChat();
    const id = r.run.checkpointId as string;
    setCurrent("First reviewed edit");
    const draft = await rewindFiles(p, r.conversation, id, { dryRun: true });
    expect(draft.reviewedFiles).toHaveLength(1);
    setCurrent("Newer edit");
    const stale = await rewindFiles(p, r.conversation, id, { reviewed: draft.reviewedFiles });
    expect(stale).toMatchObject({ restored: 0, errors: [expect.stringContaining("changed again since you looked")] });
    expect(getCurrent()).toBe("Newer edit");
    const current = await rewindFiles(p, r.conversation, id, { dryRun: true });
    const restored = await rewindFiles(p, r.conversation, id, { reviewed: current.reviewedFiles });
    expect(restored.restored).toBe(1);
    expect(getCurrent()).toBe(big);
  });

  it("does not overwrite an unreadable file even after an explicit force choice", async () => {
    const conv = chat("c", { checkpoints: [{ id: "k", runId: "r", label: "l", itemCount: 0, historyLength: 0, createdAt: 1,
      files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "/x.md", existed: true, beforeContent: "before", afterContent: "after", at: 1 }] }] });
    const p = new FakePlatform({ actions: editor(), invoke: (id) => {
      if (id === "editor.read.v1") throw new Error("Fixture read failed");
      return { status: "ok", output: {} };
    } });
    expect(await rewindFiles(p, conv, "k", { reviewed: [{ path: "/x.md", action: "editor.write.v1", sha256: "fixture-read-before-failing" }] })).toMatchObject({
      restored: 0, skipped: 1, errors: [expect.stringContaining("could not check whether it was changed")],
    });
    expect(p.invocations.some(i => i.action === "editor.write.v1")).toBe(false);
  });

  it("reports legacy truncated copies and unknown checkpoints", async () => {
    const p = new FakePlatform({ actions: editor() });
    const conv = chat("c", { checkpoints: [{ id: "k", runId: "r", label: "l", itemCount: 0, historyLength: 0, createdAt: 1, files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "/x.md", existed: true, beforeContent: "abc…[99 more characters]", at: 1 }] }] });
    expect((await rewindFiles(p, conv, "k")).conflicts).toEqual([{ path: "/x.md", action: "editor.write.v1", reason: "truncated_legacy" }]);
    expect((await rewindFiles(p, conv, "nope")).errors).toEqual(["That checkpoint is no longer kept."]);
  });
});

// ---------------------------------------------------------------- storage resilience

describe("storage resilience", () => {
  it("strips inline checkpoint previews, then trims old branch history, to stay under the conversation limit", () => {
    const files = Array.from({ length: 12 }, (_, i) => ({ action: "editor.write.v1", app: "dev.mini.editor", path: `/f${i}.md`, existed: true, beforeContent: "q".repeat(15_000), contentRef: `snap:r:${i}:before`, at: i }));
    const c = chat("c", { history: [{ role: "user", content: "h".repeat(700_000) }], checkpoints: [{ id: "k", runId: "r", label: "l", itemCount: 0, historyLength: 0, createdAt: 1, files }] });
    const stored = storableConversation(c);
    expect(JSON.stringify(stored).length).toBeLessThanOrEqual(MAX_COMPACT_STATE_BYTES);
    expect(stored.checkpoints![0].files.every((f) => f.beforeContent === undefined && f.contentRef)).toBe(true);
    expect(c.checkpoints![0].files[0].beforeContent).toHaveLength(15_000); // the original is never changed

    const branched = chat("b", {
      history: [{ role: "user", content: "h".repeat(760_000) }],
      activeBranchId: "main",
      branches: [
        { id: "main", label: "Main", createdAt: 1, updatedAt: 5, items: [], history: [] },
        { id: "old", label: "Old", createdAt: 1, updatedAt: 2, items: [{ kind: "user", id: "u", text: "w".repeat(1_000), at: 1 }], history: [{ role: "user", content: "o".repeat(100_000) }] },
      ],
    });
    const trimmed = storableConversation(branched);
    const old = trimmed.branches!.find((b) => b.id === "old")!;
    expect(old.history).toEqual([]);
    expect(old.summary).toMatch(/trimmed/);
    expect((old.items[0] as { text: string }).text.length).toBeLessThanOrEqual(200);
  });

  it("deletes a chat's bot memory, run ledger, spilled outputs and snapshot copies", async () => {
    expect(convKeys("c1")).toEqual(expect.arrayContaining(["bot-mem:c1", "bot-runs:c1"]));
    const kv = new MemoryKv();
    const store = new AgentStore(kv);
    const step: Step = { id: "s1", kind: "tool", title: "Read", status: "ok", startedAt: 1, outputRef: "out:r1:s1" };
    const run = { id: "r1", conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: 1, mode: "full", research: false, maxSteps: 5, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui" } as Run;
    await store.saveRun(run);
    await store.saveConversation(chat("c1", { items: [{ kind: "run", id: "i", runId: "r1", at: 1 }], checkpoints: [{ id: "k", runId: "r1", label: "l", itemCount: 0, historyLength: 0, createdAt: 1, files: [{ action: "editor.write.v1", app: "a", path: "/a", existed: true, contentRef: "snap:r1:1:before", afterRef: "snap:r1:1:after", at: 1 }] }] }));
    for (const k of ["out:r1:s1", "snap:r1:1:before", "snap:r1:1:after", "bot-mem:c1", "bot-runs:c1"]) await kv.set(k, "x");
    await store.deleteConversation("c1");
    for (const k of ["out:r1:s1", "snap:r1:1:before", "snap:r1:1:after", "bot-mem:c1", "bot-runs:c1", "conv:c1"]) expect(kv.data.has(k)).toBe(false);
    // The run's record is replaced by the permanent, content-free tombstone that fences any late save of it (DC3).
    expect(kv.data.get("run:r1")).toEqual({ deletedRun: true });
  });

  it("serializes run saves and rewrites the run index only when its summary fields change", async () => {
    const kv = new MemoryKv();
    let indexWrites = 0;
    const cas = kv.compareExchange.bind(kv);
    kv.compareExchange = async (key, expected, replacement) => {
      if (key === "runs") indexWrites++;
      return cas(key, expected, replacement);
    };
    const store = new AgentStore(kv);
    const run = { id: "r1", conversationId: "c", title: "t", prompt: "p", status: "running", startedAt: 1, mode: "full", research: false, maxSteps: 5, steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui" } as Run;
    await Promise.all([store.saveRun(run), store.saveRun(run), store.saveRun(run)]);
    expect(indexWrites).toBe(1);
    run.tokens = { inputTokens: 500, outputTokens: 20 };
    await store.saveRun(run);
    expect(indexWrites).toBe(1);
    run.status = "done";
    run.endedAt = 9;
    await store.saveRun(run);
    expect(indexWrites).toBe(2);
    expect((await store.listRuns())[0]).toMatchObject({ status: "done", tokens: { inputTokens: 500 } });
    expect(await kv.get<Run>("run:r1")).toMatchObject({ status: "done" });
  });
});

// ---------------------------------------------------------------- sandbox (ephemeral) runs

describe("ephemeral sandbox runs", () => {
  it("takes no bot claim, never writes the chat or the run index, marks simulated steps and writes bot memory into the overlay", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local")],
      script: [[tool("s", "bot_state_set", { key: "cursor", value: 2 }), tool("w", "notes__create__v1", { text: "x" }), done("tool_use")], [text("Would create a note."), done()]],
    });
    await new AgentStore(p.store).saveConversation(botConv("bot1", { botMode: "full" }));
    const cas = p.store.compareExchange.bind(p.store);
    const casKeys: string[] = [];
    p.store.compareExchange = async (key, expected, replacement) => {
      casKeys.push(key);
      return cas(key, expected, replacement);
    };
    const overlay: Record<string, unknown> = { cursor: 1, label: "test" };
    const r = await runTurn(p, { conversationId: "bot1", text: "test prompt", options: opts({ ephemeral: true, dryRun: true, botStateOverlay: overlay }) });
    expect(r.run).toMatchObject({ status: "done", ephemeral: true, dryRun: true });
    expect(casKeys.filter((k) => k.startsWith("conv-lock:"))).toEqual([]);
    expect((await p.store.get<Conversation>("conv:bot1"))!.items).toEqual([]);
    expect(((await p.store.get<RunSummary[]>("runs")) ?? []).some((x) => x.id === r.run.id)).toBe(false);
    expect(await p.store.get<Run>(`run:${r.run.id}`)).toMatchObject({ ephemeral: true });
    expect(r.run.steps.find((s) => s.action === "notes.create.v1")).toMatchObject({ simulated: true, status: "ok" });
    expect(overlay).toEqual({ cursor: 2, label: "test" });
    expect(await p.store.get("bot-mem:bot1")).toBeUndefined();
    expect(p.events.some((e) => e.type === "conversation")).toBe(false);
    expect(p.invocations).toEqual([]);
  });
});

// ---------------------------------------------------------------- sub-agents

describe("parallel sub-agents and the shared budget", () => {
  const reads = () => [action("notes.list.v1"), action("files.list.v1")];
  const taskOf = (req: { messages: ModelMessage[] }) => lastText(req.messages[0]);

  it("runs read-only children at once under one fan-out step and returns every report", async () => {
    let arrived = 0;
    let release!: () => void;
    const both = new Promise<void>((r) => (release = r));
    const child = async (req: { messages: ModelMessage[] }) => {
      if (++arrived === 2) release();
      const together = await Promise.race([both.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 2_000))]);
      return [text(`${together ? "concurrent" : "serial"} report for ${taskOf(req)}`), done()];
    };
    const p = new FakePlatform({
      actions: reads(),
      script: [
        [tool("f", "delegate_parallel", { tasks: [{ id: "notes", task: "Count the notes", mode: "read" }, { id: "files", task: "Count the files", role: "explore" }] }), done("tool_use")],
        child,
        child,
        [text("Both counted."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Count both", options: opts({ tokenBudget: 1_000 }) });
    expect(toolNames(p)).toContain("delegate_parallel");
    const step = r.run.steps.find((s) => s.virtualKind === "fanout")!;
    expect(step).toMatchObject({ kind: "tool", action: "delegate_parallel", virtual: "delegate", status: "ok" });
    expect(step.children!.map((c) => [c.id, c.status, c.mode])).toEqual([["notes", "done", "read"], ["files", "done", "read"]]);
    expect(step.children!.every((c) => c.subRunId && c.summary?.startsWith("concurrent"))).toBe(true);
    const content = resultText(results(p.requests[3].messages.at(-1)!)[0]);
    expect(content).toContain("<fanout_report>");
    expect(content).toContain("concurrent report for Count the notes");
    expect(content).toContain("concurrent report for Count the files");
    // Each child got its share of what was left, not the whole remaining budget.
    const store = new AgentStore(p.store);
    const budgets = await Promise.all(step.children!.map(async (c) => (await store.getRun(c.subRunId))!.budget!));
    expect(budgets.every((b) => b > 0 && b <= 493)).toBe(true);
    expect(budgets[0] + budgets[1]).toBeLessThanOrEqual(1_000 - 15);
  });

  it("splits the budget between delegate calls running in the same wave", async () => {
    const p = new FakePlatform({
      actions: reads(),
      script: [
        [tool("a", "delegate", { task: "Task A", mode: "read" }), tool("b", "delegate", { task: "Task B", mode: "read" }), done("tool_use")],
        [text("A done"), done()],
        [text("B done"), done()],
        [text("All done."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Two things", options: opts({ tokenBudget: 1_000 }) });
    const store = new AgentStore(p.store);
    const budgets = await Promise.all(r.run.steps.filter((s) => s.virtual === "delegate").map(async (s) => (await store.getRun(s.subRunId!))!.budget!));
    expect(budgets).toHaveLength(2);
    expect(budgets[0] + budgets[1]).toBeLessThanOrEqual(985);
  });

  it("BudgetPool reserves fair shares and refunds them", () => {
    let used = 0;
    const pool = new BudgetPool(() => 1_000, () => used);
    pool.expect(4);
    const grants = [pool.reserve(), pool.reserve(), pool.reserve(), pool.reserve()];
    expect(grants).toEqual([250, 250, 250, 250]);
    used = 100;
    pool.release(250);
    expect(pool.available()).toBe(150);
    expect(new BudgetPool(() => 0, () => 0).reserve(40)).toBe(40);
  });

  it("validates delegate_parallel input", () => {
    expect(parseDelegateParallel({ tasks: [{ task: "one" }] })).toMatchObject({ error: expect.stringContaining("2 to 4") });
    expect(parseDelegateParallel({ tasks: [{ task: "a", id: "x" }, { task: "b", id: "x" }] })).toMatchObject({ tasks: [{ id: "x" }, { id: "x_2" }] });
  });
});

// ---------------------------------------------------------------- escalation, skills, structured output

describe("bots: escalation, skills and structured output", () => {
  it("records an escalation step and when and why the run escalated", async () => {
    const p = new FakePlatform({ script: [[tool("e", "escalate_model", { reason: "Needs deeper reasoning." }), done("tool_use")], [text("Done."), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot", { botModel: "primary-model", botTriageModel: "triage-model" }));
    const r = await runTurn(p, { conversationId: "bot", text: "Hard one", options: opts({ model: "triage-model" }) });
    expect(r.run.escalatedAt).toBeGreaterThan(0);
    expect(r.run.escalationReason).toBe("Needs deeper reasoning.");
    expect(r.run.steps.find((s) => s.virtualKind === "escalate")).toMatchObject({ kind: "tool", action: "escalate_model", title: "Escalated to primary model", status: "ok" });
    expect(p.requests[1].model).toBe("primary-model");
  });

  it("loads the bot's skills into its system prompt and reports them as active", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    p.skills = [{ id: "profile:triage", name: "triage", description: "Triage", source: "profile", body: "Always sort by urgency first." }];
    await new AgentStore(p.store).saveConversation(botConv("bot", { botSkills: ["triage", "missing"] }));
    const r = await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
    expect(p.requests[0].system).toContain("<bot_skills>");
    expect(p.requests[0].system).toContain("Always sort by urgency first.");
    expect(r.conversation.context?.activeSkills).toEqual(["triage"]);
  });

  it("parses the final fenced JSON block into run.result when the bot has an output schema", async () => {
    const p = new FakePlatform({ script: [[text('Draft:\n```json\n{"ok":false}\n```\nFinal:\n```json\n{"ok":true,"n":2}\n```'), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot", { botOutputSchema: { type: "object" } }));
    const r = await runTurn(p, { conversationId: "bot", text: "Report", options: opts() });
    expect(r.run.result).toEqual({ ok: true, n: 2 });
    expect(finalJsonBlock("```json\nnot json\n```")).toBeUndefined();
  });
});

// ---------------------------------------------------------------- todos v2

describe("todos v2", () => {
  it("keeps blocked items and reasons, and updates the list with todo_update deltas", async () => {
    const p = new FakePlatform({
      script: [
        [tool("t", "todo", { items: [{ id: "a", text: "Fetch data", status: "in_progress" }, { id: "b", text: "Deploy", status: "blocked", blockedReason: "waiting on API key" }] }), done("tool_use")],
        [tool("u", "todo_update", { ops: [{ op: "set", id: "a", status: "done", note: "200 rows" }, { op: "add", text: "Write report" }] }), done("tool_use")],
        [text("Working."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Do it", options: opts() });
    // Offered from the first step: a tool that joins later changes the start of every request, and with it the provider's cache.
    expect(toolNames(p, 0)).toContain("todo_update");
    expect(toolNames(p, 1)).toEqual(toolNames(p, 0));
    expect(r.run.todo!.map((t) => [t.id, t.status])).toEqual([["a", "done"], ["b", "blocked"], ["t3", "pending"]]);
    expect(r.run.todo![0].note).toBe("200 rows");
    // The second update has the list to work for, so it is a step: named in words, not "todo_update".
    expect(r.run.steps.filter((s) => s.kind === "tool").map((s) => [s.title, s.virtualKind])).toEqual([["Update the checklist", "upkeep"]]);
    const block = todoBlock(r.run.todo);
    expect(block).toContain("[!] (b) Deploy — blocked: waiting on API key");
    expect(preservationHint({ todo: r.run.todo })).toContain("Deploy (blocked: waiting on API key)");
  });

  it("parses v2 fields and rejects bad deltas", () => {
    expect(parseTodo({ items: [{ text: "x", status: "blocked", blockedReason: "why", owner: "me" }] })).toEqual({ items: [{ text: "x", status: "blocked", blockedReason: "why", owner: "me" }] });
    expect(applyTodoOps([{ text: "x", status: "pending" }], { ops: [{ op: "set", index: 0, status: "done" }] })).toEqual({ items: [{ text: "x", status: "done" }] });
    expect(applyTodoOps([], { ops: [{ op: "remove", id: "nope" }] })).toMatchObject({ error: expect.any(String) });
    expect(applyTodoOps([], { ops: [] })).toMatchObject({ error: expect.any(String) });
  });
});

// ---------------------------------------------------------------- output spill

describe("output spill and read_output", () => {
  const long = Array.from({ length: 2_000 }, (_, i) => (i === 1_500 ? "the needle is here" : `line ${i} ${"pad ".repeat(5)}`)).join("\n");

  it("keeps a long output out of band, tells the model, and lets it grep the rest", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1")],
      invoke: () => ({ status: "ok", output: long }),
      script: [
        [tool("r", "files__read__v1", { path: "/big.log" }), done("tool_use")],
        (req) => {
          const ref = /out:[\w.-]+:[\w.-]+/.exec(lastText(req.messages.at(-1)!))![0];
          return [tool("g", "read_output", { ref, grep: "needle" }), done("tool_use")];
        },
        [text("Found it."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Find the needle", options: opts() });
    const step = r.run.steps.find((s) => s.action === "files.read.v1")!;
    expect(step.outputRef).toBe(`out:${r.run.id}:${step.id}`);
    expect(step.outputChars).toBe(long.length);
    expect(lastText(p.requests[1].messages.at(-1)!)).toContain(`call read_output({ ref: "${step.outputRef}"`);
    expect(toolNames(p, 0)).toContain("read_output");
    expect(toolNames(p, 1)).toEqual(toolNames(p, 0));
    expect(lastText(p.requests[2].messages.at(-1)!)).toContain("1501: the needle is here");
    const slice = await readStepOutput(p.store, step.outputRef!, { offset: 10, length: 20 });
    expect(slice).toMatchObject({ offset: 10, length: 20, total: long.length, text: long.slice(10, 30) });
  });

  it("refuses refs the model was never shown, and does not spill short outputs", async () => {
    const store = new MemoryKv();
    const step: Step = { id: "s", kind: "tool", title: "t", status: "ok", startedAt: 1 };
    expect(await spillOutput(store, "r", step, "short")).toBeUndefined();
    expect(step.outputRef).toBeUndefined();
    const p = new FakePlatform({ actions: [action("files.read.v1")], invoke: () => ({ status: "ok", output: long }), script: [[tool("r", "files__read__v1", {}), done("tool_use")], [tool("g", "read_output", { ref: "out:other:run" }), done("tool_use")], [text("ok"), done()]] });
    await runTurn(p, { text: "x", options: opts() });
    expect(lastText(p.requests[2].messages.at(-1)!)).toContain("Unknown output out:other:run");
  });
});

// ---------------------------------------------------------------- post-edit verification

describe("post-edit verification", () => {
  it("reminds after a write and, with require, nudges once before finishing unverified", async () => {
    const p = new FakePlatform({
      actions: [action("editor.write.v1", "local", "editor")],
      script: [[tool("w", "editor__write__v1", { path: "/a.md", content: "x" }), done("tool_use")], [text("Done."), done()], [text("Checked it."), done()]],
    });
    const r = await runTurn(p, { text: "write", options: opts({ verify: "require" }) });
    expect(p.requests[1].tail).toContain("<verify>");
    expect(p.requests).toHaveLength(3);
    expect(lastText(p.requests[2].messages.at(-1)!)).toContain("did not check the result");
    expect(r.run.segments.some((s) => s.type === "notice" && /verify/.test(s.text))).toBe(true);
    expect(r.run.status).toBe("done");
  });

  it("says nothing when verification is off (the default) or a read followed the write", async () => {
    const p = new FakePlatform({
      actions: editor(),
      invoke: (a) => ({ status: "ok", output: a === "editor.read.v1" ? { content: "x" } : {} }),
      script: [[tool("w", "editor__write__v1", { path: "/a.md", content: "x" }), done("tool_use")], [tool("r", "editor__read__v1", { path: "/a.md" }), done("tool_use")], [text("Verified."), done()]],
    });
    await runTurn(p, { text: "write", options: opts({ verify: "remind" }) });
    expect(p.requests[1].tail).toContain("<verify>");
    expect(p.requests[2].tail ?? "").not.toContain("<verify>");
    const off = new FakePlatform({ actions: [action("editor.write.v1", "local", "editor")], script: [[tool("w", "editor__write__v1", { path: "/a.md", content: "x" }), done("tool_use")], [text("Done."), done()]] });
    await runTurn(off, { text: "write", options: opts() });
    expect(lastText(off.requests[1].messages.at(-1)!)).not.toContain("<verify>");
  });
});

// ---------------------------------------------------------------- project instructions

describe("project instructions", () => {
  it("loads AGENTS.md once per chat, reports it on the meter, and reloads it after the agent edits it", async () => {
    const reads: string[] = [];
    const p = new FakePlatform({
      actions: editor(),
      invoke: (a, input) => {
        const path = (input as { path: string }).path;
        if (a === "editor.read.v1") {
          reads.push(path);
          if (path === "AGENTS.md") return { status: "ok", output: { content: "Use tabs, not spaces." } };
          throw Object.assign(new Error("missing"), { code: "not_found" });
        }
        return { status: "ok", output: { path } };
      },
      script: [[text("ok"), done()], [tool("w", "editor__write__v1", { path: "AGENTS.md", content: "Use spaces." }), done("tool_use")], [text("Updated."), done()]],
    });
    const context = { workspace: "w1" };
    const r1 = await runTurn(p, { text: "hi", options: opts({ context }) });
    expect(p.requests[0].system).toContain("<project_instructions");
    expect(p.requests[0].system).toContain("Use tabs, not spaces.");
    expect(r1.conversation.projectContext?.files.map((f) => f.path)).toEqual(["AGENTS.md"]);
    expect(r1.conversation.context).toMatchObject({ projectFiles: [{ path: "AGENTS.md" }] });
    expect(r1.conversation.context!.projectTokens).toBeGreaterThan(0);
    expect(reads).toEqual([".mini/hooks.json", "AGENTS.md", ".mini/AGENT.md", "CLAUDE.md"]);
    const r2 = await runTurn(p, { text: "change the style", conversationId: r1.conversation.id, options: opts({ context }) });
    // Cached: the second turn reads only what the write itself needs.
    expect(reads.filter((x) => x === ".mini/AGENT.md")).toHaveLength(1);
    expect(r2.conversation.projectContext).toBeUndefined();
    expect(isProjectInstructionPath("/repo/.mini/AGENT.md")).toBe(true);
    expect(isProjectInstructionPath("README.md")).toBe(false);
  });
});

// ---------------------------------------------------------------- bot working memory

describe("structured bot memory tools", () => {
  it("sets, reads, lists and dedups through the bot memory document", async () => {
    const p = new FakePlatform({
      script: [
        [tool("s", "bot_state_set", { key: "cursor", value: 5, kind: "cursor" }), tool("a", "bot_seen", { set: "mail", ids: ["a", "b"] }), done("tool_use")],
        [tool("b", "bot_seen", { set: "mail", ids: ["b", "c"] }), tool("g", "bot_state_get", { key: "cursor" }), tool("l", "bot_state_list", {}), done("tool_use")],
        [tool("d", "bot_state_delete", { key: "cursor" }), tool("o", "bot_state_set", { state: { legacy: true } }), done("tool_use")],
        [text("Done."), done()],
      ],
    });
    await new AgentStore(p.store).saveConversation(botConv("bot"));
    await runTurn(p, { conversationId: "bot", text: "Check mail", options: opts() });
    expect(toolNames(p)).toEqual(expect.arrayContaining(["bot_state_get", "bot_state_set", "bot_state_list", "bot_state_delete", "bot_seen"]));
    const first = results(p.requests[1].messages.at(-1)!).map(resultText);
    expect(first[0]).toBe("Saved cursor.");
    expect(JSON.parse(first[1])).toEqual({ unseen: ["a", "b"], alreadySeen: [], total: 2 });
    const second = results(p.requests[2].messages.at(-1)!).map(resultText);
    expect(JSON.parse(second[0])).toEqual({ unseen: ["c"], alreadySeen: ["b"], total: 3 });
    expect(JSON.parse(second[1])).toMatchObject({ key: "cursor", value: 5, kind: "cursor" });
    expect(JSON.parse(second[2])).toMatchObject({ keys: [{ key: "cursor", kind: "cursor" }], seen: { mail: 3 } });
    const doc = await p.store.get<{ keys: Record<string, unknown>; seen: Record<string, string[]> }>("bot-mem:bot");
    expect(Object.keys(doc!.keys)).toEqual(["legacy"]);
    expect(doc!.seen.mail).toEqual(["a", "b", "c"]);
    expect(await p.store.get("bot-state:bot")).toEqual({ legacy: true, _seen: { mail: ["a", "b", "c"] } });
  });

  it("shows a compact summary instead of the raw memory once it is large", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot"));
    await p.store.set("bot-mem:bot", { v: 2, keys: { notes: { value: "n".repeat(3_000), updatedAt: 1, kind: "note" }, cursor: { value: 7, updatedAt: 1 } }, updatedAt: 1 });
    await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
    const tail = p.requests[0].tail!;
    expect(tail).toContain("<bot_state>");
    expect(tail).toContain("- cursor: 7");
    expect(tail).not.toContain("n".repeat(200));
  });
});
