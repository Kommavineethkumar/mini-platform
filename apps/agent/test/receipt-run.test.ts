// A receipt in a run (core/receipt.ts in core/loop.ts): the tool is loaded when it is looked for, a card number the model wrote
// is out of the call before anything is kept, and only a chat the person is in has it.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { toolGuides } from "../src/core/prompt";
import { RECEIPT_REVIEW } from "../src/core/receipt";
import { filterActions } from "../src/core/tools";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { installedActions } from "./harness-eval/tasks/world";

const ALL = installedActions();
const names = (p: FakePlatform, n: number) => (p.requests[n]!.tools ?? []).map((t) => t.name);
const TOOL = "agent__receipt__review__v1";

describe("a receipt in a run", () => {
  it("is not in every request, is found by its words, and keeps no card number", async () => {
    const p = new FakePlatform({
      actions: ALL,
      script: [
        [tool("t1", "find_tools", { queries: ["add a receipt to spending"] }), done("tool_use")],
        [tool("t2", TOOL, { shop: "Shoe Shop, VISA ****4242", total: 80, what: "Shoes paid with 4242 4242 4242 4242" }), done("tool_use")],
        [text("Ready to check."), done()],
      ],
      invoke: () => ({ status: "ok", output: { review: { id: "r", rows: [], currency: {} }, message: "Ready." } }),
    });
    const r = await runTurn(p, { text: "Sort this", options: opts({ mode: "read" }) });
    expect(names(p, 0)).not.toContain(TOOL);
    expect(names(p, 1)).toContain(TOOL);
    expect(p.invocations.at(-1)).toMatchObject({ action: RECEIPT_REVIEW, input: { shop: "Shoe Shop, VISA", total: 80 } });
    expect(JSON.stringify([r.run, r.conversation, p.requests, p.invocations, [...(p.store as unknown as { data?: Map<string, unknown> }).data?.entries() ?? []]])).not.toMatch(/4242/);
    expect(r.run.status).toBe("done");
  });

  it("points to the card beside the tools that would add each entry", () => {
    const offered = filterActions(ALL, { mode: "full", cards: true });
    expect(toolGuides(["spending.add.v1"], offered, "full").join()).toContain(TOOL);
    expect(toolGuides(["notes.create.v1"], offered, "full").join()).not.toContain(TOOL);
    expect(toolGuides(["spending.add.v1"], filterActions(ALL, { mode: "full" }), "full").join()).not.toContain(TOOL);
  });

  it("is only for a chat the person is in", async () => {
    const actions = [action(RECEIPT_REVIEW)];
    expect(filterActions(actions, { mode: "read", cards: true }).length).toBe(1);
    expect(filterActions(actions, { mode: "full" }).length).toBe(0);
    const p = new FakePlatform({ actions, script: [[text("ok"), done()]] });
    await runTurn(p, { text: "hi", options: opts({ triggerSource: "schedule" }) });
    expect(names(p, 0)).not.toContain(TOOL);
  });
});
