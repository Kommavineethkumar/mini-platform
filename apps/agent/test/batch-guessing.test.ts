// A batch of guesses is cut short: once one tool keeps failing in a parallel batch, its remaining calls are held back.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const HELD = "in the same batch had already failed";

/** One model turn that reads `count` paths at once, then a final answer. */
const batch = (count: number): Script[] => [
  [...Array.from({ length: count }, (_, i) => tool(`t${i}`, "files__read__v1", { path: `guess-${i}.txt` })), done("tool_use")],
  [text("Done."), done()],
];

/** The tool results the model was sent after its batch. */
function results(p: FakePlatform): Extract<ContentBlock, { type: "tool_result" }>[] {
  const last = p.requests[p.requests.length - 1].messages as ModelMessage[];
  const blocks = last.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
  return blocks.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result");
}

const missing = (path: unknown) => Object.assign(new Error(`No such file: ${String(path)}`), { code: "not_found" });

describe("a parallel batch of failing guesses", () => {
  it.each([25, 8])("sends the failures back when held calls free reserved steps (limit %i)", async (maxSteps) => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: (_a, input) => {
        throw missing((input as { path?: unknown }).path);
      },
      script: batch(12),
    });
    const r = await runTurn(p, { text: "Find it", options: opts({ maxSteps }) });
    expect(p.requests[1]?.tail).toContain("Stop guessing.");
    expect(r.run.status).toBe("done");
    // Three go out together; the rest wait for them, see three failures and are held.
    expect(p.invocations).toHaveLength(3);
    const out = results(p);
    expect(out).toHaveLength(12);
    const held = out.filter((b) => String(b.content).includes(HELD));
    expect(held).toHaveLength(12 - p.invocations.length);
    expect(held.every((b) => b.isError === true)).toBe(true);
  });

  it("holds back the calls past the third even in a batch small enough to start all at once", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: (_a, input) => {
        throw missing((input as { path?: unknown }).path);
      },
      script: batch(5),
    });
    await runTurn(p, { text: "Find it", options: opts() });
    expect(p.invocations).toHaveLength(3);
    expect(results(p).filter((b) => String(b.content).includes(HELD))).toHaveLength(2);
  });

  it.each([6, 8])("counts only dispatched calls across read, write and read waves (limit %i)", async (maxSteps) => {
    const p = new FakePlatform({
      actions: [action("files.read.v1"), action("notes.create.v1", "local"), action("notes.list.v1")],
      invoke: (id) => {
        if (id === "files.read.v1") throw missing("guess");
        return { status: "ok", output: "ok" };
      },
      script: [
        [
          ...Array.from({ length: 10 }, (_, i) => tool(`guess-${i}`, "files__read__v1", { path: `${i}.txt` })),
          tool("write", "notes__create__v1", { text: "Record attempt" }),
          ...Array.from({ length: 3 }, (_, i) => tool(`list-${i}`, "notes__list__v1", { text: String(i) })),
          done("tool_use"),
        ],
        [text("Finished."), done()],
      ],
    });
    const r = await runTurn(p, { text: "Look it up and record the attempt", options: opts({ maxSteps }) });
    expect(p.invocations.map(i => i.action)).toEqual([
      ...Array(3).fill("files.read.v1"), "notes.create.v1", ...Array(Math.min(maxSteps - 4, 3)).fill("notes.list.v1"),
    ]);
    expect(r.run.reason).toBe(maxSteps === 6 ? "max_steps" : "end_turn");
    if (maxSteps === 8) expect(results(p)).toHaveLength(14);
  });

  it("runs the whole batch when the tool is working", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1", "none")], script: batch(12) });
    await runTurn(p, { text: "Read them", options: opts() });
    expect(p.invocations).toHaveLength(12);
    expect(results(p).some((b) => String(b.content).includes(HELD))).toBe(false);
  });

  it("runs the whole batch when some of the calls succeed", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1", "none")],
      invoke: (_a, input) => {
        const path = (input as { path?: unknown }).path;
        if (path === "guess-0.txt") return { status: "ok", output: "found", invocation: "inv" };
        throw missing(path);
      },
      script: batch(12),
    });
    await runTurn(p, { text: "Find it", options: opts() });
    expect(p.invocations).toHaveLength(12);
  });
});
