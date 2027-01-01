// How a run ends: with its whole answer, its checklist seen to, its commands accounted for, and a last word at the step limit.
import { describe, expect, it } from "vitest";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import type { AgentPlatform, CompleteRequest, TodoStatus } from "../src/core/types";
import { OPEN_ITEMS, stepsLeftNote, WRITTEN_BESIDE_NOTE, WRITTEN_CALL_NOTE, writtenCallAt } from "../src/core/unresolved";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const platform = (script: Script[]) => new FakePlatform({ actions: [action("files.read.v1")], script });
const read = (i: number): Script => [tool(`r${i}`, "files__read__v1", { path: `part-${i}` }), done("tool_use")];
const list = (...states: TodoStatus[]): Script => [tool(`t${states.join("")}`, "todo", { items: states.map((status, i) => ({ id: `i${i}`, text: `Part ${i + 1}`, status })) }), done("tool_use")];
const last = (r: CompleteRequest) => JSON.stringify(r.messages.slice(-1));
const reminders = (p: FakePlatform) => p.requests.filter((r) => last(r).includes(OPEN_ITEMS)).length;

describe("an answer cut off at its length limit", () => {
  it("is carried on as one answer, in one piece on screen", async () => {
    const p = platform([[text("One, two, "), done("max_tokens")], [text("three, "), done("length")], [text("four."), done()]]);
    const r = await runTurn(p, { text: "Count", options: opts() });
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(r.run.segments.filter((s) => s.type === "text")).toEqual([{ type: "text", text: "One, two, three, four." }]);
    expect(last(p.requests[1])).toContain("cut off at its length limit");
  });
  it("is asked for once more when the reply ran out before it said anything", async () => {
    const p = platform([[{ type: "thinking", text: "Hmm" }, done("max_tokens")], [text("Four."), done()]]);
    const r = await runTurn(p, { text: "Two and two?", options: opts() });
    expect(r.text).toBe("Four.");
    expect(last(p.requests[1])).toContain("before you said anything");
  });
  it("keeps its first part when the connection drops while the rest arrives", async () => {
    const p = platform([[text("One, two, "), done("max_tokens")], [text("thr"), new Error("connection reset")] as unknown as Script, [text("three, four."), done()]]);
    const r = await runTurn(p, { text: "Count", options: opts() });
    expect(r.run.segments.filter((s) => s.type !== "step")).toEqual([{ type: "text", text: "One, two, three, four." }]);
  });
  it("of an outside agent is left as it is: its session has ended", async () => {
    const p = platform([[text("Half"), done("max_tokens")]]);
    const r = await runTurn(p, { text: "Go", options: opts({ provider: "acp_claude" }) });
    expect(r.run.reason).toBe("output_limit");
    expect(p.requests).toHaveLength(1);
  });
});

describe("a tool call written out as text", () => {
  const written = '<x:function_calls>\n<x:invoke name="files__read__v1">\n<x:parameter name="path">a.txt</x:parameter>\n</x:invoke>\n</x:function_calls>';
  it("is not run and not taken for the answer: the model is asked to make it", async () => {
    const p = platform([[text("Reading it. "), text(written), done()], read(1), [text("It says hello."), done()]]);
    const r = await runTurn(p, { text: "What does a.txt say?", options: opts() });
    expect(last(p.requests[1])).toContain(WRITTEN_CALL_NOTE);
    expect(p.invocations.map((i) => i.input)).toEqual([{ path: "part-1" }]);
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(JSON.stringify(r.run.segments)).not.toContain("function_calls");
    expect(r.run.segments[0]).toEqual({ type: "text", text: "Reading it." });
  });
  it("is told of beside the calls that ran, and never kept where the model would copy it", async () => {
    const p = platform([[text("Reading both. "), text(written), tool("r1", "files__read__v1", { path: "a.txt" }), done("tool_use")], [text(written), done()], [text("It says hello."), done()]]);
    const r = await runTurn(p, { text: "What do the files say?", options: opts() });
    expect(p.invocations).toHaveLength(1);
    expect(last(p.requests[1])).toContain(WRITTEN_BESIDE_NOTE);
    expect(last(p.requests[2])).toContain(WRITTEN_CALL_NOTE);
    expect(JSON.stringify(p.requests.map((q) => q.messages))).not.toContain("function_calls");
    expect(JSON.stringify(r.run.segments)).not.toContain("function_calls");
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
  });
  it("stops the run, and says so, when the model keeps doing it", async () => {
    const p = platform([1, 2, 3].map((): Script => [text(written), done()]));
    const r = await runTurn(p, { text: "Read a.txt", options: opts() });
    expect(p.requests).toHaveLength(3);
    expect(p.invocations).toHaveLength(0);
    expect(r.run).toMatchObject({ status: "stopped", reason: "written_call" });
    expect(JSON.stringify(r.run.segments)).toContain("the work is not finished");
  });
  it("is found only at the end of a reply and outside code blocks", () => {
    expect(writtenCallAt(`Go. ${written}\n`)).toBe(4);
    expect(writtenCallAt('<tool_call>{"name":"a"}</tool_call>')).toBe(0);
    expect(writtenCallAt(`${written}\nThat is how Claude writes one.`)).toBe(-1);
    expect(writtenCallAt("```xml\n" + written + "\n```")).toBe(-1);
    expect(writtenCallAt("```xml\n" + written)).toBe(-1);
    expect(writtenCallAt("Use the <b>invoke</b> button.")).toBe(-1);
  });
});

describe("items on the checklist that nobody got to", () => {
  it("are asked about once when nothing moves", async () => {
    const p = platform([list("pending", "pending"), [text("I made a plan."), done()], [text("That is all for now."), done()]]);
    const r = await runTurn(p, { text: "Do both parts", options: opts() });
    expect(r.run.status).toBe("done");
    expect(reminders(p)).toBe(1);
  });
  it("are asked about again after more of them were done", async () => {
    const p = platform([
      list("pending", "pending", "pending"), [text("Started."), done()], read(1), list("done", "pending", "pending"), [text("One is done."), done()],
      read(2), read(3), list("done", "done", "done"), [text("All three are done."), done()],
    ]);
    const r = await runTurn(p, { text: "Do all three", options: opts() });
    expect(r.text).toContain("All three are done.");
    expect(reminders(p)).toBe(2);
    expect(p.invocations).toHaveLength(3);
  });
  it("are left alone when they are blocked, or the reply asks the person something", async () => {
    for (const script of [[list("done", "blocked"), [text("Part 2 needs your key."), done()]], [list("done", "pending"), [text("Shall I go on with part 2?"), done()]]] as Script[][]) {
      const p = platform(script);
      await runTurn(p, { text: "Do both", options: opts() });
      expect(reminders(p)).toBe(0);
      expect(p.requests).toHaveLength(2);
    }
  });
  it("cost nothing in a chat whose list is from an earlier task", async () => {
    const p = platform([list("done", "pending"), [text("Shall I go on?"), done()], [text("It is Tuesday."), done()]]);
    const first = await runTurn(p, { text: "Do both", options: opts() });
    await runTurn(p, { text: "What day is it?", conversationId: first.conversation.id, options: opts() });
    expect(p.requests).toHaveLength(3);
  });
});

describe("a command still running when the model stops", () => {
  const withCommand = (script: Script[], state: () => "running" | "exited") => {
    const p = platform([[tool("b", "bash_background", { command: "npm", args: ["run", "dev"] }), done("tool_use")], ...script]);
    const background: Pick<AgentPlatform, "bgStart" | "bgStatus" | "bgRead"> = {
      bgStart: async () => ({ taskId: "job1" }), bgStatus: async () => ({ state: state(), startedAt: 1, ...(state() === "exited" ? { exitCode: 0 } : {}) }), bgRead: async () => ({ data: "", cursor: 0, truncatedBefore: false }),
    };
    return Object.assign(p, background);
  };
  it("is named once, and a server may keep running", async () => {
    const p = withCommand([[text("Started."), done()], [text("The server keeps running."), done()]], () => "running");
    const r = await runTurn(p, { text: "Start the server", options: opts() });
    expect(r.run.status).toBe("done");
    expect(last(p.requests[2])).toContain("job1 (npm run dev)");
    expect(p.requests).toHaveLength(3);
  });
  it("that ended while the model wrote is told of, not lost", async () => {
    let ended = false;
    const p = withCommand([() => { ended = true; return [text("Waiting."), done()]; }, [text("It passed."), done()]], () => (ended ? "exited" : "running"));
    const r = await runTurn(p, { text: "Run the tests", options: opts() });
    expect(r.text).toContain("It passed.");
    expect(last(p.requests[2])).toContain("exited (exit 0)");
  });
});

describe("the step limit", () => {
  it("is announced near its end, and leaves the model a last word on what it read", async () => {
    const p = platform([...Array.from({ length: 12 }, (_, i) => read(i)), (req) => (req.tail?.includes("used all 12 tool calls") ? [text("Eleven parts are fine, one is not."), done()] : [text("?"), done()])]);
    const r = await runTurn(p, { text: "Check every part", options: opts({ maxSteps: 12 }) });
    expect(p.requests.map((q) => /(\d+) tool calls? left/.exec(q.tail ?? "")?.[1])).toEqual([...Array(9).fill(undefined), "3", "2", "1", undefined]);
    expect(p.requests[11].system).toBe(p.requests[0].system);
    expect(r.run).toMatchObject({ status: "stopped", reason: "max_steps" });
    expect(r.text).toContain("Eleven parts are fine, one is not.");
    expect(r.text).toContain("step limit (12) was reached. Ask me to continue if something is missing.");
    expect(p.invocations).toHaveLength(12);
  });
  it("ends the run as before when the last word fails", async () => {
    const p = platform([...Array.from({ length: 3 }, (_, i) => read(i)), () => { throw new Error("fetch failed"); }]);
    const r = await runTurn(p, { text: "Check", options: opts({ maxSteps: 3 }) });
    expect(r.run).toMatchObject({ status: "stopped", reason: "max_steps" });
    expect(r.text).toContain("so this is not finished");
    expect(p.requests).toHaveLength(4);
  });
  it("says nothing in a short run", () => {
    expect(stepsLeftNote(2, 5)).toBe("");
    expect(stepsLeftNote(4, 25)).toBe("");
    expect(stepsLeftNote(1, 25)).toContain("1 tool call left");
  });
});

describe("a message that arrives when no steps are left", () => {
  const job = (when: "in the last step" | "during the last reply") => {
    const control = new Control();
    const p = platform([read(1), read(2), [text("Two of three parts are read."), done()]]);
    const steer = () => control.steer({ text: "Now read part 9 too" });
    const complete = p.complete.bind(p), invoke = p.invoke.bind(p);
    let replies = 0, steps = 0;
    p.complete = async function* (req: CompleteRequest) { if (++replies === 3 && when === "during the last reply") steer(); yield* complete(req); };
    p.invoke = async (...a: Parameters<typeof invoke>) => { if (++steps === 2 && when === "in the last step") steer(); return invoke(...a); };
    return { p, control, run: () => runTurn(p, { text: "Read all", options: opts({ maxSteps: 2, control }) }) };
  };
  it("waits for a run of its own instead of a reply that can do nothing", async () => {
    for (const [when, replies] of [["in the last step", 2], ["during the last reply", 3]] as const) {
      const { p, control, run } = job(when);
      const r = await run();
      expect(r.run.reason).toBe("max_steps");
      expect(p.requests).toHaveLength(replies);
      expect(control.takeSteers().map((s) => s.text)).toEqual(["Now read part 9 too"]);
    }
  });
});
