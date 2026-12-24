// A plan before a big job (core/plan-first.ts) and the check of the result against it (core/plan-check.ts): the loop holds
// the run to both, whatever the model does.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { closeUnchecked, checkWords, parsePlanCheck, restOf } from "../src/core/plan-check";
import { changeKey, editedSteps, mayStart, planFirstFor } from "../src/core/plan-first";
import { findInterruptedRuns, OWNER_TIMEOUT_MS, resumeRun } from "../src/core/resume";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { CompleteRequest, PlanArtifact, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const ACTIONS = [action("notes.list.v1"), action("notes.create.v1", "local"), action("notes.update.v1", "local"), action("mail.send.v1", "external")];
const on = (o: Partial<RunOptions> = {}) => opts({ mode: "ask", interactionMode: "act", planFirst: true, typed: true, ...o });
const list = (n: number, extra: { status?: string } = {}) => tool("todo", "todo", { items: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, text: `Part ${i + 1}`, status: "pending", ...extra })) });
const change = (id: string, note = id) => tool(id, "notes__update__v1", { id: note, text: "x" });
const PLAN = { title: "One tidy notebook", steps: [{ text: "Read every note" }, { text: "Put the notes about one subject together" }] };
const submit = (o: object = PLAN) => tool("plan", "submit_plan", o);
const next = done("tool_use");
const names = (r: CompleteRequest | undefined) => (r?.tools ?? []).map((t) => t.name);
const result = (r: CompleteRequest | undefined, id: string) => {
  for (const m of r?.messages ?? []) if (Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result" && b.toolUseId === id) return b;
  return undefined;
};
const platform = (script: Script[], actions = ACTIONS) => new FakePlatform({ actions, script });
const draft = (o: Partial<PlanArtifact> = {}): PlanArtifact => ({ id: "p1", title: "One tidy notebook", summary: "", status: "draft", createdAt: 1, steps: ["Read", "Merge", "Delete the empty ones"].map((t, i) => ({ id: `s${i + 1}`, text: t, status: "pending" })), ...o });
const seed = async (p: FakePlatform, plan: PlanArtifact) => { await new AgentStore(p.store).saveConversation({ id: "c", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history: [], activePlan: plan }); };

describe("a small request goes straight ahead", () => {
  it("runs a few changes with no plan and no extra model call", async () => {
    const p = platform([[change("a"), change("b"), next], [text("Both changed."), done()]]);
    const r = await runTurn(p, { text: "fix two notes", options: on() });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.update.v1", "notes.update.v1"]);
    expect(p.requests).toHaveLength(2);
    expect(r.run.plan).toBeUndefined();
    expect(r.run.planning).toBeUndefined();
  });
  it("costs a small request little: a short rule and one tool, the same at every step", async () => {
    const size = async (planFirst: boolean) => {
      const p = platform([[change("a"), next], [text("Changed."), done()]]);
      await runTurn(p, { text: "fix a note", options: on({ planFirst }) });
      const each = p.requests.map((r) => r.system.length + JSON.stringify(r.tools).length);
      expect(each[0]).toBe(each[1]);
      return each[0]!;
    };
    const more = (await size(true)) - (await size(false));
    if (process.env.EVAL_REPORT) console.log(`plan before big jobs: ${more} more characters a step`);
    expect(more).toBeGreaterThan(0);
    expect(more).toBeLessThan(1800);
  });
  it("adds ten things to one list: many calls, one simple step", async () => {
    const p = platform([[...Array.from({ length: 10 }, (_, i) => tool(`c${i}`, "notes__create__v1", { text: `Item ${i}` })), next], [text("Added."), done()]]);
    await runTurn(p, { text: "add these ten", options: on() });
    expect(p.invocations).toHaveLength(10);
  });
  it("never asks for a plan when the job only looks, however long its list", async () => {
    const p = platform([[list(6), next], [tool("l", "notes__list__v1", {}), next], [text("Here is what I found."), done()], [text("Here is what I found."), done()]]);
    const r = await runTurn(p, { text: "compare my notes", options: on() });
    expect(r.run.planning).toBeUndefined();
    expect(r.run.plan).toBeUndefined();
  });
  it("lets the last change of a long job through: what is left is small", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, text: `Part ${i}`, status: i < 5 ? "done" : "in_progress" }));
    const p = platform([[tool("todo", "todo", { items }), next], [change("a"), next], [tool("todo2", "todo", { items: items.map((i) => ({ ...i, status: "done" })) }), next], [text("Saved."), done()]]);
    await runTurn(p, { text: "compare five places and save a note", options: on() });
    expect(p.invocations).toHaveLength(1);
  });
});

describe("a big job shows its plan and changes nothing", () => {
  it("offers submit_plan from the first step and ends the run once the plan is shown", async () => {
    const p = platform([[tool("l", "notes__list__v1", {}), next], [submit(), next]]);
    const r = await runTurn(p, { text: "tidy all my notes", options: on() });
    expect(names(p.requests[0])).toContain("submit_plan");
    expect(names(p.requests[0])).toEqual(names(p.requests[1])); // the same tools at each step, so the provider's cache holds
    expect(p.requests[0]?.system).toContain("Before a big job");
    expect(p.requests).toHaveLength(2);
    expect(r.run).toMatchObject({ status: "done", reason: "plan_ready", interactionMode: "act", mode: "ask", plan: { title: "One tidy notebook", status: "draft" } });
    expect(r.conversation.activePlan?.status).toBe("draft");
    expect(r.text).toContain("Nothing changes until you start it");
    expect(p.events.some((e) => e.type === "island" && e.state === "needs" && /plan ready/.test(e.text))).toBe(true);
  });
  it("holds the first change when the checklist is long, and the host is only asked to look from then on", async () => {
    const p = platform([
      [list(5), next],
      [change("a"), change("b"), next],
      (req) => { expect(result(req, "a")).toMatchObject({ isError: true }); expect(String(result(req, "a")?.content)).toContain("sees a plan first"); return [tool("l", "notes__list__v1", {}), next]; },
      [change("c"), submit(), next],
    ]);
    const r = await runTurn(p, { text: "tidy all my notes", options: on() });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.list.v1"]);
    expect(p.modes).toEqual(["read"]);
    expect(r.run).toMatchObject({ mode: "ask", planning: { why: "list" }, plan: { status: "draft" } });
    expect(r.run.segments.filter((s) => s.type === "notice")).toHaveLength(1);
  });
  it("holds a whole batch that changes many different things", async () => {
    const p = platform([[...Array.from({ length: 9 }, (_, i) => change(`c${i}`)), next], [submit(), next]]);
    const r = await runTurn(p, { text: "rename them all", options: on() });
    expect(p.invocations).toEqual([]);
    expect(r.run.planning?.why).toBe("spread");
  });
  it("stops a job that grows, and says what was changed already", async () => {
    const p = platform([...Array.from({ length: 8 }, (_, i): Script => [change(`c${i}`), next]), [submit(), next]]);
    const r = await runTurn(p, { text: "go on", options: on() });
    expect(p.invocations).toHaveLength(7);
    expect(r.run.plan?.before).toEqual(["notes.update.v1 (7)"]);
  });
  it("runs nothing that comes after the plan in the same reply", async () => {
    const p = platform([[submit(), change("late"), tool("bg", "delegate", { task: "do it", mode: "full" }), next]]);
    await runTurn(p, { text: "tidy all", options: on() });
    expect(p.invocations).toEqual([]);
    expect(p.requests).toHaveLength(1);
  });
  it("holds a helper too: what a sub-agent would change is refused by its mode", async () => {
    const p = platform([
      [list(5), next],
      [change("a"), next],
      [tool("d", "delegate", { task: "change the notes", mode: "full" }), next],
      [submit(), next],
    ]);
    await runTurn(p, { text: "tidy all my notes", options: on() });
    expect(p.invocations).toEqual([]);
    expect(p.requests).toHaveLength(4); // the helper never started
  });
  it("is still held when Mini closed meanwhile and the run goes on later", async () => {
    const p = platform([[list(5), next], [change("a"), next]]);
    const script = p.complete.bind(p), disk = new MemoryKv();
    p.complete = async function* (req: CompleteRequest) {
      if (p.requests.length < 2) { yield* script(req); return; }
      disk.data = structuredClone(p.store.data); // Mini closes here
      throw new Error("Connection lost");
    };
    await runTurn(p, { text: "tidy all my notes", options: on() });
    const again = platform([[change("b"), next], [submit(), next]]);
    again.store = disk;
    again.answerWith(() => ({ status: "answered", choiceId: "retry" })); // the reply that was lost is asked for once more
    const [lost] = await findInterruptedRuns(new AgentStore(disk), Date.now() + OWNER_TIMEOUT_MS + 1000);
    expect(lost?.planning?.why).toBe("list");
    const r = await resumeRun(again, lost!.id);
    expect(again.invocations).toEqual([]);
    expect(r.run.plan?.status).toBe("draft");
  });
  it("replaces the checklist: the person sees one list, not two", async () => {
    const p = platform([[list(5), next], [change("a"), next], [submit(), next]]);
    const r = await runTurn(p, { text: "tidy all my notes", options: on() });
    expect(r.run.plan?.steps).toHaveLength(2);
    expect(r.run.todo).toBeUndefined();
    expect(r.conversation.todo).toBeUndefined();
  });
  it("asks once for a plan that was not shown, then makes one from the checklist", async () => {
    const p = platform([[list(4), next], [change("a"), next], [text("I would do four things."), done()], (req) => { expect(JSON.stringify(req.messages.at(-1))).toContain("without showing the plan"); return [text("As I said."), done()]; }]);
    const r = await runTurn(p, { text: "tidy all my notes", options: on() });
    expect(r.run.plan?.steps.map((s) => s.text)).toEqual(["Part 1", "Part 2", "Part 3", "Part 4"]);
    expect(r.conversation.activePlan?.status).toBe("draft");
    expect(p.invocations).toEqual([]);
  });
  it("is off without the option, for a bot-free headless run and for a run that only looks", async () => {
    for (const o of [{ planFirst: undefined }, { mode: "read" as const }, { triggerSource: "schedule:x" }, { dryRun: true }]) {
      const p = platform([[text("Hi."), done()]]);
      await runTurn(p, { text: "tidy", options: on(o) });
      expect(names(p.requests[0])).not.toContain("submit_plan");
      expect(p.requests[0]?.system).not.toContain("Before a big job");
    }
  });
});

describe("the person starts it in their own words", () => {
  it("starts the shown plan without the step they left out", async () => {
    const p = platform([
      (req) => { expect(names(req)).toContain("start_plan"); expect(String(req.tail)).toContain("is not started"); return [tool("go", "start_plan", { leaveOut: ["s3"] }), next]; },
      (req) => { expect(names(req)).toEqual(expect.arrayContaining(["check_plan", "plan_step_update"])); expect(String(req.tail ?? "")).not.toContain("is not started"); return [change("a"), next]; },
      [tool("k", "check_plan", { steps: [{ id: "s1", outcome: "done" }, { id: "s2", outcome: "done" }] }), next],
      [text("Done."), done()],
    ]);
    await seed(p, draft());
    const r = await runTurn(p, { conversationId: "c", text: "yes, but do not delete anything", options: on() });
    expect(p.invocations).toHaveLength(1);
    expect(r.conversation.activePlan).toMatchObject({ id: "p1", status: "completed", edited: true, steps: [{ id: "s1" }, { id: "s2" }] });
  });
  it("does not offer it for a question, or for a message nobody typed", async () => {
    for (const [words, typed] of [["what would you delete?", true], ["go", undefined]] as const) {
      const p = platform([[text("The empty ones."), done()]]);
      await seed(p, draft());
      const r = await runTurn(p, { conversationId: "c", text: words, options: on({ typed }) });
      expect(names(p.requests[0])).not.toContain("start_plan");
      expect(r.conversation.activePlan?.status).toBe("draft");
    }
    expect(mayStart("go ahead")).toBe(true);
    expect(mayStart("ready?")).toBe(false);
  });
});

describe("the result is checked against the plan", () => {
  const started = (o: Partial<PlanArtifact> = {}) => draft({ status: "approved", approvedAt: 2, ...o });
  const mark = (id: string, status: string) => tool(`${id}-${status}`, "plan_step_update", { id, status });
  const go = (p: FakePlatform, o: Partial<RunOptions> = {}) => runTurn(p, { conversationId: "c", text: "Start the plan.", options: on(o) });

  it("keeps the agent's account, with what was not done", async () => {
    const p = platform([[mark("s1", "done"), mark("s2", "done"), next], [tool("k", "check_plan", { steps: [{ id: "s1", outcome: "done", note: "Read 12 notes." }, { id: "s2", outcome: "partly", note: "Two notes are locked." }, { id: "s3", outcome: "not_done", note: "You keep them." }] }), next], [text("Two locked notes are left."), done()]]);
    await seed(p, started());
    const r = await go(p);
    expect(r.run.plan).toMatchObject({ status: "completed", check: { by: "agent" }, steps: [{ outcome: "done", status: "done" }, { outcome: "partly", status: "blocked", note: "Two notes are locked." }, { outcome: "not_done" }] });
    expect(checkWords(r.run.plan!)).toBe("1 of 3 steps done");
    expect(restOf(r.run.plan!, { id: "p2", now: 9 })).toMatchObject({ id: "p2", status: "draft", steps: [{ id: "s2", status: "pending" }, { id: "s3", status: "pending" }] });
  });
  it("goes on past its step limit while it gets on with the plan's steps, as it does with a checklist", async () => {
    const look = (id: string) => tool(id, "notes__list__v1", { q: id });
    const run = async (goOn: boolean) => {
      const p = platform([[mark("s1", "done"), look("a"), next], [look("b"), next], [look("c"), next], [text("More to do."), done()], [text("More to do."), done()]]);
      await seed(p, started());
      return (await go(p, { maxSteps: 3, goOn })).run.maxSteps;
    };
    expect(await run(false)).toBe(3);
    expect(await run(true)).toBe(6);
  });
  it("does not take done for a change that failed: says so once, and keeps the doubt", async () => {
    const all = { steps: ["s1", "s2", "s3"].map((id) => ({ id, outcome: "done" })) };
    const p = platform([
      [mark("s2", "in_progress"), next], [change("a"), next],
      [tool("k", "check_plan", all), next],
      (req) => { expect(result(req, "k")).toMatchObject({ isError: true }); expect(String(result(req, "k")?.content)).toContain("does not match"); return [tool("k2", "check_plan", all), next]; },
      [text("All done!"), done()],
    ]);
    p.invokeImpl = () => { throw new Error("The note is locked"); };
    await seed(p, started());
    const r = await go(p);
    expect(r.run.plan?.steps[1]).toMatchObject({ outcome: "done", doubt: expect.stringContaining("did not work") });
    expect(r.run.plan?.steps[0]?.doubt).toBeUndefined();
  });
  it("asks for the check when the agent stops without it, and writes the account itself when none comes", async () => {
    const p = platform([[mark("s1", "done"), next], [text("Everything is done!"), done()], (req) => { expect(JSON.stringify(req.messages.at(-1))).toContain("not marked done: s2, s3"); return [text("Really."), done()]; }]);
    await seed(p, started());
    const r = await go(p);
    expect(r.conversation.activePlan).toMatchObject({ status: "completed", check: { by: "mini" }, steps: [{ outcome: "done" }, { outcome: "not_done" }, { outcome: "not_done" }] });
  });
  it("leaves the plan open when the reply asks the person something", async () => {
    const p = platform([[mark("s1", "done"), next], [text("Which one should I keep?"), done()]]);
    await seed(p, started());
    const r = await go(p);
    expect(p.requests).toHaveLength(2);
    expect(r.conversation.activePlan?.status).toBe("executing");
  });
  it("wants an entry for every step, and a reason for what is missing", () => {
    const plan = draft();
    expect(parsePlanCheck({ steps: [{ id: "s1", outcome: "done" }] }, plan)).toEqual({ error: "Every step needs an entry. Missing: s2, s3." });
    expect(parsePlanCheck({ steps: [{ id: "s1", outcome: "not_done" }] }, plan)).toMatchObject({ error: expect.stringContaining("Say in note") });
    expect(parsePlanCheck({ steps: [{ id: "x", outcome: "done" }] }, plan)).toMatchObject({ error: expect.stringContaining("no step") });
    expect(closeUnchecked(plan, new Map(), 5).steps.every((s) => s.outcome === "not_done" && s.note)).toBe(true);
  });
});

describe("what counts", () => {
  it("follows the chat's choice, then the setting, and never stops Vibe unless asked to", () => {
    expect(planFirstFor({ setting: true, mode: "ask" })).toBe(true);
    expect(planFirstFor({ setting: true, mode: "full" })).toBe(false);
    expect(planFirstFor({ chat: true, setting: false, mode: "full" })).toBe(true);
    expect(planFirstFor({ chat: false, setting: true, mode: "ask" })).toBe(false);
    expect(planFirstFor({ chat: true, setting: true, mode: "read" })).toBe(false);
    expect(planFirstFor({ setting: true, mode: "ask", interactionMode: "plan" })).toBe(false);
  });
  it("tells one thing from another, and looking from changing", () => {
    expect(changeKey("x", action("notes.list.v1"), {})).toBeUndefined();
    expect(changeKey("x", action("files.write.v1", "local"), { path: "a.md", text: "1" })).toBe(changeKey("x", action("files.edit.v1", "local"), { path: "a.md", text: "2" }));
    expect(changeKey("x", action("terminal.run.v1", "external"), { command: "ls" })).toBe("command");
    expect(changeKey("delegate", undefined, { task: "look", role: "explore" })).toBeUndefined();
    expect(changeKey("delegate", undefined, { task: "do" })).toBe("delegate");
    expect(changeKey("todo", undefined, {})).toBeUndefined();
  });
  it("keeps what the agent noted only on steps the person left as they were", () => {
    const before = [{ id: "s1", text: "Read", status: "pending" as const, verification: "counted" }, { id: "s2", text: "Merge", status: "pending" as const, files: ["a"] }];
    expect(editedSteps(before, [{ id: "s2", text: "Merge only two" }, { id: "s1", text: " Read " }, { text: "Tell me" }, { text: "  " }])).toEqual([
      { id: "s2", text: "Merge only two", status: "pending" }, before[0], { id: "s3", text: "Tell me", status: "pending" },
    ]);
  });
});
