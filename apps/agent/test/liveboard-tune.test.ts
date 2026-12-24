// Live board: what the person sets on the board about the run itself: the mark, compacting now, the kept lines, and helpers on cards.
import { describe, expect, it } from "vitest";
import { nowOf, type RunNow } from "../src/core/liveboard/now";
import { foundIn, helpersOf, leaveTune, parseTune, type TuneAsk } from "../src/core/liveboard/tune";
import { APPLY_ACTION, type ApplyInput } from "../src/core/liveboard/types";
import { runTurn } from "../src/core/loop";
import { Slots } from "../src/core/subagents";
import type { CompleteRequest, ModelChunk, Run, RunOptions, Step } from "../src/core/types";
import worker from "../src/worker";
import { action, done, FakePlatform, opts, text, tool } from "./fake";
import { fakeCtx, ON } from "./liveboardHost";

const ok = (raw: unknown) => { const a = parseTune(raw, "a1", 5); if ("error" in a) throw new Error(a.error); return a; };

describe("parseTune", () => {
  it("takes one thing at a time, within its limits", () => {
    expect(ok({ compactAt: 60 })).toEqual({ id: "a1", at: 5, compactAt: 60 });
    expect(ok({ compactAt: null })).toEqual({ id: "a1", at: 5, compactAt: null });
    expect(ok({ helper: { card: "reader", title: "Reader", text: " Check it " } }).helper).toEqual({ card: "reader", title: "Reader", text: "Check it" });
    expect(ok({ keep: { of: "k1", drop: [0], change: [{ line: 1, text: "x", more: 1 }], add: ["y"] } }).keep).toEqual({ of: "k1", drop: [0], change: [{ line: 1, text: "x" }], add: ["y"] });
    for (const bad of [{}, { compactAt: 60, compact: true }, { compactAt: 20 }, { compactAt: 91 }, { compactAt: 50.5 }, { atOnce: 0 }, { atOnce: 5 }, { compact: false }, { away: "" }, { helper: { card: "a b", title: "x" } }, { helper: { card: "a" } },
      { helper: { card: "a", title: "x", text: "y".repeat(2001) } }, { keep: {} }, { keep: { of: "k", drop: ["1"] } }, { keep: { of: "k", change: [{ line: 1 }] } }, { keep: { of: "k", add: [" "] } }]) expect(parseTune(bad, "a", 1), JSON.stringify(bad)).toHaveProperty("error");
  });
});

const run = (patch: Partial<Run> = {}): Run => ({ id: "run_1", conversationId: "c1", title: "Move", prompt: "Move it", status: "running", steps: [], segments: [], startedAt: 1, ...patch }) as Run;
const step = (patch: Partial<Step>): Step => ({ id: "s1", kind: "tool", action: "agent.delegate.v1", virtual: "delegate", title: "Sub-agent", status: "running", startedAt: 1, ...patch }) as Step;

describe("the helpers a board shows", () => {
  const put = (patch = {}) => ({ id: "h1", card: "reader", title: "Reader", ...patch });
  it("waits, works, and says what it found, without what its run says of itself", () => {
    const tune = { heard: [], helpers: [put()] };
    expect(helpersOf(run({ tune }))).toEqual([{ id: "h1", card: "reader", title: "Reader", state: "waiting" }]);
    expect(helpersOf(run({ tune, steps: [step({ toolUseId: "h1", summary: "Read orders" })] }))[0]).toMatchObject({ state: "working", line: "Read orders" });
    const report = "Status: finished.\nThe sub-agent could only read.\n\n**Eight** connections are too many. Use four.";
    expect(helpersOf(run({ tune, steps: [step({ toolUseId: "h1", status: "ok", output: { report } })] }))[0]).toMatchObject({ state: "done", line: "Eight connections are too many. Use four." });
    expect(helpersOf(run({ tune, status: "done" }))[0].state).toBe("stopped");
    expect(helpersOf(run({ tune: { heard: [], helpers: [put({ off: "Nothing to read with." })] } }))[0]).toMatchObject({ state: "failed", line: "Nothing to read with." });
  });
  it("shows the agent's own too, on a card only when their task names that one card", () => {
    const board = { doc: { steps: [], board: { goal: "g", picture: { parts: [{ id: "reader", title: "Reader" }, { id: "shop", title: "Shop database" }] } } } };
    const children = [{ id: "a", subRunId: "r1", task: "Check the reader for limits", status: "running", startedAt: 1, lastAction: "Reading" }, { id: "b", subRunId: "", task: "Compare the Reader with the Shop database", status: "waiting", startedAt: 1 }];
    const got = helpersOf(run({ liveBoard: board as never, steps: [step({ virtualKind: "fanout", children: children as never })] }));
    expect(got).toEqual([{ id: "s1:a", title: "Check the reader for limits", own: true, card: "reader", state: "working", line: "Reading" }, { id: "s1:b", title: "Compare the Reader with the Shop database", own: true, state: "waiting" }]);
  });
  it("one whose job ended with its window is not at work any more", () => {
    expect(helpersOf(run({ childJobs: [{ id: "j", parentRunId: "run_1", runId: "r1", state: "stopped", startedAt: 1, delivered: false }], steps: [step({ subRunId: "r1" })] }))[0].state).toBe("stopped");
  });
  it("a report with nothing in it says nothing", () => { expect(foundIn({ report: "Status: finished." })).toBeUndefined(); expect(foundIn("x")).toBeUndefined(); });
});

describe("Slots", () => {
  it("lets more in when its size grows, and never more than it holds", async () => {
    let size = 1, busy = 0, most = 0;
    const slots = new Slots(() => size), free: (() => void)[] = [];
    const all = Array.from({ length: 5 }, () => slots.run(async () => { most = Math.max(most, ++busy); await new Promise<void>((r) => free.push(r)); busy--; }));
    await Promise.resolve();
    expect(busy).toBe(1);
    size = 3; slots.pump(); await new Promise((r) => setTimeout(r));
    expect(busy).toBe(3);
    while (free.length) { free.shift()!(); await new Promise((r) => setTimeout(r)); }
    await Promise.all(all);
    expect(most).toBe(3);
  });
});

// ---------------------------------------------------------------- in a run

const MODEL = "test-model", BIG = "rows ".repeat(120);
type Main = (i: number, h: Host) => ReturnType<typeof text>[] | Promise<ReturnType<typeof text>[]>;
/** A host whose model answers by who asks: the run itself, a helper it started, or a compaction. */
class Host extends FakePlatform {
  asyncChildren = true;
  main = 0; summaries: CompleteRequest[] = []; helped: CompleteRequest[] = []; seen: CompleteRequest[] = [];
  helper: (n: number) => Promise<string> | string = () => "Eight connections are too many. Use four.";
  constructor(readonly script2: Main) { super({ actions: [action("notes.list.v1")] }); this.invokeImpl = (a) => ({ status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "f" } : { rows: BIG } }); }
  async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    const all = JSON.stringify(req.messages);
    let out: ModelChunk[];
    if (String(req.system).startsWith("You write the memory")) { this.summaries.push(req); out = [text("- Eight connections at most\n- Copy at night"), done()]; }
    else if (all.includes("Another agent works on this task")) { this.helped.push(JSON.parse(JSON.stringify(req))); out = [text(await this.helper(this.helped.length)), done()]; }
    else { this.seen.push(JSON.parse(JSON.stringify(req))); out = await this.script2(this.main++, this); }
    for (const c of out) { await Promise.resolve(); yield c; }
  }
  runId() { return (this.events.find((e) => e.type === "run" && !e.run.parentRunId) as { run: Run }).run.id; }
  get nows(): RunNow[] { return this.invocations.filter((i) => i.action === APPLY_ACTION).map((i) => (i.input as ApplyInput).doc.now!); }
  leave(ask: Omit<TuneAsk, "at">) { return leaveTune(this.store, this.runId(), { at: 1, ...ask }); }
}
/** Reads `n` times and then answers; `at` runs before the reply it is given for. */
const reads = (n: number, at: Record<number, (h: Host) => unknown> = {}): Host => new Host(async (i, h) => {
  await at[i]?.(h);
  return i < n ? [tool(`t${i}`, "notes__list__v1", { q: `${i}` }), done("tool_use")] : [text("Done."), done()];
});
const live = (o: Partial<RunOptions> = {}) => opts({ model: MODEL, liveBoard: { mode: "always" }, contextWindow: 20_000, ...o });
const go = (h: Host, o: Partial<RunOptions> = {}, more = {}) => runTurn(h, { text: "Move the orders", options: live(o), ...more });
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe("a run and its memory", () => {
  it("says how full it is, and Mini's own mark until the person sets one that then stays with the chat", async () => {
    const h = reads(3, { 1: (x) => x.leave({ id: "m1", compactAt: 60 }) });
    const { conversation } = await go(h);
    expect(h.nows.find((n) => n.memory)?.memory).toMatchObject({ mark: 75, usual: true });
    expect(h.nows.at(-1)).toMatchObject({ memory: { mark: 60 }, heard: ["m1"] });
    expect(h.nows.at(-1)!.memory!.usual).toBeUndefined();
    expect(h.nows.at(-1)!.memory!.full).toBeGreaterThan(0);
    expect(conversation.tune).toEqual({ compactAt: 60 });
  });
  it("says nothing of memory when the window is not known, and hears nothing with the lab off", async () => {
    const h = reads(1);
    await go(h, { contextWindow: undefined });
    expect(h.nows.at(-1)!.memory).toBeUndefined();
    const off = reads(2, { 0: (x) => x.leave({ id: "m1", compactAt: 60 }) });
    const { run: r, conversation } = await go(off, { liveBoard: undefined });
    expect(r.tune).toBeUndefined();
    expect(conversation.tune).toBeUndefined();
  });
  it("compacts at the person's mark inside one long turn, and not again at once", async () => {
    // The system prompt and tools take a share of the window; the mark is set just above what is in use after a few reads.
    const probe = reads(4); await go(probe);
    const start = probe.nows.find((n) => n.memory)!.memory!.full, h = reads(14, { 1: (x) => x.leave({ id: "m1", compactAt: Math.max(30, start + 6) }) });
    const { conversation } = await go(h, { contextWindow: 20_000 });
    expect(h.summaries.length).toBeGreaterThan(0);
    expect(h.summaries.length).toBeLessThan(4);
    expect(JSON.stringify(conversation.history[0])).toContain("Move the orders");
    expect(h.nows.at(-1)!.kept?.lines).toEqual(["Eight connections at most", "Copy at night"]);
  });
  it("without a mark a long turn is left as it was", async () => {
    const h = reads(8); await go(h);
    expect(h.summaries).toHaveLength(0);
  });
  it("compacts when asked to, says what it kept, and takes the person's changes to it", async () => {
    const h = reads(9, {
      5: (x) => x.leave({ id: "c1", compact: true }),
      7: (x) => x.leave({ id: "k1", keep: { of: x.nows.at(-1)!.kept!.of, change: [{ line: 0, text: "Four connections at most" }], add: ["Never touch the shop's table"] } }),
      8: (x) => x.leave({ id: "k2", keep: { of: "kept_long_gone", drop: [0] } }),
    });
    await go(h);
    expect(h.summaries).toHaveLength(1);
    const last = JSON.stringify(h.seen.at(-1)!.messages);
    expect(last).toContain("Four connections at most (written by the person)");
    expect(last).toContain("Never touch the shop's table (written by the person)");
    expect(last).not.toContain("- Eight connections at most");
    expect(last).toContain("Copy at night");
    expect(h.nows.at(-1)).toMatchObject({ late: ["k2"], kept: { lines: ["Four connections at most (written by the person)", "Copy at night", "Never touch the shop's table (written by the person)"] } });
  });
  it("says so when there was nothing to compact yet", async () => {
    const h = reads(2, { 0: (x) => x.leave({ id: "c1", compact: true }) });
    await go(h);
    expect(h.summaries).toHaveLength(0);
    expect(h.nows.at(-1)!.late).toEqual(["c1"]);
  });
});

describe("helpers from the board", () => {
  const put = (id: string, card = "reader") => ({ id, helper: { card, title: "Reader", text: "Is eight too many?" } });
  it("one reads, its report reaches the agent with the card's name, and the board shows it at work and what it found", async () => {
    const h = reads(4, { 0: (x) => x.leave(put("h1")) });
    h.helper = async () => { await wait(20); return "Eight connections are too many. Use four."; };
    const { run: r } = await go(h);
    expect(h.helped).toHaveLength(1);
    expect(JSON.stringify(h.helped[0].messages)).toMatch(/Move the orders[\s\S]*Is eight too many\?/);
    expect(h.nows.some((n) => n.helpers?.[0]?.state === "working")).toBe(true);
    expect(h.nows.at(-1)!.helpers).toEqual([{ id: "h1", card: "reader", title: "Reader", state: "done", line: "Eight connections are too many. Use four." }]);
    expect(JSON.stringify(h.seen.at(-1)!.messages)).toMatch(/helper that the person put on a card of the board, titled[^.]*Reader[\s\S]*Use four/);
    expect(r.status).toBe("done");
  });
  it("one that was put there at the very end still reports before the run ends", async () => {
    const h = reads(0, { 0: (x) => (x.main === 1 ? x.leave(put("h1")) : undefined) });
    await go(h);
    expect(h.helped).toHaveLength(1);
    expect(h.seen).toHaveLength(2);
  });
  it("only as many work at once as the person says; the rest wait their turn and all of them report", async () => {
    let busy = 0, most = 0;
    const h = reads(2, { 0: async (x) => { await x.leave({ id: "n1", atOnce: 2 }); for (const id of ["h1", "h2", "h3", "h4", "h5"]) await x.leave(put(id)); } });
    h.helper = async () => { most = Math.max(most, ++busy); await wait(15); busy--; return "Fine."; };
    const { conversation } = await go(h);
    expect(most).toBe(2);
    expect(h.helped).toHaveLength(5);
    expect(h.nows.some((n) => n.helpers?.some((x) => x.state === "waiting"))).toBe(true);
    expect(h.nows.at(-1)!.helpers!.map((x) => x.state)).toEqual(Array(5).fill("done"));
    expect(conversation.tune).toEqual({ atOnce: 2 });
    expect(h.nows.at(-1)!.atOnce).toBe(2);
  });
  it("one that waits can be sent away, and stopping the run stops the rest", async () => {
    const stop = new AbortController();
    const h = reads(6, { 0: async (x) => { await x.leave({ id: "n1", atOnce: 1 }); await x.leave(put("h1")); await x.leave(put("h2")); await x.leave(put("h3")); }, 2: (x) => x.leave({ id: "a1", away: "h2" }), 4: () => stop.abort() });
    h.helper = async () => { await wait(300); return "Late."; };
    const { run: r } = await go(h, {}, { signal: stop.signal });
    expect(r.status).toBe("stopped");
    expect(h.helped).toHaveLength(1);
    expect(h.nows.at(-1)!.helpers!.map((x) => [x.id, x.state])).toEqual([["h1", "stopped"], ["h3", "stopped"]]);
  });
  it("says why when there is nothing to look things up with", async () => {
    const h = reads(1, { 0: (x) => x.leave(put("h1")) });
    h.actions = [action("notes.create.v1", "local")];
    await runTurn(h, { text: "Move the orders", options: live() });
    expect(h.helped).toHaveLength(0);
    expect(h.nows.at(-1)!.helpers![0]).toMatchObject({ state: "failed", line: expect.stringMatching(/look things up/) });
  });
});

describe("agent.run.tune.v1", () => {
  const seeded = () => { const kv = new Map<string, unknown>(); kv.set("run:run_1", run({ steps: [step({ toolUseId: "h1", subRunId: "run_child" })], tune: { heard: [], helpers: [{ id: "h1", card: "reader", title: "Reader" }] } })); return kv; };
  it("leaves the ask for the run once, and stops a helper at work itself", async () => {
    const kv = seeded(), { ctx } = fakeCtx(() => [], ON, kv);
    expect(await worker["agent.run.tune.v1"]({ task: "run_1", id: "x", compactAt: 60 }, ctx as never)).toMatchObject({ taken: true, id: "x" });
    await worker["agent.run.tune.v1"]({ task: "run_1", id: "x", compactAt: 60 }, ctx as never);
    expect((kv.get("tune:run_1") as { asks: unknown[] }).asks).toHaveLength(1);
    await worker["agent.run.tune.v1"]({ task: "run_1", away: "h1" }, ctx as never);
    expect(kv.get("stop:run_child")).toBeTruthy();
  });
  it("is the person's and Canvas's, and only with the lab on, for a run that is going", async () => {
    const kv = seeded(), as = (actor: unknown, on = ON) => { const { ctx } = fakeCtx(() => [], on, kv); return { ...ctx, actor } as never; };
    await expect(worker["agent.run.tune.v1"]({ task: "run_1", compact: true }, as({ kind: "app", appId: "dev.other" }))).rejects.toMatchObject({ code: "denied" });
    await expect(worker["agent.run.tune.v1"]({ task: "run_1", compact: true }, as({ kind: "agent" }))).rejects.toMatchObject({ code: "denied" });
    expect(await worker["agent.run.tune.v1"]({ task: "run_1", compact: true }, as({ kind: "app", appId: "dev.mini.canvas" }))).toMatchObject({ taken: true });
    expect(await worker["agent.run.tune.v1"]({ task: "run_1", compact: true }, as({ kind: "user" }, { ...ON, labsLiveBoard: false }))).toEqual({ taken: false, reason: "off" });
    kv.set("run:run_1", run({ status: "done" }));
    expect(await worker["agent.run.tune.v1"]({ task: "run_1", compact: true }, as({ kind: "user" }))).toMatchObject({ taken: false, reason: "already_finished" });
    await expect(worker["agent.run.tune.v1"]({ task: "run_1" }, as({ kind: "user" }))).rejects.toMatchObject({ code: "invalid_input" });
  });
});
