// The runs of a list are kept together, however many (src/listRuns.ts), so each of them and all of them can be undone.
import { describe, expect, it } from "vitest";
import { KEY, type RunRecord } from "../src/core";
import { lastList, readListPart } from "../src/listRuns";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const ACTIONS = [
  { id: "files.copy.v1", appId: "dev.mini.files", sideEffect: "local", title: "Copy" },
  { id: "files.trash.v1", appId: "dev.mini.files", sideEffect: "local", title: "Trash" },
];
const setUp = async (actor: unknown = { kind: "app", appId: "dev.mini.recipes" }) => {
  const f = fakeCtx({ actor: actor as never, actions: ACTIONS, invoke: (a, i) => a === "files.copy.v1" ? { path: `${i.path} copy`, big: "x".repeat(5000), undo: { action: "files.trash.v1", input: { path: `${i.path} copy` } } } : { item: {} } });
  await worker["recipes.save.v1"]({ recipe: { id: "r", title: "R", mode: "ask", steps: [{ action: "files.copy.v1", input: { path: "{{p}}" } }], actions: ["files.copy.v1"], inputs: [{ name: "p", label: "P", type: "path" }] } as never }, f.ctx);
  const run = (list: string, n: number) => worker["recipes.run.v1"]({ id: "r", inputs: { p: `f${n}` }, list: { id: list, n, name: `File ${n}` } }, f.ctx) as Promise<RunRecord>;
  return { f, run, kept: () => (f.store.get(`${KEY.listRuns}r`) ?? []) as RunRecord[] };
};

describe("the runs of a list", () => {
  it("keeps all fifty beside the twenty runs by hand, cut short, and undoes the first of them", async () => {
    const { f, run, kept } = await setUp();
    const first = await run("a", 0);
    for (let n = 1; n < 50; n++) await run("a", n);
    expect(f.store.get(KEY.recent)).toHaveLength(20);
    expect(kept()).toHaveLength(50);
    expect(JSON.stringify(kept()).length).toBeLessThan(60_000);
    const out = await worker["recipes.run.undo.v1"]({ runId: first.id, recipeId: "r" }, f.ctx);
    expect(out.undone).toEqual([0]);
    expect(f.invoked.at(-1)).toEqual({ action: "files.trash.v1", input: { path: "f0 copy" } });
    expect(kept().at(-1)?.undone?.steps).toEqual([0]);
    expect((await worker["recipes.run.undo.v1"]({ runId: first.id, recipeId: "r" }, f.ctx)).undone).toEqual([]); // never twice
  });
  it("keeps only the last list, shows the last try of each thing, and goes with the recipe", async () => {
    const { f, run, kept } = await setUp();
    await run("a", 0);
    await run("b", 0); await run("b", 1); const again = await run("b", 0);
    expect(kept().map((r) => r.list?.id)).toEqual(["b", "b", "b"]);
    const last = lastList(kept());
    expect(last?.rows.map((r) => r.name)).toEqual(["File 0", "File 1"]);
    expect(last?.rows[0]?.run?.id).toBe(again.id);
    await worker["recipes.delete.v1"]({ id: "r" }, f.ctx);
    expect(f.store.has(`${KEY.listRuns}r`)).toBe(false);
  });
  it("is only for the person and Recipes itself, and only when it is said right", async () => {
    const agent = await setUp({ kind: "agent", agentId: "x" });
    await agent.run("a", 0);
    expect(agent.kept()).toEqual([]);
    for (const bad of [undefined, "a", { id: "a" }, { id: "a b", n: 0, name: "x" }, { id: "a", n: -1, name: "x" }, { id: "a", n: 0.5, name: "x" }]) expect(readListPart(bad)).toBeUndefined();
    expect(readListPart({ id: "a", n: 0, name: " a\nb " })).toEqual({ id: "a", n: 0, name: "a b" });
    expect(lastList("x")).toBeNull();
  });
});
