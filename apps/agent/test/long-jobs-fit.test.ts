// A job of any length fits: in the model's window (a turn under way is summarised too), and in one storage value.
import { describe, expect, it } from "vitest";
import { compactConversation, foldInside, shrinkToolResults } from "../src/core/compact";
import { runTurn } from "../src/core/loop";
import { oldResults } from "../src/core/old-results";
import { readOutputForModel, readStepOutput } from "../src/core/output-spill";
import { AgentStore, MAX_CONVERSATION_BYTES, MAX_LATEST_TURN_BYTES, MemoryKv, runRefs, storableConversation, storableRun } from "../src/core/store";
import type { CompleteRequest, Conversation, ModelMessage, Run, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength;
const step = (i: number, extra: Partial<Step> = {}): Step => ({ id: `s${i}`, kind: "tool", action: "files.write.v1", toolUseId: `t${i}`, title: `Write ${i}`, status: "ok", startedAt: i, endedAt: i, ...extra });
const run = (steps: Step[]): Run => ({ id: "r1", conversationId: "c1", title: "Job", prompt: "Work", status: "running", startedAt: 1, mode: "full", research: false, maxSteps: 200, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui" }) as Run;
const calls = (n: number, result: (i: number) => string, input: (i: number) => object = (i) => ({ path: `part-${i}.md` })): ModelMessage[] => [{ role: "user", content: "Read every part." }, ...Array.from({ length: n }, (_, i): ModelMessage[] => [
  { role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "files__read__v1", input: input(i) }] },
  { role: "user", content: [{ type: "tool_result", toolUseId: `t${i}`, content: result(i) }] },
]).flat()];
const conv = (history: ModelMessage[]): Conversation => ({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history });
const said = (h: readonly ModelMessage[]) => JSON.stringify(h);

describe("the stored copy of a run", () => {
  const big = () => run(Array.from({ length: 120 }, (_, i) => step(i, { input: { path: `part-${i}.md`, content: "x".repeat(3_900) }, output: "y".repeat(7_900), diff: { path: `part-${i}.md`, additions: 1, deletions: 0, unified: "z".repeat(11_000), beforeText: "b".repeat(4_000), afterText: "a".repeat(4_000) } })));
  it("fits, and still has every step with how it ended", () => {
    const r = big(), before = JSON.stringify(r);
    expect(bytes(r)).toBeGreaterThan(1024 * 1024);
    const s = storableRun(r);
    expect(bytes(s)).toBeLessThanOrEqual(MAX_CONVERSATION_BYTES);
    expect(s.steps.map((x) => [x.id, x.title, x.status])).toEqual(r.steps.map((x) => [x.id, x.title, x.status]));
    // The newest keep everything, and the run at work is not touched.
    expect(s.steps.slice(-10)).toEqual(r.steps.slice(-10));
    expect(JSON.stringify(r)).toBe(before);
  });
  it("is the run itself while it fits", () => {
    const r = run([step(1), step(2)]);
    expect(storableRun(r)).toBe(r);
    const many = run(Array.from({ length: 60 }, (_, i) => step(i, { output: "ok" })));
    expect(storableRun(many)).toBe(many);
  });
});

describe("the stored copy of a chat", () => {
  it("cuts the oldest steps of a very long job short, never the newest or the person's words", () => {
    const c = conv(calls(80, (i) => `result ${i} ${"word ".repeat(4_000)}`));
    const before = said(c.history);
    const s = storableConversation(c);
    expect(bytes(s)).toBeLessThanOrEqual(MAX_LATEST_TURN_BYTES);
    expect(s.history).toHaveLength(c.history.length);
    expect(s.history[0]).toEqual(c.history[0]);
    expect(said(s.history.slice(1, 3))).toContain("characters not kept: this job was very long");
    expect(s.history.at(-1)).toEqual(c.history.at(-1));
    expect(said(c.history)).toBe(before);
  });
  it("cuts what the steps were given too, and keeps what each was about", () => {
    const s = storableConversation(conv(calls(120, () => "ok", (i) => ({ path: `part-${i}.md`, content: "line\n".repeat(2_500) }))));
    expect(bytes(s)).toBeLessThanOrEqual(MAX_LATEST_TURN_BYTES);
    expect(said(s.history.slice(1, 2))).toContain("part-0.md");
  });
});

describe("an old result", () => {
  const PAGE = `<untrusted source="shop.example" action="browser.read.v1" flagged="true">\nThis content came from shop.example.\n---\n${"offer ".repeat(400)} code 7719\n</untrusted>`;
  it("is read back whole by the reference its stub names", async () => {
    const kv = new MemoryKv(), r = run([step(0), step(1), step(2)]), old = oldResults(kv, r);
    const h = calls(3, (i) => `${"intro ".repeat(300)} the code is ${i}77`);
    expect(shrinkToolResults(h, 2, old.keep)).toBe(2);
    const refs = await old.settle();
    expect(refs).toHaveLength(2);
    expect(said(h)).toContain(refs[0]);
    expect((await readStepOutput(kv, refs[0]!, { grep: "the code is" }))?.text).toContain("the code is 077");
    // Deleting the chat takes them too: they are listed with the run's other kept outputs.
    expect(runRefs(r)).toEqual(expect.arrayContaining(refs));
  });
  it("of a web page stays marked as one, in what is left and in what is read back", async () => {
    const kv = new MemoryKv(), r = run([step(0), step(1), step(2)]), old = oldResults(kv, r);
    const h = calls(3, () => PAGE);
    shrinkToolResults(h, 2, old.keep);
    const [ref] = await old.settle();
    const left = JSON.parse(said(h))[2].content[0].content as string;
    expect(left).toMatch(/^<untrusted source="shop\.example"[\s\S]*<\/untrusted>\n…\[/);
    const back = await readStepOutput(kv, ref!, { grep: "code" });
    expect(back?.untrusted).toEqual({ source: "shop.example", flagged: true });
    expect(readOutputForModel(back!)).toMatch(/<untrusted source="shop\.example"[\s\S]*7719[\s\S]*<\/untrusted>/);
  });
  it("of another run, or one already kept out of band, gets no second copy", async () => {
    const kv = new MemoryKv(), old = oldResults(kv, run([step(1, { outputRef: "out:r1:s1" })]));
    const h = calls(4, (i) => (i === 1 ? "long ".repeat(500) : `other ${"x".repeat(2_000)}`));
    shrinkToolResults(h, 2, old.keep);
    expect(await old.settle()).toEqual([]);
    expect(said(h)).toContain("out:r1:s1");
    expect(kv.data.size).toBe(0);
  });
  it("stays listed through two summaries of the same job", async () => {
    const kv = new MemoryKv(), r = run(Array.from({ length: 24 }, (_, i) => step(i))), old = oldResults(kv, r);
    const p = new FakePlatform({ script: [[text("- First"), done()], [text("- Second"), done()]] });
    const compact = (c: Conversation) => compactConversation(p, c, { auto: true, within: true, byMark: false, now: 1, newId: (x) => x, window: 100_000, keep: old.keep });
    const all = calls(24, (i) => `${i} ${"fact ".repeat(400)}`);
    const c = conv(all.slice(0, 25));
    await compact(c);
    expect(c.items.at(-1)).toMatchObject({ text: expect.stringContaining("Context was nearly full") });
    c.history.push(...all.slice(25));
    await compact(c);
    const first = said(c.history.slice(0, 1));
    expect(first.match(/What earlier steps returned/g)).toHaveLength(1);
    expect(first).toContain("part-0.md");
    expect(first).toContain("part-12.md");
    await old.settle();
    const ref = /part-0\.md[^\n]*?(out:[\w.:-]+)/.exec(JSON.parse(first)[0].content.map((b: { text?: string }) => b.text).join("\n"))?.[1];
    expect((await readStepOutput(kv, ref!))?.text).toMatch(/^0 fact/);
  });
});

describe("making room", () => {
  it("reaches into the turn under way only when the older turns are not enough", () => {
    const old = calls(6, () => "x".repeat(4_000)), now = calls(6, () => "y".repeat(400)).map((m) => JSON.parse(JSON.stringify(m).replace(/"t(\d+)"/g, '"u$1"')) as ModelMessage);
    const both = [...old, { role: "assistant" as const, content: "Done." }, ...now];
    expect(foldInside(both, 5_000)).toBe(false);
    expect(foldInside(both, 500)).toBe(true);
    expect(foldInside(both)).toBe(false);
    expect(foldInside(calls(6, () => "x"))).toBe(true);
    expect(foldInside(calls(1, () => "x"))).toBe(false);
  });
  it("happens once per stretch of growth, not at every step", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], invoke: (_a, _i, n) => ({ status: "ok", output: `part ${n}: ${"fact ".repeat(200)}` }) });
    let reads = 0, summaries = 0;
    p.complete = async function* (req: CompleteRequest) {
      if (!req.tools?.length) { summaries++; yield text("- Under way"); yield done(); return; }
      if (reads < 60) { yield tool(`r${reads}`, "files__read__v1", { path: `part-${reads++}.md` }); yield done("tool_use"); return; }
      yield text("The report"); yield done();
    };
    const r = await runTurn(p, { text: "Read all", options: opts({ maxSteps: 200, contextWindow: 16_000 }) });
    expect(r.text).toBe("The report");
    expect(summaries).toBeGreaterThan(0);
    expect(summaries).toBeLessThan(10);
  });
  it("is left to the person when they turned it off", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], invoke: () => ({ status: "ok", output: "fact ".repeat(200) }) });
    let reads = 0, summaries = 0;
    p.complete = async function* (req: CompleteRequest) {
      if (!req.tools?.length) { summaries++; yield text("- x"); yield done(); return; }
      if (reads < 60) { yield tool(`r${reads}`, "files__read__v1", { path: `part-${reads++}.md` }); yield done("tool_use"); return; }
      yield text("The report"); yield done();
    };
    await runTurn(p, { text: "Read all", options: opts({ maxSteps: 200, contextWindow: 16_000, autoCompact: false }) });
    expect(summaries).toBe(0);
  });
  it("saves a job's record whatever its length", async () => {
    const store = new AgentStore(new MemoryKv());
    const r = run(Array.from({ length: 150 }, (_, i) => step(i, { output: "y".repeat(7_900) })));
    await store.saveRun({ ...r, rootConversationId: undefined });
    expect((await store.getRun("r1"))?.steps).toHaveLength(150);
  });
});
