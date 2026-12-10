// A read that fails for a passing reason comes back with a note to try once more; nothing else does.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const AGAIN = "make the same call once more";

/** The tool results the model was sent in its last request. */
function results(p: FakePlatform): string[] {
  const last = p.requests[p.requests.length - 1].messages as ModelMessage[];
  return last.flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result")
    .map((b) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));
}

function failing(id: string, sideeffect: "none" | "local", code: string, name: string): FakePlatform {
  return new FakePlatform({
    actions: [action(id, sideeffect)],
    invoke: () => { throw Object.assign(new Error("It did not answer"), { code }); },
    script: [[tool("t1", name, { path: "a" }), done("tool_use")], [text("Done."), done()]],
  });
}

describe("a tool error that may pass", () => {
  it("tells the model to try a failed read once more", async () => {
    const p = failing("files.read.v1", "none", "timeout", "files__read__v1");
    await runTurn(p, { text: "Read it", options: opts() });
    expect(results(p)[0]).toContain("Error (timeout)");
    expect(results(p)[0]).toContain(AGAIN);
  });

  it("says nothing of the kind when the request itself was wrong", async () => {
    const p = failing("files.read.v1", "none", "not_found", "files__read__v1");
    await runTurn(p, { text: "Read it", options: opts() });
    expect(results(p)[0]).toContain("Error (not_found)");
    expect(results(p)[0]).not.toContain(AGAIN);
  });

  it("does not ask for a repeat of a call that changes something", async () => {
    const p = failing("files.write.v1", "local", "timeout", "files__write__v1");
    await runTurn(p, { text: "Write it", options: opts({ mode: "full" }) });
    expect(results(p).join("\n")).not.toContain(AGAIN);
  });
});
