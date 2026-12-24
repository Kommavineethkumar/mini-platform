// What fills a chat's memory (core/context-fill.ts) and where its tokens were wasted (core/session-waste.ts).
import { describe, expect, it } from "vitest";
import { estimateTokens } from "../src/core/compact";
import { KEEP_NEWEST, biggestPieces, makeRoom, piecesOf, shortenResults } from "../src/core/context-fill";
import { WASTE, sessionWaste, type Waste, type WasteInput } from "../src/core/session-waste";
import type { ContentBlock, Conversation, ModelMessage, Run, Step, Usage } from "../src/core/types";

const M = "claude-sonnet-5-5";
let n = 0;
const MIN = 60_000;
const call = (tokens: Usage, at = ++n * 1000, o: Partial<Step> = {}): Step => ({ id: `m${++n}`, kind: "model", action: M, title: "Model", status: "ok", startedAt: at, endedAt: at + 500, tokens, ...o });
const act = (title: string, status: Step["status"] = "ok", o: Partial<Step> = {}): Step => ({ id: `t${++n}`, kind: "tool", action: "notes.list.v1", title, status, startedAt: n, ...o });
const run = (steps: Step[], o: Partial<Run> = {}): Run => {
  const tokens = steps.reduce((u, s) => ({ inputTokens: u.inputTokens + (s.tokens?.inputTokens ?? 0), outputTokens: u.outputTokens + (s.tokens?.outputTokens ?? 0) }), { inputTokens: 0, outputTokens: 0 });
  return { id: `r${++n}`, conversationId: "c", title: "T", prompt: "p", status: "done", startedAt: 0, mode: "full", research: false, maxSteps: 25, model: M, steps, tokens, segments: [], grantsUsed: [], sources: [], origin: "ui", ...o } as Run;
};
/** A run that only makes the chat big enough to look at. */
const bulk = () => run([call({ inputTokens: 100_000, outputTokens: 1000 })]);
const ask = (t: string): ModelMessage => ({ role: "user", content: t });
const use = (id: string, input: unknown = {}, name = "browser_read__v1"): ModelMessage => ({ role: "assistant", content: [{ type: "tool_use", id, name, input }] });
const res = (id: string, content: string): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: id, content }] });
const newest = [ask("next"), use("z"), res("z", "ok"), { role: "assistant", content: "Done." } as ModelMessage];
const page = (tokens: number, c = "x") => c.repeat(Math.ceil(tokens * 3.5));
const resultOf = (h: ModelMessage[], id: string) => h.flatMap((m) => (typeof m.content === "string" ? [] : m.content)).find((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result" && b.toolUseId === id)?.content;
const look = (o: Partial<WasteInput> & { history?: ModelMessage[]; context?: Conversation["context"] }) => sessionWaste({ conv: { history: o.history ?? [], context: o.context }, runs: o.runs ?? [bulk()], ...o });
const only = (o: Parameters<typeof look>[0], kind: Waste["kind"]) => look(o)?.found.find((w) => w.kind === kind);

describe("what fills the memory", () => {
  const history = () => [ask("q"), use("a", { url: "https://a.example/x" }), res("a", page(3000)), use("b"), res("b", page(900)), use("s"), res("s", "small"), ...newest];

  it("lists the largest results with what they were asked, and leaves small ones out", () => {
    const top = biggestPieces(history());
    expect(top.map((p) => p.id)).toEqual(["a", "b"]);
    expect(top[0]).toMatchObject({ tool: "browser_read__v1", input: { url: "https://a.example/x" }, old: true });
    expect(top[0].tokens).toBeGreaterThanOrEqual(3000);
  });

  it("shortens only the named old results, keeping their start and the call they answer", () => {
    const h = history(), before = estimateTokens(h);
    const saved = shortenResults(h, new Set(["a"]));
    expect(saved).toBeGreaterThan(2500);
    expect(Math.abs(before - estimateTokens(h) - saved)).toBeLessThanOrEqual(2);
    expect(resultOf(h, "a")).toMatch(/^x{600}\n…\[\d+ characters left out by the person/);
    expect(resultOf(h, "b")).toBe(page(900));
    expect(shortenResults(h, new Set(["a"]))).toBe(0);
  });

  it("never touches the newest messages", () => {
    const h = [ask("q"), use("a"), res("a", page(3000)), { role: "assistant", content: "Read it." } as ModelMessage];
    expect(h.length).toBe(KEEP_NEWEST);
    expect(piecesOf(h)[0].old).toBe(false);
    expect(shortenResults(h, new Set(["a"]))).toBe(0);
  });

  it("closes words from a web page again, so what follows is not read as part of them", () => {
    const h = [ask("q"), use("a"), res("a", `<untrusted source="a.example" action="x">\n${page(3000)}\n</untrusted>`), ...newest];
    shortenResults(h, new Set(["a"]));
    expect(resultOf(h, "a")).toMatch(/\n<\/untrusted>\n…\[/);
  });

  it("takes a picture out and says so", () => {
    const h: ModelMessage[] = [ask("q"), use("a"), { role: "user", content: [{ type: "tool_result", toolUseId: "a", content: [{ type: "text", text: "A chart" }, { type: "image", mediaType: "image/png", data: "AAAA" } as never] }] }, ...newest];
    expect(shortenResults(h, new Set(["a"]))).toBeGreaterThan(1000);
    expect(resultOf(h, "a")).toBe("A chart\n[A picture was left out by the person to make room.]");
  });

  it("brings the meter with it", () => {
    const h = history();
    const conv = { id: "c", title: "t", createdAt: 1, updatedAt: 1, items: [], history: h, context: { used: 20_000, window: 100_000, at: 1, breakdown: { system: 5000, tools: 9000, memory: 0, pinned: 0, history: 500, toolResults: 3900 } } } as Conversation;
    const saved = makeRoom(conv, new Set(["a", "b"]), 5);
    expect(conv.context).toMatchObject({ used: 20_000 - saved, window: 100_000, estimated: true, at: 5, breakdown: { system: 5000, tools: 9000 } });
    expect(conv.context!.breakdown!.toolResults).toBeLessThan(600);
    expect(makeRoom(conv, new Set(["nothing"]), 6)).toBe(0);
    expect(conv.context!.at).toBe(5);
  });
});

describe("where tokens were wasted", () => {
  it("says nothing about a small chat, and that a large tidy one is fine", () => {
    expect(look({ runs: [run([call({ inputTokens: 5000, outputTokens: 100 })])] })).toBeUndefined();
    expect(look({})).toMatchObject({ tokens: 101_000, calls: 1, found: [] });
  });

  it("finds the same result kept more than once, and shortens all but the newest", () => {
    const same = page(1200);
    const history = [ask("q"), use("a", { url: "u", n: 1 }), res("a", same), use("b", { n: 1, url: "u" }), res("b", same), use("c", { url: "u", n: 1 }), res("c", same), ...newest];
    const w = only({ history, runs: [run([call({ inputTokens: 100_000, outputTokens: 10 }), act("Read page · u", "ok", { toolUseId: "a" }), act("Read page · u", "ok", { toolUseId: "b" })])] }, "repeats");
    expect(w).toMatchObject({ count: 2, basis: "estimated", step: "Read page · u", fix: { kind: "shorten", ids: ["a", "b"] } });
    // The same call with another answer is news, not a copy.
    const changed = [ask("q"), use("a"), res("a", page(3000)), use("b"), res("b", page(3000, "y")), ...newest];
    expect(only({ history: changed }, "repeats")).toBeUndefined();
  });

  it("knows a long result read twice though each copy names its own place", () => {
    const long = (r: string) => `[Shortened: read_output({ ref: "out:${r}:step_1" })]\n${page(4000)}`;
    expect(only({ history: [ask("q"), use("a"), res("a", long("r1")), use("b"), res("b", long("r2")), ...newest] }, "repeats")?.count).toBe(1);
  });

  it("finds old results that go out again with every message, not counting a copy twice", () => {
    const history = [ask("q"), use("a"), res("a", page(6000)), use("b"), res("b", page(5000, "y")), use("d"), res("d", page(5000, "y")), ...newest];
    const r = look({ history, context: { used: 40_000, window: 200_000, at: 1 } })!;
    const old = r.found.find((w) => w.kind === "old_results")!;
    expect(old).toMatchObject({ count: 2, of: "memory", fix: { kind: "shorten", ids: ["a", "d"] } });
    expect(old.share).toBeCloseTo(11_000 / 40_000, 1);
    expect(r.found.find((w) => w.kind === "repeats")?.fix).toEqual({ kind: "shorten", ids: ["b"] });
  });

  describe("the chat read again at full price", () => {
    const warm = (at: number) => call({ inputTokens: 50_000, cachedInputTokens: 48_000, outputTokens: 100 }, at);
    const coldCall = (at: number, o: Partial<Step> = {}) => call({ inputTokens: 52_000, cachedInputTokens: 0, outputTokens: 100 }, at, o);

    it("measures it, and says when it came after a break", () => {
      const w = only({ runs: [run([warm(0), warm(MIN), coldCall(20 * MIN)])] }, "cold");
      expect(w).toMatchObject({ count: 1, breaks: 1, switches: 0, tokens: 50_000, basis: "measured" });
      expect(w!.usd).toBeGreaterThan(0);
      expect(w!.fix).toBeUndefined(); // nothing large is left to summarize
    });

    it("says when the model was changed", () => {
      expect(only({ runs: [run([warm(0), coldCall(MIN, { action: "claude-opus-5-5" })])] }, "cold")).toMatchObject({ breaks: 0, switches: 1 });
    });

    it("takes one drop with no reason for a summary, and several for a chat whose start keeps changing", () => {
      const steps = [warm(0), coldCall(MIN), warm(2 * MIN), coldCall(3 * MIN)];
      expect(only({ runs: [run(steps.slice(0, 2))] }, "cold")).toBeUndefined();
      expect(only({ runs: [run(steps)] }, "cold")).toMatchObject({ count: 2, breaks: 0, switches: 0 });
    });

    it("is quiet when the provider never reuses, after a summary, and for a first call", () => {
      expect(only({ runs: [run([coldCall(0), coldCall(20 * MIN)])] }, "cold")).toBeUndefined();
      expect(only({ runs: [run([warm(0), call({ inputTokens: 12_000, cachedInputTokens: 0, outputTokens: 1 }, MIN)])] }, "cold")).toBeUndefined();
    });
  });

  it("finds answers that failed, and tries that only failed", () => {
    const failed = run([call({ inputTokens: 30_000, outputTokens: 500 })], { status: "error" });
    expect(only({ runs: [bulk(), failed] }, "failed_answers")).toMatchObject({ count: 1, tokens: 30_500, fix: { kind: "run", runId: failed.id } });
    const turn = (s: Step["status"]) => [call({ inputTokens: 4000, outputTokens: 50 }), act("Open file · a.txt", s)];
    const tries = run([...turn("error"), ...turn("error"), ...turn("ok"), ...turn("error")]);
    expect(only({ runs: [bulk(), tries] }, "failed_steps")).toMatchObject({ count: 3, tokens: 3 * 4050, step: "Open file · a.txt" });
    // Two are not a pattern, and a call you said no to did not fail.
    expect(only({ runs: [bulk(), run([...turn("error"), ...turn("error"), ...turn("denied")])] }, "failed_steps")).toBeUndefined();
  });

  it("offers a summary when the words themselves are most of a large memory", () => {
    const o = { history: [ask("a"), { role: "assistant", content: "b" } as ModelMessage, ask("c")], context: { used: 80_000, at: 1, breakdown: { system: 5000, tools: 5000, memory: 0, pinned: 0, history: 60_000, toolResults: 10_000 } } };
    expect(only(o, "long_chat")).toMatchObject({ tokens: 60_000, fix: { kind: "summarize" } });
    expect(only({ ...o, context: { ...o.context, breakdown: { ...o.context.breakdown, history: 20_000 } } }, "long_chat")).toBeUndefined();
  });

  it("offers less effort only when there is less to go to", () => {
    const runs = [run(Array.from({ length: 4 }, () => call({ inputTokens: 9000, outputTokens: 2000, reasoningTokens: 1800 })))];
    expect(only({ runs, canLowerEffort: true }, "thinking")).toMatchObject({ tokens: 7200, count: 4, fix: { kind: "effort" } });
    expect(only({ runs }, "thinking")).toBeUndefined();
  });

  it("leaves outside agents' own memory and dry runs alone", () => {
    const cold = [call({ inputTokens: 50_000, cachedInputTokens: 48_000, outputTokens: 1 }, 0), call({ inputTokens: 52_000, cachedInputTokens: 0, outputTokens: 1 }, 20 * MIN)];
    expect(look({ runs: [run(cold, { provider: "acp_claude" })] })?.found).toEqual([]);
    expect(look({ runs: [run(cold, { dryRun: true })] })).toBeUndefined();
  });

  it("puts what can be fixed first", () => {
    const history = [ask("q"), use("a"), res("a", page(WASTE.oldTotal + 100)), ...newest];
    const cold = run([call({ inputTokens: 90_000, cachedInputTokens: 80_000, outputTokens: 1 }, 0), call({ inputTokens: 95_000, cachedInputTokens: 0, outputTokens: 1 }, 20 * MIN)]);
    expect(look({ history, runs: [cold] })!.found.map((w) => w.kind)).toEqual(["old_results", "cold"]);
  });
});
