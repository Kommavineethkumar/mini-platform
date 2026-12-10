// A read-only sub-agent keeps only the tools that read, so one is not started where none of the run's tools do.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const REFUSED = "a read-only sub-agent would have no app tools here";

const script: Script[] = [
  [tool("d1", "delegate", { task: "Find the Groceries note and report its id.", role: "explore" }), done("tool_use")],
  [text("Done."), done()],
  [text("Child report."), done()],
];

function results(p: FakePlatform, request: number): Extract<ContentBlock, { type: "tool_result" }>[] {
  const blocks = (p.requests[request].messages as ModelMessage[]).flatMap((m) => (typeof m.content === "string" ? [] : m.content));
  return blocks.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result");
}

describe("delegating to a read-only sub-agent", () => {
  it("is refused when none of the run's tools read, naming the tools to use instead", async () => {
    const p = new FakePlatform({ actions: [action("notes.share.v1", "local"), action("sync.set.v1", "local")], script });
    const r = await runTurn(p, { text: "Share my Groceries note with Lee.", options: opts() });
    expect(r.run.status).toBe("done");
    // No child ran: the parent's two calls are the only ones the model got.
    expect(p.requests).toHaveLength(2);
    const [refusal] = results(p, 1);
    expect(refusal.isError).toBe(true);
    expect(String(refusal.content)).toContain(REFUSED);
    expect(String(refusal.content)).toContain("notes__share__v1");
    expect(String(refusal.content)).toContain("sync__set__v1");
  });

  it("goes ahead when there is something for the sub-agent to read with", async () => {
    const p = new FakePlatform({ actions: [action("notes.share.v1", "local"), action("notes.list.v1", "none")], script });
    await runTurn(p, { text: "Share my Groceries note with Lee.", options: opts() });
    expect(p.requests.length).toBeGreaterThan(2);
    expect(p.requests.flatMap((_, i) => results(p, i)).some((b) => String(b.content).includes(REFUSED))).toBe(false);
  });

  it("goes ahead for a sub-agent that may change things", async () => {
    const full: Script[] = [[tool("d1", "delegate", { task: "Share the Groceries note with Lee.", role: "worker" }), done("tool_use")], ...script.slice(1)];
    const p = new FakePlatform({ actions: [action("notes.share.v1", "local")], script: full });
    await runTurn(p, { text: "Share my Groceries note with Lee.", options: opts() });
    expect(p.requests.flatMap((_, i) => results(p, i)).some((b) => String(b.content).includes(REFUSED))).toBe(false);
  });
});
