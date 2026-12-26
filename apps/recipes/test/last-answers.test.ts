// The last answers of a recipe: which are kept, which never, and that the worker drops them and no action shows them.
import { describe, expect, it } from "vitest";
import { KEY, type Recipe, type RecipeInput } from "../src/core";
import { answersLine, answersToKeep, inputsShape, readAnswers, secretInput, secretValue } from "../src/lastAnswers";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const input = (name: string, more: Partial<RecipeInput> = {}): RecipeInput => ({ name, label: name, type: "text", ...more });
const recipe = (inputs: RecipeInput[], more: Partial<Recipe> = {}): Recipe => ({
  id: "weekly", title: "Weekly", description: "", icon: "wand", category: "notes", inputs, prompt: "",
  steps: [{ action: "notes.create.v1", input: {} }], apps: [], actions: ["notes.create.v1"], mode: "ask", createdAt: 5, ...more,
});

describe("what is remembered", () => {
  it("the typed answers, not blank ones or defaults", () => {
    const r = recipe([input("team"), input("city", { default: "Oslo" }), input("note")]);
    expect(answersToKeep(r, { team: " Design ", city: "Oslo", note: "" })?.values).toEqual({ team: "Design" });
    expect(answersToKeep(r, { team: "", city: "Oslo" })).toBeNull();
  });
  it.each(["password", "apiKey", "API key", "PIN", "Access token", "Card number", "IBAN", "Door code", "Passwort", "Contraseña", "密码"])("never an input called %s", (label) => {
    expect(secretInput({ name: "x", label })).toBe(true);
  });
  it.each(["Page address", "Team", "Country code", "Shipping", "Key people"])("an input called %s is fine", (label) => {
    expect(secretInput({ name: "x", label })).toBe(false);
  });
  it.each([
    `sk-${"a1b2c3d4".repeat(4)}`, `ghp_${"A1b2".repeat(10)}`, "password=hunter22", "https://a.test/?token=abc", "https://me:pw@a.test/",
    `https://hooks.slack.com/services/T0/B0/${"x".repeat(8)}`, "4111 1111 1111 1111", "Zk3vQ8mN2pLx7RtY", `Bearer ${"abcd1234".repeat(3)}`,
  ])("never a value like a secret (%#)", (v) => { expect(secretValue(v)).toBe(true); });
  it.each(["https://docs.example.com/document/d/1AbCdEfGh2IjKlMnOpQrStUv/edit", "release-notes-2026-december", "src/components/Button2.tsx", "Ana and Ben", "+47 400 00 000"])("%s is fine", (v) => {
    expect(secretValue(v)).toBe(false);
  });
  it("keeps the rest when one answer is a secret or too long, and bounds them all", () => {
    const r = recipe([input("team"), input("password"), input("text")]);
    expect(answersToKeep(r, { team: "Design", password: "x", text: "y".repeat(1001) })?.values).toEqual({ team: "Design" });
    const many = recipe(Array.from({ length: 8 }, (_, i) => input(`i${i}`)));
    const kept = answersToKeep(many, Object.fromEntries(many.inputs.map((i) => [i.name, "z ".repeat(450)])));
    expect(Object.values(kept?.values ?? {}).join("").length).toBeLessThanOrEqual(4000);
  });
});

describe("what is read back", () => {
  const TONE = input("tone", { type: "choice", options: ["a", "b"] });
  const r = recipe([input("team"), TONE]);
  const kept = answersToKeep(r, { team: "Design", tone: "b" });
  it("the answers of the same inputs", () => {
    expect(readAnswers(kept, r)).toEqual({ team: "Design", tone: "b" });
    expect(answersLine(r, { team: "Design", tone: "b" })).toBe("Design · b");
  });
  it("nothing when the inputs changed, the recipe was made again, or it is not what was stored", () => {
    expect(readAnswers(kept, recipe([input("team", { label: "Which team" }), TONE]))).toBeNull();
    expect(readAnswers(kept, { ...r, createdAt: 6 })).toBeNull();
    for (const bad of [null, 1, "x", [], { ...kept, v: 2 }, { ...kept, values: null }]) expect(readAnswers(bad, r)).toBeNull();
    expect(readAnswers({ ...kept, values: { team: 3, tone: "c", other: "x", password: "y" } }, r)).toBeNull();
    expect(readAnswers({ ...kept, values: { team: "password=hunter22", tone: "b" } }, r)).toEqual({ tone: "b" });
  });
});

describe("the worker", () => {
  const SAVED = { title: "Weekly", steps: [{ action: "notes.create.v1", input: { text: "{{team}}" } }], actions: ["notes.create.v1"], inputs: [{ name: "team", label: "Team", type: "text" }] };
  const made = async () => {
    const c = fakeCtx({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }) });
    const { recipe: r } = await worker["recipes.save.v1"]({ recipe: SAVED } as never, c.ctx);
    const key = KEY.last + r.id;
    c.store.set(key, answersToKeep(r, { team: "Canary team" }));
    return { ...c, r, key };
  };
  it("keeps them when only the title changes, and drops them when the inputs do", async () => {
    const { ctx, store, r, key } = await made();
    await worker["recipes.save.v1"]({ recipe: { ...r, title: "Weekly note" } } as never, ctx);
    expect(store.has(key)).toBe(true);
    await worker["recipes.save.v1"]({ recipe: { ...r, inputs: [{ name: "team", label: "Group", type: "text" }] } } as never, ctx);
    expect(store.has(key)).toBe(false);
  });
  it("drops them with the recipe, and an undone delete does not bring them back", async () => {
    const { ctx, store, r, key } = await made();
    const { undo } = await worker["recipes.delete.v1"]({ id: r.id }, ctx) as { undo?: { input?: unknown } };
    expect(store.has(key)).toBe(false);
    await worker["recipes.restore.v1"](undo?.input as never, ctx);
    expect(store.has(key)).toBe(false);
  });
  it("drops them when an earlier version with other inputs comes back", async () => {
    const { ctx, store, r } = await made();
    const saved = await worker["recipes.save.v1"]({ recipe: { ...r, inputs: [{ name: "team", label: "Group", type: "text" }] } } as never, ctx) as { recipe: Recipe; undo?: { input?: unknown } };
    const key = KEY.last + r.id;
    store.set(key, answersToKeep(saved.recipe, { team: "Canary team" }));
    await worker["recipes.restore.v1"](saved.undo?.input as never, ctx);
    expect(store.has(key)).toBe(false);
  });
  it("no reading action shows them", async () => {
    const { ctx } = await made();
    const read = Object.entries(worker).filter(([id]) => /\.(list|kept|widget|launcher|activity)\b|\.launcher\./.test(id));
    expect(read.length).toBeGreaterThan(4);
    for (const [id, fn] of read) {
      const out = await Promise.resolve((fn as (i: unknown, c: unknown) => unknown)({}, ctx)).catch((e: unknown) => String(e));
      expect(JSON.stringify(out ?? null), id).not.toContain("Canary team");
    }
  });
  it("the shape of a changed built-in recipe does not depend on when it was changed", () => {
    expect(inputsShape(recipe([input("a")], { builtin: true, createdAt: 9 }))).toBe(inputsShape(recipe([input("a")], { builtin: true })));
  });
});
