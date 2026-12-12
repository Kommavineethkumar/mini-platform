import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The request card is the kit's .mini-approval grid wearing the Agent's .req class for its wash. agent.css loads after the
// kit, and .req is a flex row: without this rule the card's head, cells, inputs and actions squeeze side by side.
describe("agent.css and the approval card", () => {
  it("keeps the kit card a grid when it wears .req", () => {
    const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.req\.mini-approval\s*\{[^}]*display:\s*grid/);
  });
});
