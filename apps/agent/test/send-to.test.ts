// What an answer can become in another app (core/sendTo.ts): the things to do it lists, a task's name and notes, the way back,
// and making several tasks one after another.
import { describe, expect, it, vi } from "vitest";
import { appHere, chatBack, chatMayBeNamed, eventShare, makeTasks, taskInput, taskNotes, taskShare, taskTitle, todosIn } from "../src/core/sendTo";
import type { Run } from "../src/core/types";

const texts = (md: string, picked?: string) => todosIn(md, picked).map((t) => t.text);

describe("the things to do an answer lists", () => {
  it("are its boxes, with the done ones marked, wherever they stand", () => {
    expect(todosIn("Here:\n\n- [ ] Call **Ana**\n- [x] Book the [room](https://a.example)\n  - [ ] with a screen\n\nThen\n1. [ ] Pay")).toEqual([
      { text: "Call Ana", done: false }, { text: "Book the room", done: true }, { text: "with a screen", done: false }, { text: "Pay", done: false },
    ]);
    // Boxes win over other lists, and a code block is no list.
    expect(texts("## Next steps\n- why\n- how\n\n- [ ] a one\n- [ ] a two\n\n```md\n- [ ] not this\n```")).toEqual(["a one", "a two"]);
  });
  it("are the items under words that say so, and no other list", () => {
    expect(texts("# Move\n\n- cheap\n- near\n\n## Next steps\n\n1. Sign the lease\n2. Order boxes,\n   ten of them\n   - big ones\n3. Tell the bank")).toEqual(["Sign the lease", "Order boxes, ten of them", "Tell the bank"]);
    expect(texts("What is left to do:\n- Paint\n- Clean")).toEqual(["Paint", "Clean"]);
    expect(texts("## Why it is quick\n\n- No copies\n- No locks")).toEqual([]);
    expect(texts("How it works, step by step:\n1. Read\n2. Write")).toEqual([]);
  });
  it("are no list with fewer than two still to do", () => {
    expect(texts("- [ ] Only one")).toEqual([]);
    expect(texts("- [x] a\n- [x] b\n- [ ] c")).toEqual([]);
    expect(texts("Just words.")).toEqual([]);
  });
  it("in a part the person selected, are the items they touched, of any list", () => {
    const md = "## Why\n\n- No copies\n- No locks\n- Small[^1]\n\nMore\n\n- [ ] Try it\n- [ ] Ship it";
    expect(texts(md, "No copies\nNo locks")).toEqual(["No copies", "No locks"]);
    // Dragged from the middle of a word, and with a source's number after the words.
    expect(texts("- No copies\n- No locks", "copies\nNo locks 2")).toEqual(["No copies", "No locks"]);
    expect(texts(md, "Try it\nShip it")).toEqual(["Try it", "Ship it"]);
    expect(texts(md, "No locks")).toEqual([]);
    expect(texts(md, "Elsewhere")).toEqual([]);
  });
  it("are at most 40, of 300 characters each", () => {
    const all = todosIn(Array.from({ length: 60 }, (_, i) => `- [ ] ${i} ${"word ".repeat(100)}`).join("\n"));
    expect(all).toHaveLength(40);
    expect(Math.max(...all.map((t) => t.text.length))).toBeLessThanOrEqual(300);
  });
});

describe("one task", () => {
  it("is called by the first line that says something", () => {
    expect(taskTitle("\n## The **plan**\n\nWords")).toBe("The plan");
    expect(taskTitle("---\n- [ ] Call Ana\n- [ ] Pay")).toBe("Call Ana");
    expect(taskTitle("```sh\nls\n```\n> Quoted first")).toBe("Quoted first");
    expect(taskTitle(`${"long ".repeat(100)}`).length).toBeLessThanOrEqual(200);
    expect(taskTitle(" \n")).toBe("");
  });
  it("carries the title as it was left, the answer when it says more, and the way back", () => {
    expect(taskShare("  Call\n Ana ", "Call Ana before noon.", chatBack("c1"))).toEqual({ intent: "create.task", data: { title: "Call Ana", notes: "Call Ana before noon.", back: { view: "main", params: { conversationId: "c1" } } } });
    expect(taskShare("Call Ana", "**Call Ana**")).toEqual({ intent: "create.task", data: { title: "Call Ana" } });
  });
  it("stays inside what the host takes, in any script", () => {
    const size = (s = "") => new TextEncoder().encode(s).length;
    const { data } = taskShare("字".repeat(200), taskNotes((max) => "字".repeat(30_000).slice(0, max)));
    expect(size(data.title)).toBeLessThanOrEqual(500);
    expect(size(data.notes)).toBeLessThanOrEqual(20_000);
    expect(taskNotes((max) => "a".repeat(30_000).slice(0, max)).length).toBeLessThanOrEqual(10_000);
  });
});

describe("eventShare", () => {
  it("is a title, the words as notes and the way back, with no day or time", () => {
    expect(eventShare("Dinner on Friday", "At eight.", chatBack("c1"))).toEqual({ intent: "create.event", data: { title: "Dinner on Friday", notes: "At eight.", back: chatBack("c1") } });
    expect(eventShare("Dinner", "Dinner")).toEqual({ intent: "create.event", data: { title: "Dinner" } });
  });
});

describe("the apps and the chat", () => {
  it("knows an app by its actions, and says nothing while there is no list", () => {
    expect([appHere([{ appId: "a" }], "a"), appHere([{ appId: "a" }], "b"), appHere([], "a"), appHere(undefined, "a")]).toEqual([true, false, undefined, undefined]);
  });
  it("names a chat only when every run in it is on record and may share", () => {
    const conv = { items: [{ kind: "user", id: "u", text: "hi", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }, { kind: "run", id: "i2", runId: "r2", at: 1 }] } as never;
    const open = { context: { workspace: "w" }, steps: [] } as unknown as Run;
    expect(chatMayBeNamed(conv, { r1: open, r2: open })).toBe(true);
    expect(chatMayBeNamed(conv, { r1: { ...open, context: { workspace: "w", private: true } } as unknown as Run, r2: open })).toBe(false);
    expect(chatMayBeNamed(conv, { r1: open })).toBe(false);
    expect(chatMayBeNamed(undefined, {})).toBe(false);
  });
});

describe("several tasks", () => {
  const ok = (id: string) => ({ status: "ok" as const, output: { task: { id } }, invocation: "i" });
  const go = { stop: () => false };
  it("are made one after another, a long line whole in the notes", async () => {
    const make = vi.fn(async (i: { title: string }) => ok(`t_${i.title}`));
    expect(await makeTasks(["a", "b"], make, go)).toEqual({ ids: ["t_a", "t_b"] });
    const long = "word ".repeat(50).trim();
    expect(taskInput(long)).toEqual({ title: expect.stringMatching(/…$/), notes: long });
    expect(taskInput(long).title.length).toBeLessThanOrEqual(200);
  });
  it("stop at the first that Board turned down, and say its reason", async () => {
    const make = vi.fn().mockResolvedValueOnce(ok("t1")).mockResolvedValueOnce({ status: "denied", error: { code: "denied_by_rule", message: "A rule says no" }, invocation: "i" });
    expect(await makeTasks(["a", "b", "c"], make, go)).toEqual({ ids: ["t1"], failed: { why: "A rule says no.", unsure: false } });
    expect(make).toHaveBeenCalledTimes(2);
  });
  it("say when nobody knows whether one was made", async () => {
    const lost = async (e: unknown) => (await makeTasks(["Call Ana"], async () => { throw e; }, go)).failed;
    expect(await lost({ code: "timeout", message: "x" })).toEqual({ unsure: true, why: "Mini could not hear back from Board. Look there before you make “Call Ana” again." });
    expect(await lost({ code: "worker_error", message: "Error: Priority is required" })).toEqual({ unsure: true, why: "Priority is required. Look there before you make “Call Ana” again." });
    expect((await makeTasks(["a"], async () => ({ status: "ok", output: { task: null }, invocation: "i" }), go)).failed?.unsure).toBe(true);
  });
  it("begin no other once asked to stop", async () => {
    let n = 0;
    const make = vi.fn(async () => ok(`t${++n}`));
    expect((await makeTasks(["a", "b", "c"], make, { stop: () => n === 1 })).ids).toEqual(["t1"]);
  });
});
