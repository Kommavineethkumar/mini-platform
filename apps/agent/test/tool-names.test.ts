// Tool names in prompt text are the names the model can call; the allow-list matches real action ids; the effect note survives long descriptions.
import { describe, expect, it } from "vitest";
import { systemPrompt } from "../src/core/prompt";
import { buildTools, filterActions, sanitizeToolName } from "../src/core/tools";
import { action, opts } from "./fake";

const answer = action("browser.prompt.answer.v1", "external", "browser");
const dismiss = action("browser.prompt.dismiss.v1", "none", "browser");

describe("tool names in the prompt", () => {
  it("names the browser prompt tools by their callable names, never the dotted ids", () => {
    const text = systemPrompt(opts(), [answer, dismiss]);
    const tools = buildTools([answer, dismiss], { mode: "full" });
    expect(tools.byName.has(sanitizeToolName(answer.id))).toBe(true);
    expect(text).toContain((tools.nameOf.get(answer.id) ?? "?"));
    expect(text).toContain((tools.nameOf.get(dismiss.id) ?? "?"));
    expect(text).not.toMatch(/browser\.prompt\.(answer|dismiss)\.v1/);
  });

  it("names every tool in the prompt by a name present in the tool map", () => {
    const text = systemPrompt(opts({ research: true }), [answer, dismiss]);
    const names = new Set(buildTools([answer, dismiss], { mode: "full" }).byName.keys());
    const dotted = text.match(/\b[a-z]+(\.[a-z_]+)+\.v\d+\b/g) ?? [];
    expect(dotted).toEqual([]);
    for (const n of text.match(/\b[a-z]+(__[a-z_]+)+__v\d+\b/g) ?? []) expect(names.has(n)).toBe(true);
  });
});

describe("allow-list", () => {
  it("lets an allowed action through whatever characters its id has", () => {
    const odd = action("my-app.do thing.v1", "external", "my-app");
    const long = action(`bigapp.${"x".repeat(80)}.v1`, "local", "bigapp");
    const out = filterActions([odd, long], { mode: "full", allowedActions: [odd.id, long.id] }).map((a) => a.id);
    expect(out).toEqual([odd.id, long.id]);
  });

  it("does not let a tool name stand in for a different action id", () => {
    const a = action("notes.create.v1", "local", "notes");
    const b = action("notes__create__v1", "local", "notes");
    const out = filterActions([a, b], { mode: "full", allowedActions: ["notes.create.v1"] }).map((x) => x.id);
    expect(out).toEqual(["notes.create.v1"]);
  });
});

describe("effect note", () => {
  it("survives a very long description", () => {
    const a = { ...action("files.wipe.v1", "destructive", "files"), title: "Wipe", description: "x".repeat(3000) };
    const spec = buildTools([a], { mode: "full" }).specs[0];
    expect(spec.description.length).toBeLessThanOrEqual(1024);
    expect(spec.description).toContain("[files.wipe.v1]");
    expect(spec.description).toContain("Deletes, overwrites, spends or pushes");
  });
});
