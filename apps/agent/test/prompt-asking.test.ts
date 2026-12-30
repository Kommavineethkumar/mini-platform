import { describe, expect, it } from "vitest";
import { systemPrompt } from "../src/core/prompt";
import { opts } from "./fake";

// What the person already asked for is done, not asked about again: Mini's own card asks when a change needs a yes.
describe("asking in chat", () => {
  const RULE = "Change only what was asked, without asking again in chat.";
  it.each(["ask", "full"] as const)("in %s mode, makes the change and leaves approvals to Mini", (mode) => {
    const prompt = systemPrompt(opts({ mode }), []);
    expect(prompt).toContain(RULE);
    expect(prompt).toMatch(/approval[;:] Mini asks/);
    expect(prompt).toContain("list the choices and ask which one before changing anything");
  });
  it("says nothing of it when Mini may only look", () => {
    expect(systemPrompt(opts({ mode: "read" }), [])).not.toContain(RULE);
  });
});
