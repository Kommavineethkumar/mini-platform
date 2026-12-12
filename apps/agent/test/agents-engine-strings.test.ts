// The engine's own lines on a sub-agent's step and on a fan-out step (src/core/loop.ts): one step is "1 step", and a
// fan-out says what happened to its children, each outcome by its own name, never "N of M done" beside a failure.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const fanout = (ids: string[]) => [tool("f", "delegate_parallel", { tasks: ids.map((id) => ({ id, task: `Task ${id}`, mode: "read" })) }), done("tool_use")];
const boom = async (): Promise<never> => { throw new Error("The provider refused this request."); };

describe("the fan-out step's summary", () => {
  it("counts only what is done when every child finished", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1"), action("files.list.v1")], script: [fanout(["a", "b"]), [text("A."), done()], [text("B."), done()], [text("Both."), done()]] });
    const r = await runTurn(p, { text: "Go", options: opts({ tokenBudget: 100_000 }) });
    const step = r.run.steps.find((s) => s.virtualKind === "fanout");
    expect(step?.children?.map((c) => c.status)).toEqual(["done", "done"]);
    expect(step?.summary).toBe("2 done");
  });

  it("names a failure beside the done, and no longer says 'N of M sub-agents done'", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1"), action("files.list.v1")], script: [fanout(["a", "b"]), [text("A."), done()], boom, [text("One failed."), done()]] });
    const r = await runTurn(p, { text: "Go", options: opts({ tokenBudget: 100_000 }) });
    const step = r.run.steps.find((s) => s.virtualKind === "fanout");
    const kids = step?.children?.map((c) => c.status).sort();
    expect(kids).toEqual(["done", "error"]);
    expect(step?.summary).toBe("1 done · 1 failed");
    expect(step?.summary).not.toMatch(/sub-agents done/);
  });
});

describe("a sub-agent's step summary", () => {
  it("says '1 step' for one step", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      script: [
        [tool("d", "delegate", { task: "List the notes" }), done("tool_use")],
        [tool("n", "notes_list_v1", {}), done("tool_use")],
        [text("Three notes."), done()],
        [text("Done."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Go", options: opts() });
    const step = r.run.steps.find((s) => s.subRunId);
    expect(step?.summary).toBe("1 step · Three notes.");
  });
});
