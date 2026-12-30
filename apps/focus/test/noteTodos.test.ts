// The to-dos in Notes a finished block was for: what is kept of them, and where Notes has each now.
import { describe, expect, it } from "vitest";
import { datedAsk, linesOf, parseTodos, tickRefused, todosOf, withTick } from "../src/noteTodos";
import { blocksOf, picksOf, planOf } from "../src/planned";

const florist = { noteId: "n1", text: "Call the florist" }, tape = { noteId: "n2", text: "Buy packing tape" };

describe("the to-dos of a block", () => {
  it("are read from Schedule's answer, at most four, each once, and nothing that is not one", () => {
    expect(todosOf([florist, null, { noteId: "a b", text: "x" }, florist])).toEqual([florist]);
    expect(todosOf([florist, tape, { noteId: "n3", text: " Two \n lines " }, { noteId: "n4", text: "x".repeat(300) }, { noteId: "n5", text: "Fifth" }]).map((t) => t.text.length)).toEqual([16, 16, 9, 120]);
    expect(todosOf("no")).toEqual([]);
  });
  it("are kept with the start of their block, or not at all", () => {
    const kept = { startedAt: "2026-06-03T10:00:00.000Z", todos: [florist] };
    expect(parseTodos(kept)).toEqual(kept);
    const at = { line: 3, text: "Call the florist 5 Jun" }, ticked = withTick(kept, florist, at);
    expect(parseTodos(ticked)).toEqual({ ...kept, todos: [{ ...florist, ticked: at }] });
    expect(withTick(ticked, florist, null)).toEqual(kept);
    expect(parseTodos({ ...kept, todos: [{ ...florist, ticked: { line: "3" } }] })).toEqual(kept);
    for (const bad of [null, {}, { startedAt: "soon", todos: [florist] }, { ...kept, todos: [] }]) expect(parseTodos(bad)).toBeNull();
  });
  it("are found again by their words, wherever their line is now", () => {
    const answer = { todos: [null, { noteId: "n2", text: "Call the florist", open: "1:x" }, { noteId: "n1", text: "Call  the florist", open: "41:Call the florist 5 Jun" }] };
    expect(linesOf(answer, [florist, tape])).toEqual([{ line: 41, text: "Call the florist 5 Jun" }, null]);
    expect(linesOf({ todos: [{ ...florist, open: "nowhere" }] }, [florist])).toEqual([null]);
    expect(linesOf({}, [florist])).toBeNull();
  });
  it("are asked for by whole days, over a change of clocks", () => {
    expect(datedAsk(new Date(2026, 9, 25, 0, 30).getTime())).toEqual({ today: "2026-10-25", from: "2026-08-26", to: "2027-10-26" });
  });
  it("stay apart in the plan when two blocks have the same name", () => {
    const at = (h: number) => new Date(2026, 5, 3, h).getTime(), title = "2 quick things";
    const blocks = blocksOf({ blocks: [{ id: "a", title, start: at(10), end: at(11), todos: [florist] }, { id: "b", title, start: at(14), end: at(15), todos: [tape] }, { id: "c", title: "Broken", start: at(16), end: at(17), todos: 4 }] });
    const plan = planOf(blocks, picksOf(undefined, "2026-06-03"), at(10));
    expect([plan.lead?.todos, ...plan.later.map((t) => t.todos)]).toEqual([[florist], [tape], undefined]);
  });
  it("say why one was not ticked", () => {
    expect(tickRefused({ code: "request_denied" }, false)).toBe("It was not ticked. You did not allow it.");
    expect(tickRefused({ code: "timeout" }, true)).toContain("It was not opened again. Notes did not answer.");
    expect(tickRefused({ code: "worker_error", message: "That note is in Trash." }, false)).toBe("It was not ticked. That note is in Trash.");
    expect(tickRefused({ code: "forbidden", message: "The person marked this note so that agents can only read it. Leave it as it is; to write something down, make a new note." }, false)).toBe("It was not ticked. This note is locked for other apps. Tick it in Notes.");
    expect(tickRefused(undefined, false)).toBe("It was not ticked. Notes did not say why.");
  });
});
