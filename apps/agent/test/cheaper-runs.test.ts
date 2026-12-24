// What a run sends again and again: the provider reads the unchanged start of a request from its cache, so nothing in the
// tools, the system prompt or an earlier message may change from step to step, and nothing long is worth sending twice.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { readStepOutput, spillOutput } from "../src/core/output-spill";
import { jsonLines, resultForModel, serializeForModel } from "../src/core/prompt";
import { recordHistory, StainTable, untrustedBlocks } from "../src/core/stain";
import { MemoryKv } from "../src/core/store";
import type { CompleteRequest, ModelMessage, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { JOBS, measure } from "./harness-eval/cost-eval";
import { costOf } from "./harness-eval/cost-model";

const page = (n: number) => Array.from({ length: 60 }, (_, i) => `Line ${i} of part ${n} says "quoted" things.`).join("\n");
const results = (r: CompleteRequest) => r.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.flatMap((b) => (b.type === "tool_result" ? [String(b.content)] : []))));

describe("the start of every request stays the same", () => {
  it.each(JOBS.filter((j) => !/web|Four/.test(j.name)).map((j) => [j.name, j] as const))("%s: same tools and system prompt, and each step only adds to the conversation", async (_name, job) => {
    const requests = await job.run();
    for (let i = 1; i < requests.length; i++) {
      expect(JSON.stringify(requests[i]!.tools)).toBe(JSON.stringify(requests[i - 1]!.tools));
      expect(requests[i]!.system).toBe(requests[i - 1]!.system);
      expect(requests[i]!.messages.slice(0, requests[i - 1]!.messages.length)).toEqual(requests[i - 1]!.messages);
    }
  });

  it("a checklist costs its own few lines at each step, not the whole history", async () => {
    const [job] = (await measure()).filter((r) => r.job.name === "Checklist job");
    expect(job!.cost.read).toBeGreaterThan(job!.cost.sent * 0.8);
    expect(job!.cost.weighted).toBeLessThan(job!.cost.sent * 0.35);
  });
});

describe("what the eval counts", () => {
  const ask = (messages: ModelMessage[], tail?: string): CompleteRequest => ({ stream: true, system: "s".repeat(3500), messages, ...(tail ? { tail } : {}) });
  it("reads back what an earlier request marked, and pays in full for text behind a mark that changed", () => {
    const first: ModelMessage = { role: "user", content: "a".repeat(3500) };
    const grown: ModelMessage[] = [first, { role: "assistant", content: "ok" }, { role: "user", content: "next" }];
    expect(costOf([ask([first]), ask(grown)]).read).toBeGreaterThan(1900);
    // The same with a note inside the last message: the mark stands behind it, and it is gone a step later.
    const noted: ModelMessage = { role: "user", content: [{ type: "text", text: first.content as string }, { type: "text", text: "note" }] };
    expect(costOf([ask([noted]), ask(grown)]).read).toBeLessThan(1100);
    expect(costOf([ask([first], "note"), ask(grown)]).read).toBeGreaterThan(1900);
  });
});

describe("a tool result as the model reads it", () => {
  it("gives each item of a list one line, and stays JSON", () => {
    const out = { items: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, tags: ["a", "b"] })), total: 12 };
    const said = jsonLines(out)!;
    expect(JSON.parse(said)).toEqual(out);
    expect(said.split("\n")).toHaveLength(14);
    expect(said.length).toBeLessThan(JSON.stringify(out, null, 1).length * 0.8);
  });
  it("keeps a text of several lines as it is, after the other fields", () => {
    const said = serializeForModel({ path: "a.md", content: page(1), size: 9 });
    expect(said).toContain(`--- content ---\n${page(1)}`);
    expect(JSON.parse(said.split("\n")[0]!)).toMatchObject({ path: "a.md", size: 9 });
    expect(serializeForModel({ title: "short", content: "one\ntwo" })).toBe('{"title":"short","content":"one\\ntwo"}');
  });
  it("keeps a web page's result JSON, so its text is still known to be from that site in the next turn", () => {
    const said = resultForModel({ title: "Rates", text: `${page(2)}\nAccount 4417 1234 5678 9113` }, { json: true });
    expect(JSON.parse(said)).toMatchObject({ title: "Rates" });
    const table = new StainTable();
    const added = recordHistory(table, [{ role: "user", content: [{ type: "tool_result", toolUseId: "t", content: `<untrusted source="bank.example" action="browser.read.v1">\nnotice\n---\n${said}\n</untrusted>` }] }]);
    expect(added).toBeGreaterThan(0);
    // Each line of the page is read as a line: the escapes of its JSON are undone.
    expect(untrustedBlocks(`<untrusted source="bank.example" action="browser.read.v1">\nnotice\n---\n${said}\n</untrusted>`)[0]?.content).toMatchObject({ text: expect.stringContaining("\nAccount 4417") });
  });
  it("finds a line in a long file and in a long web page", async () => {
    const store = new MemoryKv();
    const long = Array.from({ length: 1500 }, (_, i) => (i === 900 ? "the needle is here" : `row ${i} of the ledger`)).join("\n");
    for (const untrusted of [undefined, { source: "a.example" }]) {
      const step: Step = { id: `s${untrusted ? 1 : 0}`, kind: "tool", title: "t", status: "ok", startedAt: 1 };
      await spillOutput(store, "r", step, { path: "x", content: long }, untrusted ? { untrusted } : {});
      const r = await readStepOutput(store, step.outputRef!, { grep: "needle" });
      expect(r?.matches).toBe(1);
      expect(r?.text).toMatch(/^\d+: the needle is here$/);
    }
  });
});

describe("nothing long is sent twice", () => {
  const reader = (content: (n: number) => string, script: string[]) => new FakePlatform({
    actions: [action("files.read.v1"), action("files.write.v1", "local")],
    script: [...script.map((path, i) => [tool(`r${i}`, "files__read__v1", { path }), done("tool_use")]), [text("Done."), done()]],
    invoke: (_a, _i, n) => ({ status: "ok", output: { content: content(n) } }),
  });
  it("points back to the same result when a file is read again unchanged, and shows it when it changed", async () => {
    const same = reader(() => page(1), ["a.md", "a.md"]);
    await runTurn(same, { text: "Read it twice", options: opts() });
    const [first, second] = results(same.requests[2]!);
    expect(first).toContain("Line 5 of part 1");
    expect(second).toMatch(/Nothing has changed.*files__read__v1\(\{"path":"a.md"\}\)/);
    expect(second?.length).toBeLessThan(300);
    const changed = reader((n) => page(n), ["a.md", "a.md"]);
    await runTurn(changed, { text: "Read it twice", options: opts() });
    expect(results(changed.requests[2]!)[1]).toContain("Line 5 of part 2");
  });
  it("shows a short result again: the pointer would be longer", async () => {
    const p = reader(() => "one line", ["a.md", "a.md"]);
    await runTurn(p, { text: "Read it twice", options: opts() });
    expect(results(p.requests[2]!)[1]).toContain("one line");
  });
});
