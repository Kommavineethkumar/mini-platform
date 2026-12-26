// Compare answers (core/answer-compare.ts): that no answer changes anything whatever tool it reaches for, that one never hurts the
// others, and that the one kept becomes the chat's real turn without claiming what was never done.
import { describe, expect, it } from "vitest";
import { ANSWER_LIMITS, type AnswerCompare, type AnswerSide, answerCompares, comparePlatform, doItNowText, editAnswerCompares, estimateAnswers, keepAnswer, modelRefusal, runAnswer, settleCutOff, shareOfLimit, startingSet, STALE_MS } from "../src/core/answer-compare";
import { SandboxKv } from "../src/core/bot-test";
import { switchBranch } from "../src/core/branch";
import { runTurn } from "../src/core/loop";
import { AgentStore, K } from "../src/core/store";
import type { ActionInfo, CompleteRequest, Conversation, ModelInfo, Run, RunOptions } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const prices = { a: { input: 1, output: 2, cachedInput: 1 }, b: { input: 3, output: 6, cachedInput: 3 } };
const base = (o: Partial<RunOptions> = {}) => opts({ maxSteps: 10, modelPrices: prices, ...o });
const empty = (): Conversation => ({ id: "conv_x", title: "New", createdAt: 1, updatedAt: 1, items: [], history: [] });
const stored = (p: FakePlatform) => JSON.stringify([...((p.store as unknown as { data?: Map<string, unknown> }).data ?? new Map()).entries()]);

async function ask(p: FakePlatform, model: string, o: { conv?: Conversation; text?: string; options?: RunOptions; signal?: AbortSignal; sideMs?: number; saved?: Run[]; onProgress?: Parameters<typeof runAnswer>[3]["onProgress"] } = {}): Promise<AnswerSide> {
  const r = await runAnswer(p, { compareId: "cmp", conv: o.conv ?? empty(), text: o.text ?? "Plan my week", attachments: [], model, thinking: "off", prices }, o.options ?? base(), {
    signal: o.signal, sideMs: o.sideMs, onProgress: o.onProgress, save: async (run) => { (o.saved ?? []).push(run); },
  });
  return { ...r, model, name: model };
}
const compare = (sides: AnswerSide[], more: Partial<AnswerCompare> = {}): AnswerCompare => ({ id: "cmp", at: 1, text: "Plan my week", thinking: "off", sides, ...more });

describe("nothing is changed", () => {
  const RISKY: [string, ActionInfo, unknown][] = [
    ["a file", action("files.write.v1", "local"), { path: "a.txt", content: "x" }],
    ["an app", action("calendar.create.v1", "local"), { title: "x" }],
    ["a command", action("terminal.run.v1", "external"), { command: "rm -rf x" }],
    ["a connector's tool that says what it does", action("mcp.linear.create_issue", "external", "mcp"), { title: "x" }],
    ["a connector's tool that says nothing of it", { ...action("mcp.odd.run", "none", "mcp"), sideEffect: undefined } as unknown as ActionInfo, {}],
    ["a schedule", action("planner.schedule.create.v1", "local"), { every: "day" }],
    ["a read that asks every time", { ...action("tables.read.v1", "none"), asks: "every-time" } as unknown as ActionInfo, {}],
  ];
  it.each(RISKY)("%s", async (_what, info, input) => {
    for (const mode of ["full", "ask", "auto"] as const) {
      const p = new FakePlatform({ actions: [info, action("notes.list.v1", "none")], script: [
        [tool("t1", info.id.replace(/\./g, "__"), input), tool("t2", "notes__list__v1", {}), done("tool_use")],
        [text("All done!"), done()],
      ] });
      p.answerWith(() => { throw new Error("nobody is asked"); });
      const before = stored(p);
      const side = await ask(p, "p::a", { options: base({ mode: mode as never }) });
      expect(p.invocations.map((x) => x.action)).toEqual(["notes.list.v1"]);
      expect(p.modes).toEqual(["read"]);
      expect(p.asked).toEqual([]);
      expect(p.waits).toEqual([]);
      expect(stored(p)).toBe(before);
      expect(side.would?.length, JSON.stringify(p.requests[1]?.messages)).toBe(1);
      expect(side.status).toBe("done");
    }
  });

  it("holds at the platform too, whatever the loop would send", async () => {
    const p = new FakePlatform({ actions: [action("files.write.v1", "local"), action("notes.list.v1")] });
    const held: string[] = [];
    const s = comparePlatform(p, new SandboxKv(p.store), { held: (w) => held.push(w.action) });
    await s.invoke("files.write.v1", {}, "t", "full" as never);
    await s.invoke("nobody.knows.v1", {}, "t", "full" as never);
    // A read a rule wants a yes for: nobody can give one, so it does not go.
    expect((await s.invoke("notes.list.v1", {}, "t", undefined, undefined, { mustAsk: true })).status).toBe("denied");
    expect(p.invocations).toEqual([]);
    expect(held).toEqual(["files.write.v1", "nobody.knows.v1"]);
    expect([s.ask, s.changeTogether, s.createWorktree, s.saveSkill, s.runHookCommand, s.mail, s.work, s.endTask].every((x) => x === undefined)).toBe(true);
  });

  it("withdraws a request the host raises for a read, and shows no card", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1")], invoke: () => ({ status: "pending", request: "req_1", expiresAt: 9, invocation: "i" }), script: [
      [tool("t1", "notes__list__v1", {}), done("tool_use")], [text("I could not read them."), done()],
    ] });
    const gone: string[] = [];
    (p as unknown as { cancelRequest: unknown }).cancelRequest = async (id: string) => { gone.push(id); return { status: "cancelled" }; };
    expect((await ask(p, "p::a")).status).toBe("done");
    expect(gone).toEqual(["req_1"]);
    expect(p.waits).toEqual([]);
  });

  it("starts no background command and stops none", async () => {
    const p = new FakePlatform({ script: [[tool("t1", "bash_background", { command: "npm start" }), done("tool_use")], [text("Started."), done()]] });
    let started = 0;
    Object.assign(p, { bgStart: async () => { started++; return { taskId: "x" }; }, bgStatus: async () => ({}), bgRead: async () => ({}), bgKill: async () => { started++; } });
    const side = await ask(p, "p::a");
    expect(started).toBe(0);
    expect(side.would?.map((w) => w.title)).toEqual(["Run npm start in the background"]);
  });

  it("holds a sub-agent to the same, and counts what it wanted to do", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [
      [tool("d1", "delegate", { task: "Save a note about tea", tools: ["notes.create.v1"] }), done("tool_use")],
      [tool("n1", "notes__create__v1", { text: "tea" }), done("tool_use")],
      [text("Would save it."), done()],
      [text("My helper would save it."), done()],
    ] });
    const side = await ask(p, "p::a");
    expect(p.invocations).toEqual([]);
    expect(side.would?.map((w) => w.action)).toEqual(["notes.create.v1"]);
  });

  it("leaves memory as it was, though it is read", async () => {
    const p = new FakePlatform({ script: [[text("Noted, you like tea."), done()]] });
    const before = stored(p);
    await ask(p, "p::a", { text: "Remember that I like tea", options: base({ memory: true, rememberTasks: true }) });
    expect(stored(p)).toBe(before);
  });

  it("refuses an outside agent before it starts", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    (p as unknown as { listModels: () => Promise<ModelInfo[]> }).listModels = async () => [{ id: "cc", name: "Claude Code", provider: "x", providerKind: "local_agent" }];
    const side = await ask(p, "x::cc");
    expect(side.status).toBe("error");
    expect(p.requests).toEqual([]);
    expect(modelRefusal({ id: "cc", provider: "x", providerKind: "local_agent" })).toContain("its own tools");
  });
});

describe("answers side by side", () => {
  it("gives each the same chat, reports time, tokens and cost, and saves the run once", async () => {
    const p = new FakePlatform({ script: [[text("Hello."), done()], [text("One "), text("two."), done("end_turn", 1_000_000, 500_000)], [text("Three."), done("end_turn", 100, 100)]] });
    const chat = (await runTurn(p, { text: "Hi", options: base() })).conversation;
    const saved: Run[] = [], seen: (string | undefined)[] = [];
    const a = await ask(p, "p::a", { conv: chat, saved, onProgress: (x) => seen.push(x.text) });
    const b = await ask(p, "p::b", { conv: chat, saved });
    expect(seen).toContain("One ");
    expect(a).toMatchObject({ status: "done", text: "One two.", tokens: { inputTokens: 1_000_000, outputTokens: 500_000 }, cost: { usd: 2, unpriced: false } });
    expect(a.firstWordMs).toBeGreaterThan(0);
    expect(a.durationMs).toBeGreaterThanOrEqual(a.firstWordMs ?? 0);
    expect(p.requests[1]?.messages).toEqual(p.requests[2]?.messages);
    expect(p.requests.slice(1).map((r) => r.model)).toEqual(["a", "b"]);
    expect(saved.map((r) => [r.id, r.conversationId, r.dryRun, r.ephemeral])).toEqual([[a.runId, chat.id, undefined, undefined], [b.runId, chat.id, undefined, undefined]]);
  });

  it("keeps a failure to itself, with its reason", async () => {
    const p = new FakePlatform({ script: [(r: CompleteRequest) => (r.model === "a" ? [{ type: "error", message: "No credit left." }] : [text("Fine."), done()]), (r: CompleteRequest) => (r.model === "a" ? [{ type: "error", message: "No credit left." }] : [text("Fine."), done()])] });
    const [a, b] = await Promise.all([ask(p, "p::a"), ask(p, "p::b")]);
    expect(a).toMatchObject({ status: "error" });
    expect(a.error).toBeTruthy();
    expect(a.turn).toBeUndefined();
    expect(b).toMatchObject({ status: "done", text: "Fine." });
  });

  it("stops one when asked, and one that takes too long", async () => {
    const p = new FakePlatform({ script: [[text("x"), done()], [text("x"), done()]] });
    p.gate = () => new Promise<void>(() => {});
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    expect(await ask(p, "p::a", { signal: stop.signal })).toMatchObject({ status: "stopped" });
    expect(await ask(p, "p::a", { sideMs: 20 })).toMatchObject({ status: "error", error: "It took too long to answer." });
  });
});

describe("keeping one", () => {
  async function made(p: FakePlatform, chat = empty(), o: Partial<AnswerCompare> = {}) {
    const last = chat.items.at(-1)?.id;
    const a = await ask(p, "p::a", { conv: chat }), b = await ask(p, "p::b", { conv: chat });
    return compare([a, b], { ...(last ? { after: last } : {}), ...o });
  }
  const script = () => [[tool("t1", "notes__create__v1", { text: "x" }), done("tool_use")], [text("I saved the note."), done()], [text("Tuesday."), done()]];
  const notes = [action("notes.create.v1", "local")];

  it("makes it the chat's turn, the rest versions of it, and the next message carries on from it", async () => {
    const p = new FakePlatform({ actions: notes, script: [...script(), [text("Go on."), done()]] });
    const cmp = await made(p);
    const chat = empty();
    const r = keepAnswer(chat, cmp, "p::a");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(chat.items.map((x) => x.kind)).toEqual(["user", "run"]);
    expect(chat.lastRunId).toBe(cmp.sides[0]?.runId);
    expect(chat.branches).toHaveLength(2);
    expect(r.compare.sides.map((s) => [s.turn, !!s.branchId])).toEqual([[undefined, true], [undefined, true]]);
    // The model that goes on is told, in the history itself, that none of it happened.
    const said = JSON.stringify(chat.history);
    expect(said).toContain("NOT DONE");
    expect(said).toContain("none of these changes have been made");
    await new AgentStore(p.store).saveConversation(chat);
    const next = await runTurn(p, { text: "Then?", conversationId: chat.id, options: base() });
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("I saved the note.");
    expect(next.conversation.items).toHaveLength(4);
    // Swapping to the other one shows its own turn, and back again.
    const other = r.compare.sides[1]?.branchId ?? "";
    expect(switchBranch(next.conversation, other)).toBe(true);
    expect(next.conversation.lastRunId).toBe(cmp.sides[1]?.runId);
    expect(JSON.stringify(next.conversation.history)).toContain("Tuesday.");
  });

  it("adds to a chat with turns, and keeps what was said meanwhile on its own branch", async () => {
    const p = new FakePlatform({ actions: notes, script: [[text("Hello."), done()], ...script(), [text("Meanwhile."), done()]] });
    const chat = (await runTurn(p, { text: "Hi", options: base() })).conversation;
    const cmp = await made(p, chat);
    const straight = structuredClone(chat);
    expect(keepAnswer(straight, cmp, "p::b").ok).toBe(true);
    expect(straight.items).toHaveLength(4);
    expect(straight.history.filter((m) => m.role === "user")).toHaveLength(2);
    const later = (await runTurn(p, { text: "Something else", conversationId: chat.id, options: base() })).conversation;
    expect(keepAnswer(later, cmp, "p::b").ok).toBe(true);
    expect(later.items).toHaveLength(4);
    expect(JSON.stringify(later.history)).not.toContain("Meanwhile.");
    expect(JSON.stringify(later.branches)).toContain("Meanwhile.");
  });

  it("compares with the answer the chat has, and can leave it there", async () => {
    const p = new FakePlatform({ script: [[text("Monday."), done()], [text("Tuesday."), done()]] });
    const chat = (await runTurn(p, { text: "Plan my week", options: base() })).conversation;
    const user = chat.items[0]?.id ?? "";
    const b = await ask(p, "p::b", { conv: { ...chat, items: [], history: [] } });
    const cmp = compare([{ model: "p::a", name: "A", status: "done", startedAt: 1, existing: true, runId: chat.lastRunId }, b], { replaces: user });
    const stay = structuredClone(chat), go = structuredClone(chat);
    const r1 = keepAnswer(stay, cmp, "p::a"), r2 = keepAnswer(go, cmp, "p::b");
    expect([r1.ok, r2.ok]).toEqual([true, true]);
    expect(stay.lastRunId).toBe(chat.lastRunId);
    expect(go.lastRunId).toBe(b.runId);
    expect(stay.branches).toHaveLength(2);
    expect(go.branches).toHaveLength(2);
  });

  it("refuses while the chat works, and when there is no answer", async () => {
    const p = new FakePlatform({ actions: notes, script: script() });
    const cmp = await made(p);
    expect(keepAnswer({ ...empty(), lastStatus: "running" }, cmp, "p::a")).toEqual({ ok: false, reason: "busy" });
    expect(keepAnswer(empty(), { ...cmp, sides: [{ ...(cmp.sides[0] as AnswerSide), turn: undefined }] }, "p::a")).toEqual({ ok: false, reason: "no_answer" });
  });

  it("asks for the changes as an ordinary message", () => {
    expect(doItNowText([{ title: "Create note", action: "x" }])).toContain("None of this has been done yet:\n- Create note");
  });
});

describe("around it", () => {
  const models: ModelInfo[] = [{ id: "a", provider: "p" }, { id: "b", provider: "p" }, { id: "gone", provider: "q" }, { id: "cc", provider: "x", providerKind: "local_agent" }, { id: "odd", provider: "p" }, { id: "home", provider: "p", local: true }];
  const providers = [{ id: "q", available: false, reason: "Turned off by your organization." }];

  it("starts from the last set, leaving out what can't be used", () => {
    expect(startingSet(models, providers, ["q::gone", "p::b"], "p::a")).toEqual(["p::b", "p::a"]);
    expect(startingSet(models, providers, [], "x::cc")).toEqual(["p::a", "p::b"]);
    expect(modelRefusal(models[2] as ModelInfo, providers)).toBe("Turned off by your organization.");
  });

  it("says a price only where it knows one", () => {
    const e = estimateAnswers(models, ["p::a", "p::odd", "p::home"], { history: [], text: "Hi" }, prices);
    expect(e[0]?.usd).toBeGreaterThan(0);
    expect(e[1]).toEqual({ model: "p::odd" });
    expect(e[2]).toEqual({ model: "p::home", free: true });
    expect(shareOfLimit(3, 3)).toBe(1);
  });

  it("keeps what was finished when the window goes, and never shows the rest as running", () => {
    const c = compare([{ model: "a", name: "A", status: "done", startedAt: 1, text: "x" }, { model: "b", name: "B", status: "running", startedAt: 1 }], { beat: 1_000 });
    expect(settleCutOff(c, 2_000, false)).toBe(c);
    expect(settleCutOff(c, 1_000 + STALE_MS, false).sides.map((s) => s.status)).toEqual(["done", "stopped"]);
    expect(settleCutOff(c, 1e9, true)).toBe(c);
  });

  it("is stored with the chat, within bounds, and goes with it", async () => {
    const p = new FakePlatform();
    const store = new AgentStore(p.store);
    await store.saveConversation(empty());
    for (let i = 0; i < ANSWER_LIMITS.kept + 3; i++) await editAnswerCompares(p.store, "conv_x", (l) => [...l, compare([], { id: `c${i}` })]);
    expect(await answerCompares(p.store, "conv_x")).toHaveLength(ANSWER_LIMITS.kept);
    await editAnswerCompares(p.store, "conv_x", (l) => [...l, compare([], { id: "big", attachments: [{ kind: "image", label: "p", text: "", mediaType: "image/png", data: "x".repeat(1_000_000) }] })]);
    expect((await answerCompares(p.store, "conv_x")).at(-1)).toMatchObject({ lostImages: true, attachments: [] });
    await store.deleteConversation("conv_x");
    expect(await p.store.get(K.answerCompares("conv_x"))).toBeUndefined();
  });
});
