// Agents choose an action by its words, so each one says its own thing (docs/dev/AGENT_ACTIONS.md, "Rules for an action").
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const { actions } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; title: string; description: string }[] };

describe("the words of Focus' actions", () => {
  it("no two actions share a title or a description", () => {
    expect(new Set(actions.map((a) => a.title)).size).toBe(actions.length);
    expect(new Set(actions.map((a) => a.description)).size).toBe(actions.length);
  });
  it("names no action that Focus does not have", () => {
    const ids = new Set(actions.map((a) => a.id));
    for (const a of actions) for (const [named] of a.description.matchAll(/focus\.[a-z.]+\.v\d+/g)) expect(ids.has(named), `${a.id} names ${named}`).toBe(true);
  });
});
