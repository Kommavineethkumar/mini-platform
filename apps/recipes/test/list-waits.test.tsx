// @vitest-environment happy-dom
// A list and what waits for somebody: a recipe that stops to ask the person can't be part of one, also not through a recipe
// that it runs (src/runsAnother.ts), and a question to the team stays in sight with its answers while a list is set up.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunRecord } from "../src/core";
import { stopsBelow } from "../src/runsAnother";
import { askedFor } from "../src/teamAsks";
import { api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import type { Team } from "../src/ui/useTeam";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const base = { description: "", icon: "wand", category: "other", prompt: "", mode: "ask", apps: ["dev.mini.notes"], actions: ["notes.create.v1", "recipes.run.v1"], createdAt: 1 } as const;
const WHAT = { name: "what", label: "What", type: "text", required: true } as const;
const note = (text: string) => ({ action: "notes.create.v1", label: text, input: { text: `${text} {{what}}` } });
const runs = (id: string) => ({ action: "recipes.run.v1", label: "Run the other", input: { id, inputs: { what: "{{what}}" } } });
const recipe = (id: string, title: string, steps: Recipe["steps"]): Recipe => ({ ...base, apps: [...base.apps], actions: [...base.actions], id, title, inputs: [WHAT], steps });
const INNER = recipe("inner", "Asks", [note("Before"), { action: "recipes.question.v1", label: "Keep it?", input: { question: "Keep it?", kind: "yesno" } }, note("After")]);
const OUTER = recipe("outer", "Outer", [note("First"), runs("inner")]);
const all = [INNER, OUTER, recipe("top", "Top", [runs("outer")]), recipe("loop", "Loop", [runs("loop")]), recipe("plain", "Plain", [note("Only")])];
const find = async (id: string) => all.find((r) => r.id === id);

describe("a recipe that runs one that stops for the person", () => {
  it("is found however far down, and a recipe that runs itself ends the search", async () => {
    expect(await stopsBelow(OUTER, find)).toBe("it runs “Asks”, where “Keep it?” waits for your answer, at every run");
    expect(await stopsBelow(all[2] as Recipe, find)).toContain("“Asks”");
    expect(await stopsBelow(all[3] as Recipe, find)).toBeUndefined();
    expect(await stopsBelow(recipe("x", "X", [runs("plain"), runs("gone")]), find)).toBeUndefined();
    expect(await stopsBelow(recipe("x", "X", [runs("s")]), async () => ({ ...INNER, title: "Sends", steps: [{ ...note("Send"), ask: true }] }))).toContain("“Send” asks you first");
  });
  const rig = () => {
    const f = fakeCtx({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }, { id: "recipes.run.v1", appId: "dev.mini.recipes", sideEffect: "local" }],
      invoke: (a, input) => (a === "recipes.run.v1" ? worker["recipes.run.v1"](input, f.ctx) : { id: "n" }) as never });
    for (const r of all) f.store.set(KEY.recipe + r.id, r);
    return f;
  };
  it("does not start it in a list, whatever the step is given, so no question waits", async () => {
    const f = rig();
    const out = await worker["recipes.run.v1"]({ id: "outer", inputs: { what: "a" }, list: { id: "l", n: 0, name: "a" } }, f.ctx);
    expect(out.steps[1]).toMatchObject({ status: "error", error: "It can’t run for a list: it runs “Asks”, where “Keep it?” waits for your answer, at every run. Run it for one thing at a time." });
    expect(f.invoked.map((i) => i.action)).toEqual(["notes.create.v1"]);
    expect(f.store.get(KEY.waitingRuns)).toBeUndefined();
  });
  it("tells the person of its question once, as the one they ran, unless the sheet that ran it asks", async () => {
    const f = rig();
    await worker["recipes.run.v1"]({ id: "outer", inputs: { what: "a" } }, { ...f.ctx, actor: { kind: "user" } as never });
    const told = f.caps.filter((c) => c.capability === "notify" && c.op === "toast").map((c) => c.args.text);
    expect(told).toEqual([`${all[1]?.title} is waiting for your answer: Keep it?`]);
    f.caps.length = 0;
    await worker["recipes.run.v1"]({ id: "outer", inputs: { what: "a" } }, f.ctx);
    await worker["recipes.run.v1"]({ id: "inner", inputs: { what: "a" } }, f.ctx); // the sheet that ran it asks
    expect(f.caps.some((c) => c.capability === "notify")).toBe(false);
    expect((f.store.get(KEY.recent) as RunRecord[])[0]?.status).toBe("waiting");
  });
});

describe("in the sheet", () => {
  let root: HTMLElement;
  afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
  const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); });
  const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
  const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`Missing ${t}: ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
  const fill = (v: string) => act(() => { const a = root.querySelector("textarea"); if (!a) throw new Error("No field"); a.value = v; a.dispatchEvent(new Event("input", { bubbles: true })); });
  const show = async (r: Recipe, team?: Team) => {
    vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
    vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
    vi.spyOn(mini.kv, "set").mockResolvedValue();
    vi.spyOn(api, "actions").mockResolvedValue([{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Create", sideEffect: "local" }, { id: "recipes.run.v1", appId: "dev.mini.recipes", title: "Run", sideEffect: "local" }]);
    vi.spyOn(api, "allRecipes").mockResolvedValue(all);
    root = document.body.appendChild(document.createElement("div"));
    await act(() => render(<Detail recipe={r} installed={new Set(["dev.mini.notes", "dev.mini.recipes"])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} {...(team ? { team } : {})} />, root));
    await settle();
  };

  it("says so once, before anything runs, and keeps the list as it was typed", async () => {
    const run = vi.spyOn(api, "run").mockRejectedValue(new Error("must not run"));
    await show(OUTER);
    await press("Run for a list…"); await fill("a\nb"); await press("Run 2 times");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("It can’t run for a list: it runs “Asks”, where “Keep it?” waits for your answer, at every run. Run it for one thing at a time.");
    expect(root.querySelector("textarea")?.value).toBe("a\nb");
    expect(run).not.toHaveBeenCalled();
  });

  it("shows what the team was asked for an input that stays the same, takes its answers, and says whose words they are at every run", async () => {
    const r: Recipe = { ...recipe("t", "T", [note("N")]), inputs: [WHAT, { name: "about", label: "About", type: "text" }] };
    const asks = [{ key: "ask~q_1~me", by: "You", mine: true, at: 1, text: "What is it about?", on: askedFor(r, { name: "about" }), answers: [{ key: "a1", by: "Kim", text: "The garden", mine: false, at: 2 }] }];
    const run = vi.spyOn(api, "run").mockResolvedValue({ id: "r", recipeId: "t", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "", steps: [] });
    await show(r, { id: "t1", name: "Studio", phase: "open", canWrite: true, offline: false, asks, recipes: [], results: [], runners: [], suggestions: [], own: () => undefined, origin: () => undefined } as never);
    await press("Run for a list…");
    expect(root.textContent).toContain("You asked Studio: “What is it about?”");
    await press("Use these answers");
    await fill("a\nb"); await press("Run 2 times");
    expect(run.mock.calls.map((c) => [c[1], c[4]])).toEqual([[{ what: "a", about: "Kim: The garden" }, ["about"]], [{ what: "b", about: "Kim: The garden" }, ["about"]]]);
  });
});
