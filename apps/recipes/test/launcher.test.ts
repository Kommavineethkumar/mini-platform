// "Search recipes" and "Show my routines" in Mini's launcher: the manifest's commands, and what a row can do.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { BUILTIN, type Recipe, type Routine } from "../src/core";
import { LAUNCHER_ROWS, recipesScreen, routinesScreen, runsAsIs } from "../src/launcherScreen";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const checked = (answer: unknown) => {
  expect(checkLauncherScreen(answer)).toBeNull();
  const s = answer as { items: LauncherItem[]; empty: { title: string } };
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const words = (i: LauncherItem | undefined) => i?.actions?.map((a) => a.title);
const recipe = (o: Partial<Recipe>) => ({ title: "Tidy up", mode: "ask", actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }], ...o }) as Recipe;

describe("Recipes in the launcher", () => {
  it("declares recipes and routines", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["recipes", "screen", "recipes.launcher.recipes.v1"], ["routines", "screen", "recipes.launcher.routines.v1"], ["set-up", "open", undefined]]);
  });

  it("lists one's own recipes first, and runs from the row only what needs nothing else", async () => {
    const { ctx } = fakeCtx();
    await worker["recipes.save.v1"]({ recipe: recipe({}) }, ctx);
    const { items } = checked(await worker["recipes.launcher.recipes.v1"](undefined, ctx));
    expect(items).toHaveLength(BUILTIN.length + 1);
    expect(items[0]).toMatchObject({ title: "Tidy up", tags: [{ text: "Mine" }] });
    expect(items[1]?.tags).toEqual([{ text: "Browser" }]);
    expect(words(items[0])).toEqual(["Open recipe", "Run recipe", "Delete recipe"]);
    expect(words(items[1])).not.toContain("Delete recipe");
    // One that has to ask something is opened on its form instead, as the row's first action.
    const asks = items.find((i: LauncherItem) => i.id === "summarise-page");
    expect(words(asks)).not.toContain("Run recipe");
    expect(asks?.actions?.[0]).toMatchObject({ do: "open", view: "main", params: { recipeId: "summarise-page" } });
    const saved = recipe({ prompt: "", inputs: [] });
    expect(runsAsIs(saved)).toBe(true);
    expect(runsAsIs({ ...saved, prompt: "Summarise." })).toBe(false);
    expect(runsAsIs({ ...saved, steps: [{ action: "notes.create.v1", ask: true }] })).toBe(false);
    expect(runsAsIs({ ...saved, inputs: [{ name: "url", label: "Page", type: "url", required: true }] })).toBe(false);
  });

  it("lists routines by what runs next, and pauses and resumes one", async () => {
    const { ctx } = fakeCtx({ actor: { kind: "user" } as never });
    expect(checked(await worker["recipes.launcher.routines.v1"](undefined, ctx)).empty.title).toBe("No routines yet");
    await worker["recipes.save.v1"]({ recipe: recipe({}) }, ctx);
    const make = async (label: string, every: string) => (await worker["recipes.routine.create.v1"]({ label, recipeId: "tidy-up", every, tzOffsetMinutes: 0 }, ctx)).routine;
    await make("Slow", "5h");
    const fast = await make("Fast", "10m");
    const rows = async () => checked(await worker["recipes.launcher.routines.v1"](undefined, ctx)).items;
    const before = await rows();
    expect(before.map((i) => i.title)).toEqual(["Fast", "Slow"]);
    expect(before[0]?.subtitle).toBe("Every 10 minutes");
    expect(words(before[0])).toEqual(["Open routine", "Run now", "Pause routine", "Delete routine"]);
    await worker["recipes.routine.pause.v1"]({ id: fast.id }, ctx);
    const after = await rows();
    expect(after.map((i) => i.title)).toEqual(["Slow", "Fast"]);
    expect(after[1]?.tags).toEqual([{ text: "Paused" }]);
    expect(words(after[1])).toContain("Resume routine");
  });

  it("stays a screen Mini can draw whole with a full page of long ones in any script", () => {
    const many = Array.from({ length: LAUNCHER_ROWS + 10 }, (_, i) => i);
    expect(checked(recipesScreen(many.map((i) => ({ ...recipe({ prompt: "", inputs: [], description: "字".repeat(900), title: `題\t${"漢".repeat(400)}`, icon: "Not an icon" }), id: `r${i}` })))).items).toHaveLength(LAUNCHER_ROWS);
    const routine = (i: number) => ({ id: `rt${i}`, recipeId: "x", label: `題\n${"漢".repeat(80)}`, inputs: {}, schedule: { kind: "cron", cron: "0 9 * * *" }, tzOffsetMinutes: 0, enabled: true, createdAt: i }) as unknown as Routine;
    expect(checked(routinesScreen(many.map(routine), () => undefined)).items).toHaveLength(LAUNCHER_ROWS);
  });
});
