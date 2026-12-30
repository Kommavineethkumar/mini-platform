// A change waits for a yes, and the person writes in the same file or note meanwhile. What the card showed is no longer what the write would
// replace, so it is not made, and what goes back later is never the text from before their own.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { Mode } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const next = done("tool_use");
function world(id: "file" | "note") {
  const kept = { text: "one" };
  const write = id === "file" ? tool("w", "editor__write__v1", { path: "plan.md", content: "one, two" }) : tool("w", "notes__update__v1", { id: "n1", text: "one, two" });
  const p = new FakePlatform({
    actions: [action("editor.read.v1"), action("editor.write.v1", "local"), action("notes.get.v1"), action("notes.update.v1", "local")],
    script: [[write, next], [text("Done."), done()]],
    invoke: (a, input) => {
      if (a === "editor.read.v1") return { status: "ok", output: { content: kept.text } };
      if (a === "notes.get.v1") return { status: "ok", output: { note: { id: "n1", text: kept.text } } };
      if (!allowed) return { status: "pending", request: "req_1", expiresAt: 9e12, invocation: "" } as never;
      kept.text = (input as { content?: string; text?: string }).content ?? (input as { text: string }).text;
      return { status: "ok", output: {} };
    },
  });
  let allowed = false;
  const answer = (meanwhile: () => void) => { p.waitImpl = async () => { meanwhile(); allowed = true; return { status: "allowed", decision: "allow_once", execution: "not_run" }; }; };
  return { p, kept, answer, run: () => runTurn(p, { text: "Add two", options: opts({ mode: "ask" as Mode }) }) };
}

describe.each(["file", "note"] as const)("a %s changed while the question was up", (id) => {
  it("is not written over, and the agent is told to read it again", async () => {
    const w = world(id);
    w.answer(() => { w.kept.text = "one, and my own words"; });
    const r = await w.run();
    expect(w.kept.text).toBe("one, and my own words");
    expect(r.run.steps.find((s) => s.toolUseId === "w")).toMatchObject({ status: "error", error: expect.stringMatching(/changed while/) });
    expect(JSON.stringify(w.p.requests.at(-1)?.messages)).toMatch(/Read it again/);
    expect(r.conversation.checkpoints?.at(-1)?.files ?? []).toEqual([]);
  });

  it("is written when nobody touched it", async () => {
    const w = world(id);
    w.answer(() => {});
    const r = await w.run();
    expect(w.kept.text).toBe("one, two");
    expect(r.conversation.checkpoints?.at(-1)?.files).toMatchObject([{ beforeContent: "one", afterContent: "one, two" }]);
  });
});
