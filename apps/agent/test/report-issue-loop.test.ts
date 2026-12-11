import { afterEach, describe, expect, it, vi } from "vitest";
import { RunGuard } from "../src/core/guard";
import { runTurn } from "../src/core/loop";
import { reportsOf } from "../src/core/run-health-reports";
import { runStampKey } from "../src/core/run-health-store";
import { AgentStore } from "../src/core/store";
import type { Conversation, ModelMessage, RunOptions } from "../src/core/types";
import { REPORT_ISSUE } from "../src/core/virtual-names";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const conv = (o: Partial<Conversation> = {}) =>
  ({ id: "bot", title: "Report bot", bot: true, createdAt: 1, updatedAt: 1, history: [] as ModelMessage[], items: [], ...o }) as unknown as Conversation;
const scoped = (p: FakePlatform, scope: () => Promise<unknown>) => Object.assign(p, { selfReportScope: scope });
const offered = (p: FakePlatform) => p.requests[0].tools?.map((s) => s.name).includes(REPORT_ISSUE);
const lastResult = (p: FakePlatform) => {
  const content = p.requests.at(-1)?.messages.at(-1)?.content ?? [];
  return (typeof content === "string" ? [] : content).find((b) => b.type === "tool_result") as { content: string; isError?: boolean } | undefined;
};
const report = (id: string, kind: unknown, note: unknown) => tool(id, REPORT_ISSUE, { kind, note });
const call = (...chunks: ReturnType<typeof tool>[]) => [...chunks, done("tool_use")];

/** One bot run (or chat run) that calls the given chunks, then finishes. */
async function runWith(c: Conversation, scope: (() => Promise<unknown>) | undefined, chunks: ReturnType<typeof tool>[], o: Partial<RunOptions> = {}, extra: Partial<FakePlatform> = {}) {
  const p = new FakePlatform({ script: [call(...chunks), [text("Finished."), done()]] });
  Object.assign(p, extra);
  if (scope) scoped(p, scope);
  await new AgentStore(p.store).saveConversation(c);
  const result = await runTurn(p, { conversationId: c.id, text: "Go", options: opts(o) });
  return { p, result };
}

afterEach(() => vi.useRealTimers());

describe("report_issue is offered only where the scope says", () => {
  const run1 = async (c: Conversation, scope: (() => Promise<unknown>) | undefined, o: Partial<RunOptions> = {}) => {
    const p = new FakePlatform({ script: [[text("Fine."), done()]] });
    if (scope) scoped(p, scope);
    await new AgentStore(p.store).saveConversation(c);
    await runTurn(p, { conversationId: c.id, text: "Go", options: opts(o) });
    return p;
  };
  it("is offered to a bot run with scope bots", async () => {
    const p = await run1(conv(), async () => "bots");
    expect(offered(p)).toBe(true);
    expect(p.requests[0].system).toContain("report_issue");
  });
  it("is not offered to a chat run with scope bots, but is with scope all", async () => {
    expect(offered(await run1(conv({ bot: undefined }), async () => "bots"))).toBe(false);
    expect(offered(await run1(conv({ bot: undefined }), async () => "all"))).toBe(true);
  });
  it("is not offered with scope off, an absent hook, a throw or an unknown value", async () => {
    expect(offered(await run1(conv(), async () => "off"))).toBe(false);
    expect(offered(await run1(conv(), undefined))).toBe(false);
    expect(offered(await run1(conv(), async () => { throw new Error("settings offline"); }))).toBe(false);
    expect(offered(await run1(conv(), async () => "yes"))).toBe(false);
    expect(offered(await run1(conv(), async () => true))).toBe(false);
  });
  it("is not offered to a dry run or an ephemeral run", async () => {
    expect(offered(await run1(conv(), async () => "all", { dryRun: true }))).toBe(false);
    expect(offered(await run1(conv(), async () => "all", { ephemeral: true }))).toBe(false);
  });
  it("is not offered to a sub-agent run", async () => {
    const p = new FakePlatform({ script: [[text("Fine."), done()]] });
    scoped(p, async () => "all");
    await runTurn(p, { text: "child task", options: opts({ parent: { runId: "parent", stepId: "step", guard: new RunGuard("full") } }) });
    expect(offered(p)).toBe(false);
  });
});

describe("a report_issue call", () => {
  it("is kept as one closed step, and the note is not echoed back", async () => {
    const { p, result } = await runWith(conv(), async () => "bots", [report("r1", "tool_broken", "The calendar tool times out.")]);
    const steps = result.run.steps.filter((s) => s.action === REPORT_ISSUE);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      virtualKind: "report", title: "Reported an issue", summary: "a tool is broken", status: "ok", countsTowardLimit: false,
      input: { kind: "tool_broken", note: "The calendar tool times out." },
    });
    expect(lastResult(p)?.isError).not.toBe(true);
    expect(lastResult(p)?.content).not.toContain("calendar");
    expect(result.run.status).toBe("done");
    expect(reportsOf(result.run)).toHaveLength(1);
  });

  it("stops at three different reports a run; the fourth is an error result that records nothing", async () => {
    const { p, result } = await runWith(conv(), async () => "bots", [
      report("a", "tool_broken", "one"), report("b", "blocked", "two"), report("c", "other", "three"), report("d", "missing_context", "four"),
    ]);
    expect(reportsOf(result.run)).toHaveLength(3);
    expect(result.run.steps.filter((s) => s.action === REPORT_ISSUE)).toHaveLength(3);
    const results = p.requests[1].messages.at(-1)?.content as { type: string; toolUseId: string; isError?: boolean; content: string }[];
    const fourth = results.find((b) => b.toolUseId === "d");
    expect(fourth?.isError).toBe(true);
    expect(fourth?.content).toContain("limit");
  });

  it("records a repeat of the same kind and note once", async () => {
    const { p, result } = await runWith(conv(), async () => "bots", [report("a", "blocked", "stuck"), report("b", "blocked", "stuck")]);
    expect(reportsOf(result.run)).toHaveLength(1);
    const results = p.requests[1].messages.at(-1)?.content as { type: string; toolUseId: string; isError?: boolean; content: string }[];
    const second = results.find((b) => b.toolUseId === "b");
    expect(second?.isError).toBe(true);
    expect(second?.content).toBe("Already noted. Carry on with the task.");
  });

  it("a model that repeats one report is stopped by the loop's own bound", async () => {
    const p = new FakePlatform({ script: [...Array.from({ length: 10 }, (_, i) => call(report(`r${i}`, "blocked", "stuck"))), [text("Finished."), done()]] });
    scoped(p, async () => "bots");
    await new AgentStore(p.store).saveConversation(conv());
    const result = await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
    expect(result.run.status).toBe("stopped");
    expect(result.run.reason).toBe("no_progress");
    expect(p.requests.length).toBeLessThanOrEqual(7);
    expect(reportsOf(result.run)).toHaveLength(1);
  });

  it("a model that keeps reporting past the limit is stopped too", async () => {
    const p = new FakePlatform({
      script: [
        call(report("a", "tool_broken", "one"), report("b", "blocked", "two"), report("c", "other", "three")),
        ...Array.from({ length: 20 }, (_, i) => call(report(`x${i}`, "other", `note ${i}`))),
        [text("Finished."), done()],
      ],
    });
    scoped(p, async () => "bots");
    await new AgentStore(p.store).saveConversation(conv());
    const result = await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
    expect(result.run.status).toBe("stopped");
    expect(result.run.reason).toBe("no_progress");
    expect(p.requests.length).toBeLessThanOrEqual(14);
    expect(reportsOf(result.run)).toHaveLength(3);
  });

  it("refuses an invented kind and an empty note, recording nothing", async () => {
    for (const bad of [report("x", "invented", "note"), report("x", "blocked", "   "), report("x", "blocked", undefined)]) {
      const { p, result } = await runWith(conv(), async () => "bots", [bad]);
      expect(lastResult(p)?.isError).toBe(true);
      expect(result.run.steps.filter((s) => s.action === REPORT_ISSUE)).toHaveLength(0);
    }
  });

  it("stores a 500-character note cut to 280", async () => {
    const { result } = await runWith(conv(), async () => "bots", [report("x", "other", "n".repeat(500))]);
    expect(reportsOf(result.run)[0].note).toHaveLength(280);
  });

  it("is refused when it was not offered (a chat run with scope bots), recording nothing", async () => {
    const { p, result } = await runWith(conv({ bot: undefined }), async () => "bots", [report("x", "blocked", "stuck")]);
    expect(lastResult(p)?.isError).toBe(true);
    expect(result.run.steps.filter((s) => s.action === REPORT_ISSUE)).toHaveLength(0);
  });

  it("needs no approval in a work run", async () => {
    const { p, result } = await runWith(conv({ workOf: "bot" } as Partial<Conversation>), async () => "bots", [report("x", "blocked", "stuck")]);
    expect(p.waits).toEqual([]);
    expect(reportsOf(result.run)).toHaveLength(1);
  });
});

describe("a report stays local", () => {
  it("makes no outbound call and keeps the note only in the run and the conversation", async () => {
    const { p, result } = await runWith(conv(), async () => "bots", [report("x", "tool_broken", "secretive-note-xyz")]);
    expect(p.invocations).toEqual([]);
    expect(p.waits).toEqual([]);
    const holders = [...p.store.data].filter(([, v]) => JSON.stringify(v).includes("secretive-note-xyz")).map(([k]) => k).sort();
    expect(holders).toEqual([`conv:bot`, `run:${result.run.id}`].sort());
  });

  it("leaves the stamp's facts as they are without the report", async () => {
    const withReport = await runWith(conv(), async () => "bots", [report("x", "tool_broken", "secretive-note-xyz")]);
    const without = await runWith(conv(), async () => "bots", []);
    const stamp = async (p: FakePlatform, id: string) => p.store.get<{ facts?: unknown }>(runStampKey(id));
    const a = await stamp(withReport.p, withReport.result.run.id);
    const b = await stamp(without.p, without.result.run.id);
    expect(a).toBeDefined();
    expect(JSON.stringify(a)).not.toContain("secretive-note-xyz");
    expect(a?.facts).toEqual(b?.facts);
  });
});

describe("a report is not work", () => {
  it("does not use the step budget and does not stop the run on the limit", async () => {
    const p = new FakePlatform({
      actions: [action("notes.read.v1")],
      script: [
        call(report("a", "blocked", "one"), report("b", "other", "two"), report("c", "tool_broken", "three")),
        [text("Finished."), done()],
      ],
    });
    scoped(p, async () => "bots");
    await new AgentStore(p.store).saveConversation(conv());
    const result = await runTurn(p, { conversationId: "bot", text: "Go", options: opts({ maxSteps: 2 }) });
    expect(result.run.status).toBe("done");
    expect(reportsOf(result.run)).toHaveLength(3);
    const islands = p.events.filter((e) => e.type === "island") as { progress?: { done: number; total: number } }[];
    expect(islands.every((e) => !e.progress || e.progress.done === 0)).toBe(true);
  });

  it("does not let a refused or repeated report become an ordinary tool step under an in-progress todo item", async () => {
    const { result } = await runWith(
      conv({ todo: [{ id: "item", text: "Read", status: "in_progress" }] }),
      async () => "bots",
      [report("a", "blocked", "same"), report("b", "blocked", "same"), report("c", "invented", "x")],
    );
    expect(result.run.status).toBe("done");
    const tools = result.run.steps.filter((s) => s.kind === "tool");
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ action: REPORT_ISSUE, virtualKind: "report", countsTowardLimit: false });
  });

  it("does not stand between two identical calls: the stuck-run stop lands where it would without it", async () => {
    const read = () => call(tool(`t${Math.random()}`, "notes__read__v1", { text: "same" }));
    const makeScript = (withReport: boolean) => {
      const script = [read(), read()];
      if (withReport) script.push(call(report("r", "blocked", "stuck")));
      for (let i = 0; i < 10; i += 1) script.push(read());
      return script;
    };
    const go = async (withReport: boolean) => {
      const p = new FakePlatform({ actions: [action("notes.read.v1")], script: makeScript(withReport) });
      scoped(p, async () => "bots");
      await new AgentStore(p.store).saveConversation(conv());
      const result = await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
      return { result, reads: p.invocations.length };
    };
    const plain = await go(false);
    const reported = await go(true);
    expect(plain.result.run.reason).toBe("no_progress");
    expect(reported.result.run.reason).toBe(plain.result.run.reason);
    expect(reported.reads).toBe(plain.reads);
  });
});

describe("the scope read is bounded", () => {
  it("never blocks a run on a scope that does not answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const p = new FakePlatform({ script: [[text("Fine."), done()]] });
    scoped(p, () => new Promise(() => undefined));
    await new AgentStore(p.store).saveConversation(conv());
    let returned = false;
    const turn = runTurn(p, { conversationId: "bot", text: "Go", options: opts() }).then((r) => { returned = true; return r; });
    await vi.advanceTimersByTimeAsync(499);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(1_600);
    const result = await turn;
    expect(result.run.status).toBe("done");
    expect(offered(p)).toBe(false);
  });

  it("does not start the read when the deadline has already passed", async () => {
    const read = vi.fn(async () => "bots");
    const p = new FakePlatform({ script: [[text("Fine."), done()]] });
    Object.assign(p, { selfReportScope: read, deadlineAt: Date.now() - 1 });
    await new AgentStore(p.store).saveConversation(conv());
    await runTurn(p, { conversationId: "bot", text: "Go", options: opts() });
    expect(read).not.toHaveBeenCalled();
    expect(offered(p)).toBe(false);
  });
});
