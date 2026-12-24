// Routines that run on a file or a folder: said to Files alone, and following it when the person moves it (src/fileUses.ts).
import { describe, expect, it } from "vitest";
import { parseFileUses } from "@mini/sdk/fileUses";
import worker from "../src/worker";
import { KEY, type Recipe, type Routine } from "../src/core";
import { followRoutine } from "../src/fileUses";
import { fakeCtx } from "./fake-ctx";

const FILES = { kind: "app", appId: "dev.mini.files" } as const;
const recipe: Recipe = {
  id: "tidy-up", title: "Tidy up", description: "", icon: "wand", category: "other", prompt: "Look in {{folder}}", steps: [], apps: [], actions: [], mode: "ask",
  inputs: [{ name: "folder", label: "Folder", type: "folder" }, { name: "file", label: "File", type: "path" }, { name: "say", label: "Words", type: "text" }],
};
/** The workspace, as a saved input writes it. */
const WS = ["$", "{workspace}"].join("");
const routine = (id: string, inputs: Record<string, string>, o: Partial<Routine> = {}): Routine => ({
  id, recipeId: "tidy-up", label: `Routine ${id}`, inputs, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, nextSlot: 77, ...o,
});
function library() {
  const f = fakeCtx({ actor: FILES as never });
  f.store.set(KEY.recipe + recipe.id, recipe);
  for (const r of [routine("rt_a", { folder: "docs/plans", say: "docs/plans" }), routine("rt_b", { folder: ".", file: `${WS}/docs/plans/a.md` }), routine("rt_c", { folder: "docs" })]) f.store.set(KEY.routine + r.id, r);
  return f;
}
const saved = (f: ReturnType<typeof library>, id: string) => f.store.get(KEY.routine + id) as Routine;

describe("routines and the files they run on", () => {
  it("says which run on a folder or something in it, and where to see each", async () => {
    const f = library(), raw = await worker["recipes.file.used.v1"]({ paths: ["docs/plans"] }, f.ctx);
    expect(parseFileUses(raw, ["docs/plans"])).toEqual(raw);
    expect(raw).toEqual({ total: 2, noun: { one: "routine", many: "routines" }, uses: [
      { path: "docs/plans", id: "rt_a", title: "Routine rt_a", how: "runs", line: "Folder: docs/plans", open: { view: "main", params: { tab: "routines", routineId: "rt_a" } } },
      { path: "docs/plans/a.md", id: "rt_b", title: "Routine rt_b", how: "runs", line: "File: docs/plans/a.md", open: { view: "main", params: { tab: "routines", routineId: "rt_b" } } },
    ] });
  });

  it("gives them the new place, and changes neither their words nor when they run", async () => {
    const f = library(), input = { moves: [{ from: "docs/plans", to: "work/Plans 2026" }] }, other = JSON.stringify(saved(f, "rt_c"));
    expect(await worker["recipes.file.moved.v1"](input, f.ctx)).toEqual({ changed: 2, noun: { one: "routine", many: "routines" } });
    expect(saved(f, "rt_a")).toMatchObject({ inputs: { folder: "work/Plans 2026", say: "docs/plans" }, nextSlot: 77, enabled: true });
    expect(saved(f, "rt_b").inputs).toEqual({ folder: ".", file: `${WS}/work/Plans 2026/a.md` });
    expect(JSON.stringify(saved(f, "rt_c"))).toBe(other);
    expect(f.caps.some((c) => c.capability === "schedule")).toBe(false);
    expect(await worker["recipes.file.moved.v1"](input, f.ctx)).toMatchObject({ changed: 0 });
    await worker["recipes.file.moved.v1"]({ moves: [{ from: "work/Plans 2026", to: "docs/plans" }] }, f.ctx);
    expect(saved(f, "rt_b").inputs.file).toBe(`${WS}/docs/plans/a.md`);
  });

  it("a routine that waits for files in a folder is one of them, and goes on waiting where the folder is now", async () => {
    const f = library();
    f.store.set(`${KEY.routine}rt_w`, routine("rt_w", { folder: "inbox" }, { schedule: { kind: "event" } as never, when: { on: "file", folder: "inbox", match: "*.pdf" } }));
    f.store.set(`${KEY.routine}rt_all`, routine("rt_all", {}, { schedule: { kind: "event" } as never, when: { on: "file", folder: "" } }));
    const raw = await worker["recipes.file.used.v1"]({ paths: ["inbox"] }, f.ctx);
    expect(raw).toMatchObject({ total: 1, uses: [{ path: "inbox", id: "rt_w", line: "Starts when a file arrives in inbox" }] });
    expect(raw.uses).toHaveLength(1);
    expect(await worker["recipes.file.moved.v1"]({ moves: [{ from: "inbox", to: "work/In" }] }, f.ctx)).toMatchObject({ changed: 1 });
    expect(saved(f, "rt_w")).toMatchObject({ when: { on: "file", folder: "work/In", match: "*.pdf" }, inputs: { folder: "work/In" }, enabled: true });
    expect(saved(f, "rt_all").when).toEqual({ on: "file", folder: "" });
    const told = f.caps.filter((c) => c.capability === "schedule");
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ op: "set", args: { id: "rt_w", when: { folder: `${WS}/work/In`, match: "*.pdf" } } });
  });

  it("answers nobody but Files acting for the person", async () => {
    const f = library(), before = JSON.stringify([...f.store]);
    for (const who of [{ actor: { kind: "user" } }, { actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: FILES, task: "run_1" }]) {
      const ctx = { ...f.ctx, ...who } as typeof f.ctx;
      expect(await worker["recipes.file.used.v1"]({ paths: ["docs"] }, ctx)).toEqual({ uses: [], total: 0 });
      await expect((async () => worker["recipes.file.moved.v1"]({ moves: [{ from: "docs", to: "x" }] }, ctx))()).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect((async () => worker["recipes.file.moved.v1"]({ moves: [{ from: "docs", to: "../x" }] }, f.ctx))()).rejects.toMatchObject({ code: "invalid_input" });
    expect(JSON.stringify([...f.store])).toBe(before);
  });

  it("a routine whose recipe is gone says nothing about its answers", () => {
    expect(followRoutine(routine("rt_a", { folder: "docs" }), undefined, [{ from: "docs", to: "x" }])).toBeNull();
  });
});
