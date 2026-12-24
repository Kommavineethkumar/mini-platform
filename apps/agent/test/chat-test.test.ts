// Checking another model on a chat (`core/chat-test.ts`): which messages are run again, what one side reports, and that the real
// chat, its storage and the person's apps are left as they were.
import { describe, expect, it } from "vitest";
import { changedFiles, checkMessages, estimateCheck, runChatSandboxTest, settingRefusal, verdictOf, type CheckSide } from "../src/core/chat-test";
import { runTurn } from "../src/core/loop";
import type { Conversation, ModelInfo, Run, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const run = (id: string, more: Partial<Run> = {}): Run => ({ id, conversationId: "c", prompt: "", status: "done", startedAt: 1, endedAt: 2, steps: [], segments: [], tokens: { inputTokens: 1_000_000, outputTokens: 0 }, ...more } as unknown as Run);
const chat = (turns: [string, Run][], more: Partial<Conversation> = {}) => ({
  conv: { id: "c", title: "C", createdAt: 1, updatedAt: 1, history: [], items: turns.flatMap(([t, r], i) => [{ id: `u${i}`, kind: "user", text: t, at: 1 }, { id: `r${i}`, kind: "run", runId: r.id }]), ...more } as unknown as Conversation,
  runs: Object.fromEntries(turns.map(([, r]) => [r.id, r])),
});

describe("which messages are run again", () => {
  it("takes the latest ones with a finished run, oldest first, and leaves commands out", () => {
    const { conv, runs } = chat([["one", run("a")], ["two", run("b")], ["/triage", run("c")], ["three", run("d")], ["four", run("e", { status: "running" })]]);
    const got = checkMessages(conv, runs, 2);
    expect(got.ok && got.messages.map((m) => m.text)).toEqual(["two", "three"]);
  });

  it("says why there is nothing to check", () => {
    const one = chat([["one", run("a")]]);
    expect(checkMessages({ ...one.conv, bot: true }, one.runs)).toEqual({ ok: false, reason: "bot" });
    expect(checkMessages(one.conv, {})).toEqual({ ok: false, reason: "no_messages" });
    const wrote = chat([["one", run("a", { steps: [{ id: "s", kind: "tool", title: "", status: "ok", action: "files.write.v1", risk: "write_local" } as Step] })]]);
    expect(checkMessages(wrote.conv, wrote.runs)).toEqual({ ok: false, reason: "changes_files" });
  });

  it("counts a file read as no change", () => {
    expect(changedFiles(run("a", { steps: [{ id: "s", kind: "tool", title: "", status: "ok", action: "files.read.v1", risk: "read" } as Step] }))).toBe(false);
    // An outside agent's own edits have no risk on them, and a command may still be running behind the answer.
    const agentStep = (action: string) => run("a", { steps: [{ id: "s", kind: "agent", title: "", status: "ok", action } as Step] });
    expect(["local_agent.edit", "local_agent.execute", "local_agent.read"].map((x) => changedFiles(agentStep(x)))).toEqual([true, true, false]);
    expect(changedFiles(run("a", { bgTasks: [{}] as never }))).toBe(true);
  });

  it("refuses an outside agent on either side", () => {
    const models = [{ id: "m", provider: "p" }, { id: "cc", provider: "x", providerKind: "local_agent" }] as ModelInfo[];
    expect(settingRefusal(models, { model: "p::m", thinking: "off" }, { model: "x::cc", thinking: "off" })).toBe("local_agent");
    expect(settingRefusal(models, { model: "p::m", thinking: "off" }, { model: "p::m", thinking: "hard" })).toBeUndefined();
  });

  it("estimates both sides from what the messages used", () => {
    const { conv, runs } = chat([["one", run("a")]]);
    const got = checkMessages(conv, runs);
    const prices = { m: { input: 1, output: 1, cachedInput: 1 }, n: { input: 3, output: 1, cachedInput: 3 } };
    expect(estimateCheck(got.ok ? got.messages : [], { model: "p::m", thinking: "off" }, { model: "p::n", thinking: "off" }, prices)).toEqual({ usd: 4, estimated: false });
  });
});

describe("one side", () => {
  const base = () => opts({ mode: "full", maxSteps: 10 });
  const prices = { m2: { input: 1, output: 1, cachedInput: 1 } };

  it("runs on the asked model, simulates what would change something, and touches nothing real", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("notes.list.v1", "none")],
      script: [
        [text("Hello."), done()],
        [tool("t1", "notes__list__v1", {}), tool("t2", "notes__create__v1", { text: "x" }), done("tool_use")],
        [text("Saved it."), done("end_turn", 10, 5)],
      ],
    });
    const first = await runTurn(p, { text: "Hi", options: base() });
    const keys = JSON.stringify([...((p.store as unknown as { data?: Map<string, unknown> }).data ?? new Map())]);
    const invoked = p.invocations.length;
    const side = await runChatSandboxTest(p, { conv: first.conversation, text: "Save a note", attachments: [], setting: { model: "p::m2", thinking: "hard" }, prices }, base());
    expect(side).toMatchObject({ status: "done", text: "Saved it.", problems: [], simulated: 1 });
    expect(p.requests[1]).toMatchObject({ model: "m2", provider: "p", thinking: "hard" });
    // The model saw the chat as it stood; only the read reached the host.
    expect(JSON.stringify(p.requests[1]?.messages)).toContain("Hello.");
    expect(p.invocations.slice(invoked).map((x) => x.action)).toEqual(["notes.list.v1"]);
    expect(JSON.stringify([...((p.store as unknown as { data?: Map<string, unknown> }).data ?? new Map())])).toBe(keys);
  });

  it("reports a failure as a result", async () => {
    const p = new FakePlatform({ script: [[text("Hi."), done()], [{ type: "error", message: "That model does not exist." }]] });
    const first = await runTurn(p, { text: "Hi", options: base() });
    const side = await runChatSandboxTest(p, { conv: first.conversation, text: "Again", attachments: [], setting: { model: "p::gone", thinking: "off" }, prices }, base());
    expect(side.status).toBe("error");
    expect(side.problems).toContain("run_failed");
  });

  it("counts an answer that takes too long as a problem, and stops when asked to", async () => {
    const never = () => new Promise<void>(() => {});
    const p = new FakePlatform({ script: [[text("Hi."), done()], [text("Never"), done()], [text("Never"), done()]] });
    const first = await runTurn(p, { text: "Hi", options: base() });
    p.gate = never;
    const input = { conv: first.conversation, text: "Again", attachments: [], setting: { model: "p::m2", thinking: "off" as const }, prices };
    expect(await runChatSandboxTest(p, input, base(), undefined, 30)).toMatchObject({ error: "It took too long to answer.", problems: ["run_failed"] });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    await expect(runChatSandboxTest(p, input, base(), stop.signal)).rejects.toThrow();
  });

  it("is better with fewer problems and never judges the words", () => {
    const side = (problems: CheckSide["problems"], t = "") => ({ problems, text: t }) as CheckSide;
    expect(verdictOf(side(["run_failed"]), side([]))).toBe("better");
    expect(verdictOf(side([]), side(["empty_answer"]))).toBe("worse");
    expect(verdictOf(side([], "Yes"), side([], "No"))).toBe("same");
  });
});
