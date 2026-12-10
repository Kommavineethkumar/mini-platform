// A reply that ends by announcing an action, with no tool call behind it, gets one nudge to act or say what was not done.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { CompleteRequest } from "../src/core/types";
import { PROMISED, promisesAction } from "../src/core/unresolved";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const nudges = (p: FakePlatform) => p.requests.filter((r: CompleteRequest) => JSON.stringify(r.messages).includes(PROMISED)).length;
const platform = (script: Script[]) => new FakePlatform({ actions: [action("files.write.v1", "local")], script });

describe("promisesAction", () => {
  it.each([
    "I can save a note for you. Let me do that now.",
    "I'll read the file first.",
    "Sure, I will create the event now.",
    "The file is missing.\nI'm going to search for it:",
  ])("sees an announced action in %j", (reply) => {
    expect(promisesAction(reply)).toBe(true);
  });

  it.each([
    "Saved the note that says hello.",
    "Let me know if you want anything else.",
    "I'll wait for your answer before changing anything.",
    "I'll need the note's exact title to share it.",
    "Shall I create it? I will do it now if so?",
    "I said I'll do it, and it is done.",
    "",
  ])("leaves %j alone", (reply) => {
    expect(promisesAction(reply)).toBe(false);
  });
});

describe("a reply that ends on an announced action", () => {
  it("is nudged once, and the call is then made", async () => {
    const p = platform([
      [text("I can save a note for you. Let me do that now."), done()],
      [tool("t", "files__write__v1", { text: "hello" }), done("tool_use")],
      [text("Saved the note."), done()],
    ]);
    const r = await runTurn(p, { text: "Save a note", options: opts({ mode: "full" }) });
    expect(r.run.status).toBe("done");
    expect(p.invocations.map((i) => i.action)).toEqual(["files.write.v1"]);
    expect(nudges(p)).toBeGreaterThanOrEqual(1);
  });

  it("is not nudged a second time", async () => {
    const p = platform([
      [text("Let me do that now."), done()],
      [text("Let me try again."), done()],
    ]);
    const r = await runTurn(p, { text: "Save a note", options: opts({ mode: "full" }) });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(2);
  });

  it("leaves a finished answer alone", async () => {
    const p = platform([[text("There is nothing to save."), done()]]);
    await runTurn(p, { text: "Save a note", options: opts({ mode: "full" }) });
    expect(p.requests).toHaveLength(1);
    expect(nudges(p)).toBe(0);
  });
});
