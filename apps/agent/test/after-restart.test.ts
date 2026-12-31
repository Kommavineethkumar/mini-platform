// A job goes on after Mini closed: what of the step it was cut off in is known, what is asked, and what is never done twice.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GO_ON_WITHIN_MS, WENT_ON, afterCut, gapWords, goesOnByItself, mayRepeat, unsureQuestion } from "../src/core/after-restart";
import { runTurn } from "../src/core/loop";
import { AWAKE_MS, discardInterruptedRun, findInterruptedRuns, resumeRun } from "../src/core/resume";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { AgentPlatform, AskQuestion, CallOutcome, ContentBlock, Conversation, ModelChunk, Run, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const MAIL = [action("mail.send.v1", "external"), action("mail.search.v1")];
const send = (id: string, to: string, body = "Hello") => [tool(id, "mail__send__v1", { to, body }), done("tool_use")];
const said = (p: FakePlatform, n = 0) => JSON.stringify(p.requests[n]?.messages);
const results = (p: FakePlatform, n = 0) => p.requests[n].messages.flatMap((m) => typeof m.content === "string" ? [] : m.content.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result"));

/** Runs `first` until `until` is called, closes Mini there, and opens it again as `next`. */
async function closedAt(first: Script[], setUp: (p: FakePlatform, until: () => void) => void, next: Script[], actions = MAIL, options: Partial<RunOptions> = {}) {
  const p = new FakePlatform({ actions, script: first });
  const stop = new AbortController();
  let runId = "";
  let reached = () => {};
  const at = new Promise<void>((r) => { reached = r; });
  setUp(p, reached);
  const over = runTurn(p, { text: "Do the work", options: opts(options), signal: stop.signal, onRun: (r) => { runId = r.id; } }).catch(() => undefined);
  await at;
  await new Promise((r) => setTimeout(r, 400));
  const disk = new MemoryKv();
  disk.data = structuredClone(p.store.data);
  stop.abort();
  void over;
  const store = new AgentStore(disk);
  const beat = (await store.getRun(runId))!.resume!.heartbeatAt;
  expect((await findInterruptedRuns(store, beat + 30_001)).map((r) => r.id)).toContain(runId);
  const back = new FakePlatform({ actions, script: next });
  back.store = disk;
  return { p, back, runId, store };
}
const never = () => new Promise<never>(() => {});
const cutInMail = (next: Script[], actions = MAIL) =>
  closedAt([send("m1", "ana@example.com")], (p, until) => { p.invokeImpl = async () => { until(); return never(); }; }, next, actions, { provider: "anthropic" });
const outcomes = (p: FakePlatform, ...list: (CallOutcome | undefined)[]) => {
  const keys: string[] = [];
  p.callOutcome = async (_task, key) => { keys.push(key); return list.length > 1 ? list.shift() : list[0]; };
  return keys;
};

afterEach(() => { vi.useRealTimers(); });

describe("a laptop that slept", () => {
  it("does not take the job from the view it is at work in", async () => {
    let entered = () => {}, release = () => {};
    const at = new Promise<void>((r) => { entered = r; }), wait = new Promise<void>((r) => { release = r; });
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")], [text("Finished."), done()]], invoke: async () => { entered(); await wait; return { status: "ok", output: 1 }; } });
    const running = runTurn(p, { text: "x", options: opts() });
    await at;
    expect(await findInterruptedRuns(new AgentStore(p.store), Date.now() + 8 * 3_600_000)).toEqual([]);
    release();
    expect((await running).run.status).toBe("done");
  });

  it("lets another open view wait for the owner to wake, and a view opened later take over at once", async () => {
    const { store, runId } = await cutInMail([]);
    const run = (await store.getRun(runId))!;
    const alive: Run = { ...run, status: "running", endedAt: undefined };
    const disk = () => { const kv = new MemoryKv(); return kv; };
    const seed = async (kv: MemoryKv) => { const s = new AgentStore(kv); await s.saveConversation((await store.getConversation(run.conversationId))!, { raw: true }); await s.saveRun(alive); return s; };
    const beat = alive.resume!.heartbeatAt;
    vi.useFakeTimers();
    const open = await seed(disk());
    expect(await findInterruptedRuns(open, beat + 3_600_000, beat - 1)).toEqual([]);
    await vi.advanceTimersByTimeAsync(AWAKE_MS - 1);
    expect(await findInterruptedRuns(open, beat + 3_600_000, beat - 1)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await findInterruptedRuns(open, beat + 3_600_000, beat - 1)).map((r) => r.id)).toEqual([runId]);
    const later = await seed(disk());
    expect((await findInterruptedRuns(later, beat + 3_600_000, beat + 40_000)).map((r) => r.id)).toEqual([runId]);
  });
});

describe("the step a job was cut off in", () => {
  it("is not done again when the host says it was done, and nobody is asked", async () => {
    const { back, runId } = await cutInMail([[text("Sent."), done()]]);
    const keys = outcomes(back, { state: "done", outcome: "ok" });
    back.answerWith(() => { throw new Error("nothing to ask"); });
    const { run } = await resumeRun(back, runId);
    expect(run.status).toBe("done");
    expect(back.invocations).toEqual([]);
    expect(keys).toEqual([expect.stringMatching(new RegExp(`^${runId}:\\d+:m1$`))]);
    expect(results(back)[0]).toMatchObject({ toolUseId: "m1", content: expect.stringContaining("was done before Mini closed") });
    expect(run.steps.filter((s) => s.action === "mail.send.v1")).toEqual([expect.objectContaining({ status: "ok", summary: "Done before Mini closed" })]);
  });

  it("is told of as failed when it had failed", async () => {
    const { back, runId } = await cutInMail([[text("It failed."), done()]]);
    outcomes(back, { state: "done", outcome: "error", errorCode: "timeout" });
    await resumeRun(back, runId);
    expect(back.invocations).toEqual([]);
    expect(results(back)[0]).toMatchObject({ isError: true, content: expect.stringContaining("failed (timeout)") });
  });

  it("is done once when it had never started", async () => {
    const { back, runId } = await cutInMail([[text("Sent."), done()]]);
    outcomes(back, { state: "not_started" });
    const { run } = await resumeRun(back, runId);
    expect(back.invocations.map((i) => i.input)).toEqual([{ to: "ana@example.com", body: "Hello" }]);
    expect(run.steps.filter((s) => s.action === "mail.send.v1").map((s) => s.status)).toEqual(["ok"]);
  });

  it("is waited for while the host still does it", async () => {
    const { back, runId } = await cutInMail([[text("Sent."), done()]]);
    const keys = outcomes(back, { state: "running" }, { state: "done", outcome: "ok" });
    await resumeRun(back, runId);
    expect(keys).toHaveLength(2);
    expect(back.invocations).toEqual([]);
  });

  it("is looked up in its app when nobody can say, and only the person can have it repeated", async () => {
    const { back, runId } = await cutInMail([
      [tool("l", "mail__search__v1", { text: "ana" }), done("tool_use")],
      // The same person in other words is still a second mail; another person is not.
      send("m2", "Ana@example.com", "Hello again"), send("m3", "ben@example.com"), [text("Sent both."), done()],
    ]);
    outcomes(back, { state: "unknown" });
    back.answerWith(() => ({ status: "answered", choiceId: "retry" }));
    const { run } = await resumeRun(back, runId);
    expect(results(back)[0]).toEqual({ type: "tool_result", toolUseId: "m1", content: expect.stringContaining("Look in Mail first (for example with mail__search__v1)") });
    expect(back.invocations.map((i) => [i.action, (i.input as { to?: string }).to])).toEqual([["mail.search.v1", undefined], ["mail.send.v1", "Ana@example.com"], ["mail.send.v1", "ben@example.com"]]);
    expect(back.asked.map((a) => a.q.prompt)).toEqual(["“mail.send.v1” (“Ana@example.com”) may already have happened: Mini closed while it was being done. Please check, then choose."]);
    expect(run.resume?.unsure ?? []).toEqual([]);
  });

  it.each([["done", "already happened"], ["skip", "wants this one left out"]])("is not repeated when the person says %s", async (choiceId, words) => {
    const { back, runId } = await cutInMail([send("m2", "ana@example.com"), send("m3", "ana@example.com"), [text("Left."), done()]]);
    outcomes(back, { state: "unknown" });
    back.answerWith(() => ({ status: "answered", choiceId }));
    await resumeRun(back, runId);
    expect(back.invocations.map((i) => i.action)).toEqual(choiceId === "skip" ? [] : ["mail.send.v1"]);
    expect(said(back, 1)).toContain(words);
    expect(back.asked).toHaveLength(1);
  });

  it("stays in doubt when Mini closes a second time", async () => {
    const { back, runId, store } = await cutInMail([]);
    outcomes(back, { state: "unknown" });
    let reached = () => {};
    const at = new Promise<void>((r) => { reached = r; });
    back.complete = async function* () { reached(); await never(); yield done(); };
    const second = new AbortController();
    void resumeRun(back, runId, { signal: second.signal }).catch(() => undefined);
    await at;
    const disk = new MemoryKv();
    disk.data = structuredClone(back.store.data);
    second.abort();
    const again = new AgentStore(disk);
    await findInterruptedRuns(again, (await store.getRun(runId))!.resume!.heartbeatAt + 30_001);
    const third = new FakePlatform({ actions: MAIL, script: [send("m2", "ana@example.com"), [text("Asked."), done()]] });
    third.store = disk;
    third.answerWith(() => ({ status: "answered", choiceId: "skip" }));
    await resumeRun(third, runId);
    expect(third.asked).toHaveLength(1);
    expect(third.invocations).toEqual([]);
    // The note to the model stands there once.
    expect(said(third, 0).split(WENT_ON)).toHaveLength(2);
  });

  it("is asked about at once when its app has nothing to look with, or the host cannot tell", async () => {
    for (const [actions, set] of [[[MAIL[0]], true], [MAIL, false]] as const) {
      const { back, runId } = await cutInMail([[text("Done."), done()]], [...actions]);
      if (set) outcomes(back, { state: "unknown" });
      back.answerWith(() => ({ status: "answered", choiceId: "done" }));
      await resumeRun(back, runId);
      expect(back.asked.map((a) => a.q)).toEqual([expect.objectContaining({ prompt: expect.stringContaining("may already have happened"), choices: [expect.objectContaining({ id: "retry" }), expect.objectContaining({ id: "done" }), expect.objectContaining({ id: "skip" })] })]);
      expect(back.invocations).toEqual([]);
    }
  });

  it("asks for permission anew when the request ran out while Mini was closed, and waits on one that still stands", async () => {
    for (const [left, waits, calls] of [[-1, 0, 1], [600_000, 1, 1]]) {
      const { back, runId } = await closedAt([send("m1", "ana@example.com")], (p, until) => {
        p.invokeImpl = () => ({ status: "pending", request: "req_1", expiresAt: Date.now() + left, invocation: "" });
        p.waitImpl = () => { until(); return never(); };
      }, [[text("Sent."), done()]]);
      outcomes(back, { state: "not_started" });
      await resumeRun(back, runId);
      expect(back.waits).toHaveLength(waits);
      expect(back.invocations).toHaveLength(calls);
    }
  });
});

describe("a question that was open", () => {
  const ask = [tool("q", "ask_user", { question: "Which one?", choices: ["A", "B"] }), done("tool_use")];
  const cut = () => closedAt([ask], (p, until) => { p.ask = async (_t, _q, on) => { on("req_q"); setTimeout(until, 5); return never(); }; }, [[text("A it is."), done()]]);

  it("takes the answer the person gave meanwhile", async () => {
    const { back, runId } = await cut();
    back.answerWith(() => { throw new Error("not asked again"); });
    back.waitImpl = () => ({ status: "allowed", answer: { choiceId: "c1" } });
    const { run } = await resumeRun(back, runId);
    expect(back.waits).toEqual(["req_q"]);
    expect(results(back)[0].content).toContain('The person chose "A"');
    expect(run.steps.filter((s) => s.virtual === "ask")).toHaveLength(1);
  });

  it("is simply asked again when it ran out, and never as a step that may have happened", async () => {
    const { back, runId } = await cut();
    back.waitImpl = () => ({ status: "expired" });
    back.answerWith((q) => ({ status: "answered", choiceId: q.choices?.[1].id }));
    await resumeRun(back, runId);
    expect(back.asked.map((a) => a.q.prompt)).toEqual(["Which one?"]);
    expect(results(back)[0].content).toContain('The person chose "B"');
  });
});

describe("helpers that went down with the job", () => {
  it("are told of by what they had done, and a step one of them was cut off in asks before it is repeated", async () => {
    const helper: ModelChunk[][] = [send("h1", "ana@example.com"), send("h2", "ben@example.com")];
    let n = 0;
    const { back, runId, store } = await closedAt([[tool("d", "delegate", { task: "Send both mails", title: "Mails", mode: "full" }), done("tool_use")], ...helper], (p, until) => {
      p.invokeImpl = async () => { if (++n === 2) { until(); return never(); } return { status: "ok", output: "sent" }; };
    }, [send("m1", "ben@example.com"), [text("Done."), done()]]);
    back.answerWith(() => ({ status: "answered", choiceId: "done" }));
    await resumeRun(back, runId);
    const report = String(results(back)[0].content);
    expect(report).toContain("It had already done: mail.send.v1. Do not do these again.");
    expect(report).toContain("It may or may not have done: mail.send.v1");
    expect(back.asked.map((a) => a.q.prompt)).toEqual([expect.stringContaining("ben@example.com")]);
    expect(back.invocations).toEqual([]);
    const child = (await store.listRuns()).find((r) => r.parentRunId === runId);
    expect(child?.status).toBe("stopped");
  });
});

it("a discarded job leaves no request waiting and no helper at work", async () => {
  const { runId, store } = await closedAt([[tool("d", "delegate", { task: "Send the mail", title: "Mail", mode: "full" }), done("tool_use")], send("h1", "ana@example.com")], (p, until) => {
    p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
    p.waitImpl = () => { until(); return never(); };
  }, []);
  const ended: string[] = [];
  const host: Pick<AgentPlatform, "endTask"> = { endTask: async (task) => { ended.push(task); } };
  const helper = (await store.getRun(runId))!.steps.find((s) => s.subRunId)!.subRunId!;
  expect((await store.getRun(helper))?.status).toBe("waiting");

  await discardInterruptedRun(store, runId, host);
  expect(ended).toEqual([runId, helper]);
  expect(await store.getRun(helper)).toMatchObject({ status: "stopped", steps: expect.arrayContaining([expect.objectContaining({ request: "req_1", status: "stopped" })]) });
});

it("a helper started afterwards holds to the same doubts", async () => {
  const { back, runId } = await cutInMail([
    [tool("d", "delegate", { task: "Send the mail to Ana", title: "Mail", mode: "full" }), done("tool_use")],
    send("h1", "ana@example.com"), [text("Left it."), done()], [text("Done."), done()],
  ]);
  outcomes(back, { state: "unknown" });
  back.answerWith(() => ({ status: "answered", choiceId: "done" }));
  await resumeRun(back, runId);
  expect(back.asked).toHaveLength(1);
  expect(back.invocations).toEqual([]);
});

describe("going on by itself", () => {
  const conv = { id: "c", lastRunId: "r" } as Conversation;
  const cut = (over: Partial<Run> = {}, resume: object = {}): Run => ({ id: "r", conversationId: "c", status: "interrupted", origin: "ui", startedAt: 0, endedAt: 1_000, steps: [], segments: [], resume: { heartbeatAt: 1_000, ...resume }, ...over }) as unknown as Run;

  it("is for the person's own job, cut off not long ago", () => {
    expect(goesOnByItself(cut(), conv, 2_000)).toBe(true);
    expect(goesOnByItself(cut(), conv, 1_001 + GO_ON_WITHIN_MS)).toBe(false);
    expect(goesOnByItself(cut(), { ...conv, lastRunId: "newer" }, 2_000)).toBe(false);
    // The person's own message to a bot is such a job too; a firing is not.
    expect(goesOnByItself(cut(), { ...conv, bot: true }, 2_000)).toBe(true);
    expect(goesOnByItself(cut({}, { admission: {} }), { ...conv, bot: true }, 2_000)).toBe(false);
    for (const over of [{ status: "stopped" }, { origin: "worker" }, { parentRunId: "p" }, { triggerSource: "trigger:1" }, { paused: true }, { takenOver: true }, { dryRun: true }] as Partial<Run>[]) expect(goesOnByItself(cut(over), conv, 2_000)).toBe(false);
  });

  it("leaves an outside agent's lost reply to the person, and asks a model again", () => {
    const attempt = (provider: string | undefined, state = "dispatched") => cut({}, { providerAttempt: { id: "a", provider, state, dispatchedAt: 1 } });
    expect(goesOnByItself(attempt("anthropic"), conv, 2_000)).toBe(true);
    expect(goesOnByItself(attempt("acp_codex"), conv, 2_000)).toBe(false);
    expect(goesOnByItself(attempt(undefined), conv, 2_000)).toBe(false);
    expect(goesOnByItself(attempt("anthropic", "reported"), conv, 2_000)).toBe(false);
  });

  it("stops after two tries at the same step", async () => {
    const step = { id: "s", kind: "tool", status: "ok", title: "t", startedAt: 1 };
    expect(goesOnByItself(cut({}, { byItself: { finished: 0, times: 1 } }), conv, 2_000)).toBe(true);
    expect(goesOnByItself(cut({}, { byItself: { finished: 0, times: 2 } }), conv, 2_000)).toBe(false);
    expect(goesOnByItself(cut({ steps: [step] as Run["steps"] }, { byItself: { finished: 0, times: 2 } }), conv, 2_000)).toBe(true);
    const { back, runId, store } = await cutInMail([[text("ok"), done()]]);
    outcomes(back, { state: "done", outcome: "ok" });
    let during: Run | undefined;
    await resumeRun(back, runId, { byItself: true, onRun: (r) => { during = structuredClone(r); } });
    expect(during?.resume?.byItself).toEqual({ finished: 0, times: 1 });
    expect((await store.getRun(runId))?.status).toBe("done");
  });
});

describe("words", () => {
  it("tells the person and the model once how long the job was cut off", async () => {
    const { back, runId, store } = await cutInMail([[text("Sent."), done()]]);
    const run = (await store.getRun(runId))!;
    const ago = Date.now() - 3 * 3_600_000;
    await store.saveRun({ ...run, startedAt: ago, steps: run.steps.map((s) => ({ ...s, startedAt: ago, endedAt: ago })), resume: { ...run.resume!, heartbeatAt: ago } });
    outcomes(back, { state: "done", outcome: "ok" });
    const { run: end } = await resumeRun(back, runId);
    expect(end.segments).toContainEqual({ type: "notice", kind: "info", text: "This job was cut off for 3 hours. It went on from where it stopped." });
    expect(said(back)).toContain(`${WENT_ON}, 3 hours later`);
  });

  it("reads a gap the way a person says it", () => {
    expect([30_000, 5 * 60_000, 3_600_000, 26 * 3_600_000, 3 * 24 * 3_600_000].map(gapWords)).toEqual([undefined, "5 minutes", "1 hour", "26 hours", "3 days"]);
  });

  it("knows a repeat by whom or what it acts on", () => {
    const u = (input: unknown) => ({ action: "a", input });
    expect(mayRepeat(u({ to: "Ana ", body: "x" }), "a", { to: "ana", body: "y" })).toBe(true);
    expect(mayRepeat(u({ to: "ana" }), "a", { to: "ben" })).toBe(false);
    expect(mayRepeat(u({ to: "ana" }), "b", { to: "ana" })).toBe(false);
    expect(mayRepeat(u({ title: "Milk" }), "a", { title: "Eggs" })).toBe(false);
    expect(mayRepeat(u({ amount: 5 }), "a", { amount: 6 })).toBe(true);
    // One recipient is the same one in a list, and a list in another order is the same list.
    expect(mayRepeat(u({ to: "Ana@x.org" }), "a", { to: ["ana@x.org"] })).toBe(true);
    expect(mayRepeat(u({ to: ["Ana@x.org", "ben@x.org"] }), "a", { to: ["ben@x.org", "ana@x.org "] })).toBe(true);
    expect(mayRepeat(u({ to: ["ana@x.org", "ben@x.org"] }), "a", { to: "ana@x.org, ben@x.org" })).toBe(true);
    expect(mayRepeat(u({ to: ["ana@x.org"] }), "a", { to: ["ben@x.org"] })).toBe(false);
    const q: AskQuestion["prompt"] = unsureQuestion("Send mail", { to: ["a@x.org", "b@x.org"], subject: "Hi" });
    expect(q).toBe("“Send mail” (“a@x.org, b@x.org”, “Hi”) may already have happened: Mini closed while it was being done. Please check, then choose.");
  });

  it("does not trust a receipt that may have been cleared away", () => {
    const now = 10 * 24 * 3_600_000;
    expect(afterCut({ state: "not_started" }, { action: "a", dispatchedAt: now - 1_000 }, now)).toEqual({ is: "not_started" });
    expect(afterCut({ state: "not_started" }, { action: "a", dispatchedAt: 0 }, now)).toEqual({ is: "unknown" });
    expect(afterCut(undefined, { action: "a", dispatchedAt: now }, now)).toEqual({ is: "unknown" });
  });
});
