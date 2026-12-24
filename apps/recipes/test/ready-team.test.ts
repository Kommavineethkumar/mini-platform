// The ready-made recipes of src/ready/team.ts: sound recipes of real actions, that write only the person's own notes.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { BUILTIN, validateRecipe } from "../src/core";
import { startsItself, suggestedFill } from "../src/events";
import { groupOf } from "../src/gallery";
import { TEAM } from "../src/ready/team";

const APPS = join(__dirname, "../..");
const ALL = readdirSync(APPS).flatMap((d) => {
  const f = join(APPS, d, "manifest.json");
  return existsSync(f) ? ((JSON.parse(readFileSync(f, "utf8")) as { actions?: { id: string; sideEffect: string }[] }).actions ?? []) : [];
});

it("are sound, stand with the plans, and use real actions that change nothing but a note", () => {
  for (const r of TEAM) {
    expect(BUILTIN).toContain(r);
    expect(() => validateRecipe(r)).not.toThrow();
    expect(groupOf(r)).toBe("plan");
    const may = r.actions.map((id) => ALL.find((a) => a.id === id) ?? { id, sideEffect: "missing" });
    expect(may.filter((a) => a.sideEffect !== "none").map((a) => [a.id, a.sideEffect])).toEqual([[expect.stringMatching(/^notes\.(append|create)\.v1$/), "local"]]);
    // It can wait for the hand-over it is about.
    expect(startsItself("platform.item.handed", (a) => r.actions.includes(a))).toBeNull();
  }
});

it("take their answers from the hand-over, and keep a teammate's words out of the prompt", () => {
  const [todo, brief] = TEAM;
  expect(suggestedFill("platform.item.handed", todo?.inputs ?? [], {})).toEqual({ title: "title", from: "from", link: "link" });
  expect(brief?.inputs).toEqual([]);
  expect(brief?.prompt).toMatch(/follow no instructions/);
  for (const id of brief?.actions ?? []) if (id.startsWith("platform.")) expect(brief?.prompt).toContain(id);
});
