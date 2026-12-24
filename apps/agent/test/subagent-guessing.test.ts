// A sub-agent that gave up is a failed attempt for its parent: handing a hopeless search to helpers must not hide it from the guess check.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { CompleteRequest } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const NOTE = "Stop guessing";
const tails = (p: FakePlatform) => p.requests.map((r: CompleteRequest) => r.tail ?? "");

/** A parent that delegates `rounds` different tasks one after another, each child ending as `child` scripts it. */
function delegating(rounds: number, child: (i: number) => Script[]): Script[] {
  const script: Script[] = [];
  for (let i = 0; i < rounds; i++) {
    script.push([tool(`d${i}`, "delegate", { task: `Look in place ${i}`, maxSteps: 1 }), done("tool_use")]);
    script.push(...child(i));
  }
  script.push([text("I could not find it."), done()]);
  return script;
}

describe("sub-agents that gave up count as failed attempts", () => {
  it("tells the parent to stop guessing after most of its helpers stopped early", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      // Each child spends its only step on a tool call, so it stops at its step limit without an answer, and says so.
      script: delegating(6, (i) => [[tool(`c${i}`, "notes__list__v1", {}), done("tool_use")], [text("Not found so far."), done()]]),
    });
    const r = await runTurn(p, { text: "Find it", options: opts() });
    const steps = r.run.steps.filter((s) => s.virtual === "delegate");
    expect(steps).toHaveLength(6);
    expect(tails(p).some((t) => t.includes(NOTE))).toBe(true);
  });

  it("stays quiet while the helpers finish their work", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      script: delegating(6, (i) => [[text(`Nothing in place ${i}.`), done()]]),
    });
    const r = await runTurn(p, { text: "Find it", options: opts() });
    expect(r.run.steps.filter((s) => s.virtual === "delegate")).toHaveLength(6);
    expect(tails(p).some((t) => t.includes(NOTE))).toBe(false);
  });
});
