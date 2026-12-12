// A change the model re-sends straight after it succeeded is held once instead of being made twice.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const HELD = "just succeeded, so it is already done";
const write = (id: string, value: string) => tool(id, "files__write__v1", { text: value });
const read = (id: string) => tool(id, "files__read__v1", { path: "a" });

function resultTexts(p: FakePlatform): string[] {
  const last = p.requests[p.requests.length - 1].messages as ModelMessage[];
  const blocks = last.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
  return blocks.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result").map((b) => String(b.content));
}
const platform = (turns: ReturnType<typeof tool>[]) =>
  new FakePlatform({
    actions: [action("files.write.v1", "local"), action("files.read.v1", "none")],
    script: [...turns.map((t) => [t, done("tool_use")]), [text("Saved."), done()]],
  });
const writes = (p: FakePlatform) => p.invocations.filter((i) => i.action === "files.write.v1").length;

describe("an identical change sent again straight after it succeeded", () => {
  it("is held once, without counting as an error", async () => {
    const p = platform([write("w1", "hello"), write("w2", "hello")]);
    const r = await runTurn(p, { text: "Save hello", options: opts() });
    expect(r.run.status).toBe("done");
    expect(writes(p)).toBe(1);
    expect(resultTexts(p).filter((t) => t.includes(HELD))).toHaveLength(1);
    expect(r.run.steps.filter((s) => s.action === "files.write.v1").map((s) => s.status)).toEqual(["ok"]);
  });

  it("holds an approved write repeated with reordered object keys", async () => {
    const p = platform([
      tool("w1", "files__write__v1", { text: "hello", meta: { a: 1, b: 2 } }),
      tool("w2", "files__write__v1", { meta: { b: 2, a: 1 }, text: "hello" }),
    ]);
    p.invokeImpl = (_action, _input, n) => n === 1
      ? { status: "pending", request: "req_write", expiresAt: 0, invocation: "inv_held" }
      : { status: "ok", output: { saved: true } };
    const { run } = await runTurn(p, { text: "Save hello", options: opts() });
    expect(p.waits).toEqual(["req_write"]);
    expect(writes(p)).toBe(2); // One held for approval and one executed.
    expect(run.steps.filter(s => s.action === "files.write.v1").map(s => s.status)).toEqual(["ok"]);
    expect(resultTexts(p).filter(t => t.includes(HELD))).toHaveLength(1);
  });

  it("preserves array order when comparing changes", async () => {
    const p = platform([
      tool("w1", "files__write__v1", { lines: ["a", "b"] }),
      tool("w2", "files__write__v1", { lines: ["b", "a"] }),
    ]);
    await runTurn(p, { text: "Write both versions", options: opts() });
    expect(writes(p)).toBe(2);
  });

  it("runs when the model asks for it a second time", async () => {
    const p = platform([write("w1", "hello"), write("w2", "hello"), write("w3", "hello")]);
    await runTurn(p, { text: "Save hello twice", options: opts() });
    expect(writes(p)).toBe(2);
  });

  it("leaves a different change alone", async () => {
    const p = platform([write("w1", "hello"), write("w2", "world")]);
    await runTurn(p, { text: "Save both", options: opts() });
    expect(writes(p)).toBe(2);
    expect(resultTexts(p).some((t) => t.includes(HELD))).toBe(false);
  });

  it("leaves the same change alone once something else was called in between", async () => {
    const p = platform([write("w1", "hello"), read("r1"), write("w2", "hello")]);
    await runTurn(p, { text: "Save, check, save", options: opts() });
    expect(writes(p)).toBe(2);
  });

  it("leaves a repeated browser action alone", async () => {
    const click = (id: string) => tool(id, "browser__click__v1", { selector: "#next" });
    const p = new FakePlatform({
      actions: [{ ...action("browser.click.v1", "local"), appId: "dev.mini.browser" }],
      script: [[click("c1"), done("tool_use")], [click("c2"), done("tool_use")], [text("Done."), done()]],
    });
    await runTurn(p, { text: "Next page twice", options: opts({ mode: "full" }) });
    expect(p.invocations.filter((i) => i.action === "browser.click.v1")).toHaveLength(2);
  });

  it("never holds a repeated read", async () => {
    const p = platform([read("r1"), read("r2")]);
    await runTurn(p, { text: "Read twice", options: opts() });
    expect(p.invocations).toHaveLength(2);
  });
});
