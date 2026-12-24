// What a run sends again and again: the provider reads the unchanged start of a request from its cache, so nothing in the
// tools, the system prompt or an earlier message may change from step to step, and nothing long is worth sending twice.
import { describe, expect, it } from "vitest";
import { askedFor, findAll } from "../src/core/find-tools";
import { runTurn } from "../src/core/loop";
import { readStepOutput, spillOutput } from "../src/core/output-spill";
import { jsonLines, resultForModel, serializeForModel } from "../src/core/prompt";
import { recordHistory, StainTable, untrustedBlocks } from "../src/core/stain";
import { AgentStore, MemoryKv } from "../src/core/store";
import { shrinkToolResults } from "../src/core/compact";
import { comesWith } from "../src/core/virtual";
import type { CompleteRequest, ModelMessage, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { JOBS, measure, realActions } from "./harness-eval/cost-eval";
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
  it("keeps the words that came with loaded tools when old results are cut", () => {
    const old = (tools?: string[]): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: "t", content: "How to use it. ".repeat(100), ...(tools ? { tools } : {}) }] });
    const history = [old(["files__read__v1"]), old(), ...Array.from({ length: 4 }, (): ModelMessage => ({ role: "assistant", content: "ok" }))];
    expect(shrinkToolResults(history)).toBe(1);
    expect(history[0]).toEqual(old(["files__read__v1"]));
  });

  it("shows a short result again: the pointer would be longer", async () => {
    const p = reader(() => "one line", ["a.md", "a.md"]);
    await runTurn(p, { text: "Read it twice", options: opts() });
    expect(results(p.requests[2]!)[1]).toContain("one line");
  });
});

describe("tools loaded on the way", () => {
  const MANY = realActions();
  /** One reply per request, and what each request looked like. */
  const run = async (replies: ReturnType<typeof tool>[][]) => {
    const p = new FakePlatform({ actions: MANY, script: [...replies.map((r) => [...r, done("tool_use")]), [text("Done."), done()]] });
    await runTurn(p, { text: "go", options: opts() });
    return { p };
  };

  it("says the whole list of what may be loaded, the same at every step, and which result loaded what", async () => {
    const { p } = await run([[tool("t1", "find_tools", { queries: ["read a note", "open a web page"] })]]);
    const [first, second] = p.requests;
    expect(first!.laterTools!.length).toBeGreaterThan(500);
    expect(second!.laterTools).toEqual(first!.laterTools);
    const loaded = second!.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.flatMap((b) => (b.type === "tool_result" ? b.tools ?? [] : []))));
    expect(loaded).toEqual(expect.arrayContaining(["notes__get__v1", "browser__open__v1"]));
    const before = new Set(first!.tools!.map((t) => t.name));
    expect(second!.tools!.map((t) => t.name).filter((n) => !before.has(n)).sort()).toEqual([...loaded].sort());
  });

  it("explains a kind of tool where it is loaded, once, and not in the system prompt", async () => {
    const { p } = await run([[tool("t1", "find_tools", { queries: ["open a web page"] })], [tool("t2", "find_tools", { queries: ["take a screenshot"] })], [tool("t3", "find_tools", { queries: ["git status"] })]]);
    const all = p.requests.at(-1)!;
    expect(new Set(p.requests.map((r) => r.system)).size).toBe(1);
    expect(all.system).not.toContain("Browsing:");
    expect(all.system).toContain("Platform tools holds Mini's own abilities");
    const [web, shot, git] = results(all);
    expect(web).toContain("Browsing:");
    expect(web).toContain("never ask for a password");
    expect(shot).not.toContain("Browsing:");
    expect(git).toContain("- Git: See what changed");
  });

  it("brings what follows a helper that goes on by itself with its own result, and keeps it in the next message", async () => {
    const names = (r: CompleteRequest) => r.tools!.map((t) => t.name), helpers = ["agent_status", "agent_cancel", "agent_send", "agent_wait"];
    const p = Object.assign(new FakePlatform({ actions: MANY }), { asyncChildren: true }), own: CompleteRequest[] = [];
    p.complete = async function* (req) {
      if (JSON.stringify(req.messages[0]).includes("read one page")) { yield text("Read."); yield done(); return; }
      own.push(structuredClone(req));
      if (own.length === 1) { yield tool("d", "delegate", { task: "read one page", mode: "async" }); yield done("tool_use"); }
      else { yield text("Done."); yield done(); }
    };
    const { conversation } = await runTurn(p, { text: "go", options: opts() });
    const turn = own.length;
    await runTurn(p, { text: "and now", conversationId: conversation.id, options: opts() });
    const [first, second] = own;
    for (const later of helpers) expect(names(first!)).not.toContain(later);
    expect(first!.laterTools!.map((t) => t.name)).toEqual(expect.arrayContaining(helpers));
    expect(second!.laterTools).toEqual(first!.laterTools);
    expect(second!.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.flatMap((b) => (b.type === "tool_result" ? b.tools ?? [] : []))))).toEqual(helpers);
    expect(names(second!)).toEqual(expect.arrayContaining(helpers));
    expect(own[turn]!.tools).toEqual(second!.tools);
    // A helper that is waited for has reported by then.
    expect(comesWith("delegate", { task: "x" })).toEqual([]);
  });

  it("keeps the first request of every chat small", async () => {
    const { p } = await run([]);
    const [first] = p.requests, tools = first!.tools!.reduce((n, t) => n + JSON.stringify(t).length, 0);
    // Half of what a usual job costs is this text, sent with every step of every chat. More of it? Load it with the thing that
    // needs it (`toolGuides`, `comesWith`, `find_tools`), or say it shorter; raise a figure only for what every chat needs.
    expect(tools).toBeLessThan(17_500);
    expect(first!.system!.length).toBeLessThan(5_000);
  });

  it("takes one search or several, and gives every one its best tool", () => {
    expect(askedFor({ query: " read a note " })).toEqual(["read a note"]);
    expect(askedFor({ queries: ["a b", "a b", 3, ""] })).toEqual(["a b"]);
    expect(askedFor("no")).toEqual([]);
    const ids = findAll(MANY, ["read a note", "read a file", "put an event in the calendar", "set a reminder", "add an expense", "git status"]).map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(["notes.get.v1", "files.read.v1", "schedule.event.create.v1", "platform.reminder.set.v1", "spending.add.v1", "platform.git.status.v1"]));
    expect(ids.length).toBeLessThanOrEqual(12);
  });

  it("has them in the next message too, with their words in the system prompt once the history lost them", async () => {
    const p = new FakePlatform({ actions: MANY, script: [[tool("t1", "find_tools", { queries: ["open a web page"] }), done("tool_use")], [text("Found."), done()], [text("Again."), done()], [text("Third."), done()]] });
    const { conversation } = await runTurn(p, { text: "go", options: opts() });
    await runTurn(p, { text: "and now", conversationId: conversation.id, options: opts() });
    expect(p.requests[2]!.tools).toEqual(p.requests[1]!.tools);
    expect(p.requests[2]!.system).toBe(p.requests[1]!.system);
    const history: ModelMessage[] = [{ role: "user", content: "hi" }, { role: "assistant", content: [{ type: "tool_use", id: "x", name: "browser__open__v1", input: {} }] }, { role: "user", content: [{ type: "tool_result", toolUseId: "x", content: "ok" }] }, { role: "assistant", content: "ok" }];
    const store = new AgentStore(p.store);
    const conv = await store.getConversation(conversation.id);
    await store.saveConversation({ ...conv!, history });
    await runTurn(p, { text: "third", conversationId: conversation.id, options: opts() });
    expect(p.requests[3]!.system).toContain("Browsing:");
  });
});
