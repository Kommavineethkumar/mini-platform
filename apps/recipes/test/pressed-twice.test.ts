// "Run" on two surfaces at once, or again on a card that has not caught up, runs the recipe once (src/pressedTwice.ts).
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { KEY, type Recipe, type RunRecord } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const TIDY = { id: "tidy", title: "Tidy up", description: "", icon: "folder", category: "notes", inputs: [{ name: "where", label: "Where", type: "text", default: "desk" }], steps: [{ action: "files.list.v1", input: {} }], prompt: "", actions: ["files.list.v1"], mode: "ask", builtin: false } as unknown as Recipe;
async function made(o: { fails?: boolean } = {}) {
  let ran = 0;
  const f = fakeCtx({ actor: { kind: "user" } as never, actions: [{ id: "files.list.v1", appId: "dev.mini.files", sideEffect: "none" }], invoke: async () => { ran++; await new Promise((r) => setTimeout(r, 10)); if (o.fails) throw new Error("The disk is full."); return { files: [] }; } });
  await f.ctx.cap("storage.kv", "set", { key: `${KEY.recipe}tidy`, value: TIDY });
  const press = (input: Record<string, unknown> = {}) => worker["recipes.run.v1"]({ id: "tidy", ...input }, f.ctx);
  return { ...f, press, ran: () => ran };
}

describe("one recipe pressed twice", () => {
  it("runs once when two places press it at the same moment, and can run again after", async () => {
    const t = await made();
    const [a, b] = await Promise.allSettled([t.press({ since: Date.now() }), t.press()]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect([a, b].find((x) => x.status === "rejected")).toMatchObject({ reason: { code: "conflict", message: "It is running already." } });
    expect(t.ran()).toBe(1);
    await t.press();
    expect(t.ran()).toBe(2);
  });
  it("leaves out a press on a card made before the last run, not one on a card made after it", async () => {
    const t = await made(), drawn = Date.now() - 1000;
    await t.press({ since: drawn });
    await expect(t.press({ since: drawn })).rejects.toMatchObject({ code: "conflict", message: "It ran a moment ago. Press again to run it once more." });
    expect(t.ran()).toBe(1);
    const card = await worker["recipes.widget.run.v1"]({ recipe: "tidy" }, t.ctx);
    await t.press(card.actions?.[0]?.input as Record<string, unknown>);
    expect(t.ran()).toBe(2);
  });
  it("runs for other answers at the same time, and lets go of its place when a run fails", async () => {
    const t = await made({ fails: true });
    await Promise.all([t.press({ inputs: { where: "attic" } }), t.press({ inputs: { where: "cellar" } })]);
    await t.press({ inputs: { where: "attic" } });
    expect(t.ran()).toBe(3);
    expect([...t.store.keys()].filter((k) => k.startsWith("run-press:"))).toEqual([]);
  });
  it("a routine's Run now on an old card is left out, and says so when it is running", async () => {
    const at = Date.now();
    const f = fakeCtx({ actor: { kind: "user" } as never, schedule: { onRun: () => ({ started: false, skipped: true, reason: "already_running" }) } });
    const put = (key: string, value: unknown) => f.ctx.cap("storage.kv", "set", { key, value });
    await put(`${KEY.routine}rt_1`, { id: "rt_1", label: "Tidy", recipeId: "tidy", inputs: {}, enabled: true, schedule: { kind: "daily", time: "09:00" }, tzOffsetMinutes: 0, createdAt: 1 });
    f.sched.set("rt_1", { id: "rt_1" });
    await put(`${KEY.history}rt_1`, [{ id: "x", recipeId: "tidy", at, durationMs: 1, via: "manual", status: "ok", summary: "", steps: [] } satisfies RunRecord]);
    await expect(worker["recipes.routine.run.v1"]({ id: "rt_1", since: at - 5 }, f.ctx)).rejects.toMatchObject({ code: "conflict" });
    await expect(worker["recipes.routine.run.v1"]({ id: "rt_1", since: at + 5 }, f.ctx)).rejects.toMatchObject({ message: "It is running already." });
    expect(await worker["recipes.routine.run.v1"]({ id: "rt_1" }, f.ctx)).toMatchObject({ skipped: true });
  });
});
