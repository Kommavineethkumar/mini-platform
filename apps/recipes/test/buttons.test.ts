// Buttons (src/button.ts, src/ready/buttons.ts, src/followRun.ts): what makes a recipe one, that every ready-made one can be
// saved and only uses what its apps declare, and the line Mini's window reads for the step a run is at.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUTTON_TONES, asButton, asksLine, buttonInfo, buttonsOf, nextTone, notButton, readButton } from "../src/button";
import { validateRecipe } from "../src/core";
import { followRun, stepLine } from "../src/followRun";
import { READY_BUTTONS } from "../src/ready/buttons";

const APPS = ["focus", "notes", "schedule", "spending", "browser", "countdowns", "habits"];
const declared = new Map(APPS.flatMap((a) => {
  const m = JSON.parse(readFileSync(new URL(`../../${a}/manifest.json`, import.meta.url), "utf8")) as { id: string; actions: { id: string; input?: { properties?: Record<string, unknown>; required?: string[] } }[] };
  return m.actions.map((x) => [x.id, { app: m.id, props: Object.keys(x.input?.properties ?? {}), required: x.input?.required ?? [] }] as const);
}));

describe("a recipe as a button", () => {
  const [a, b] = READY_BUTTONS;
  it("reads only a colour it knows", () => {
    expect(readButton({ tone: "teal", at: 5 })).toEqual({ tone: "teal", at: 5 });
    expect(readButton({ tone: "url(x)", at: "no" })?.tone ?? "blue").toBe(BUTTON_TONES[0]);
    expect(readButton("yes")).toBeUndefined();
  });
  it("lists the buttons in their order, and gives a new one a colour used least", () => {
    const all = [asButton(a, "blue", 2), notButton(a), asButton(b, "teal", 1)];
    expect(buttonsOf(all).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(["blue", "teal"]).not.toContain(nextTone(all));
  });
  it("says what it asks", () => {
    expect(asksLine([])).toBe("");
    expect(asksLine([{ label: "Which day?" }, { label: "Title" }, { label: "Place" }])).toBe("Asks: Which day, Title and 1 more");
  });
  it("tells the command bar its steps, their apps and what is missing", () => {
    const info = buttonInfo({ ...a, button: { tone: "red", at: 1 } }, (s) => s.label ?? "", (id) => declared.get(id)?.app, ["Focus"], "dev.mini.focus");
    expect(info).toMatchObject({ title: a.title, tone: "red", needs: ["Focus"], get: "dev.mini.focus", steps: a.steps.map((s) => ({ label: s.label })) });
  });
});

describe("ready-made buttons", () => {
  for (const r of READY_BUTTONS) it(`${r.title}: uses several apps, by actions and fields they have`, () => {
    expect(validateRecipe(r)).toMatchObject({ id: r.id, button: { tone: r.button?.tone } });
    expect(r.apps.length).toBeGreaterThan(1);
    for (const s of r.steps) {
      const d = declared.get(s.action);
      if (s.action.startsWith("recipes.text.")) continue; // Recipes' own small steps
      expect(d, s.action).toBeDefined();
      expect(r.apps).toContain(d?.app);
      for (const k of Object.keys(s.input ?? {})) expect(d?.props, `${s.action} ${k}`).toContain(k);
      for (const k of d?.required ?? []) expect(Object.keys(s.input ?? {}), `${s.action} needs ${k}`).toContain(k);
    }
    expect(JSON.stringify(r.steps)).toMatch(/\{\{steps\.0\.output|\{\{\w+\}\}/);
  });
});

it("puts each step on the recipe's row in order, and never fails the run", async () => {
  const seen: string[] = [];
  const f = followRun({ id: "x", title: "X", steps: [{ action: "a" }, { action: "b" }] }, 1, async (e) => { seen.push(e.subtitle ?? ""); if (seen.length === 1) throw new Error("away"); });
  f.at(0); f.at(1); f.at(2);
  await f.done();
  expect(seen).toEqual([stepLine(0, 2), stepLine(1, 2)]);
  expect(seen[1]).toBe("Step 2 of 2");
});
