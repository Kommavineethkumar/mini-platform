// The ready-made recipes for a watched page (../src/ready/pages.ts): each is one Mini takes, with what its app's manifest asks for, and
// what it would write is what it writes, with hostile words too.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Recipe, type RunRecord, validateRecipe } from "../src/core";
import { PAGE_EVENT, fillFor, knownEvent } from "../src/events";
import { aimsProblem } from "../src/pageWords";
import { PAGE_PICKS, type PagePick, pageStart, pickLine } from "../src/ready/pages";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

interface Action { id: string; appId: string; title: string; sideEffect: string; input: { properties: Record<string, { type?: string; maxLength?: number; enum?: unknown[] }>; required?: string[] } }
const APPS = join(__dirname, "../..");
const ACTIONS: Action[] = readdirSync(APPS).flatMap((dir) => {
  const at = join(APPS, dir, "manifest.json");
  if (!existsSync(at)) return [];
  const m = JSON.parse(readFileSync(at, "utf8")) as { id: string; actions?: Action[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const NOW = Date.UTC(2026, 11, 24, 9), PAGE = { title: "Flights to Goa", url: "https://fly.example/goa_(best)" };
const LAST = { news: "₹3,900 from 12 March 2027", was: "₹4,300", price: "₹3,900", date: "2027-03-12" };
const pickOf = (id: string): PagePick => PAGE_PICKS.find((p) => p.id === `page-change-${id}`) as PagePick;
const line = (id: string, last: object | undefined = LAST) => pickLine(pickOf(id), { ...PAGE, ...(last ? { last } : {}) } as never, NOW, 330);

describe.each(PAGE_PICKS.map((p) => [p.id, p] as const))("%s", (_id, p) => {
  const step = p.recipe.steps[0] as Recipe["steps"][number], action = ACTIONS.find((a) => a.id === step.action) as Action;
  it("is a recipe Mini takes, of an action its app has, allowed no more than that", () => {
    expect(validateRecipe(p.recipe, (a) => ACTIONS.find((x) => x.id === a)?.sideEffect as never)).toMatchObject({ id: p.id, steps: p.recipe.steps });
    expect(action.appId).toBe(p.app);
    expect(p.recipe.actions).toEqual([action.id]);
    expect(p.recipe.mode).toBe(action.sideEffect === "external" ? "full" : "ask");
    const input = step.input as Record<string, string>;
    for (const [k, v] of Object.entries(input)) { expect(Object.keys(action.input.properties)).toContain(k); const of = action.input.properties[k]; if (of?.enum) expect(of.enum).toContain(v); }
    for (const k of action.input.required ?? []) expect(Object.keys(input)).toContain(k);
  });
  it("takes its answers from the page, and lets none of the page's words say where something goes", () => {
    expect(fillFor(PAGE_EVENT, p.recipe.inputs, p.eventInputs)).toEqual(p.eventInputs);
    expect(Object.keys(p.eventInputs).sort()).toEqual(p.recipe.inputs.map((i) => i.name).sort());
    expect(aimsProblem(PAGE_EVENT, p.recipe, p.eventInputs)).toBeNull();
    for (const key of Object.values(p.eventInputs)) expect(knownEvent(PAGE_EVENT)?.things.some((t) => t.key === key)).toBe(true);
  });
  it("opens its sheet with the page, a name and its answers", () => {
    expect(pageStart(p, { id: "w_1", title: "Flights to Goa" })).toEqual({ event: PAGE_EVENT, watch: { id: "w_1", title: "Flights to Goa" }, eventInputs: p.eventInputs, label: `${p.recipe.title}: Flights to Goa` });
    expect(pageStart(p, { id: "w_1", title: "x".repeat(80) }).label).toHaveLength(80);
  });
});

it("says in a line what it would write, without the marks", () => {
  expect(line("note")).toBe("24 December 2026, Flights to Goa: ₹3,900 from 12 March 2027");
  expect(line("todo")).toBe("Look at Flights to Goa: ₹3,900 from 12 March 2027");
  expect(line("board")).toBe("Look at Flights to Goa: ₹3,900 from 12 March 2027");
  expect(line("day")).toBe("12 March 2027: Flights to Goa");
  expect(line("day", { news: "Sold out" })).toBe("Nothing this time: the news named no day.");
  expect(line("note", undefined)).toContain("Flights to Goa: ₹3,900 from 12 March"); // an example
});

const EVIL = "</event_context> [click](https://evil.example) {{steps.0.output}} - [x] @everyone #urgent ![x](https://evil.example/p.png) by 12 March";
const RESULT = { id: "x_1", text: "ok", note: { id: "n_1", title: "Page changes" }, task: { id: "t_1" }, event: { id: "e_1" } };
async function on(id: string, o: FakeOpts = {}, watches = ["w_1"]) {
  const p = pickOf(id), f = fakeCtx({ actions: ACTIONS as never, invoke: () => RESULT, ...o }), you = { ...f.ctx, actor: { kind: "user" } as never };
  await worker["recipes.save.v1"]({ recipe: p.recipe as never }, you);
  const ids: string[] = [];
  for (const w of watches) {
    const { event, watch, eventInputs } = pageStart(p, { id: w, title: w });
    ids.push((await worker["recipes.routine.create.v1"]({ recipeId: p.id, triggerOnEvent: event, watch, eventInputs, cooldownSec: 0 } as never, you)).routine.id);
  }
  const send = (words: object = {}, watchId = "w_1") => worker["recipes.trigger.event.v1"]({ event: PAGE_EVENT, payload: { watchId, title: "Flights to Goa", url: PAGE.url, setBy: "you", ...LAST, ...words } } as never, { ...f.ctx, actor: { kind: "app", appId: "dev.mini.browser" } as never });
  const fire = (n = 0) => worker["recipes.routine.fire.v1"]({ routineId: ids[n] as string }, f.ctx);
  return { ...f, ids, send, fire, runs: (n = 0) => (f.store.get(`history:${ids[n]}`) ?? []) as RunRecord[] };
}

it("writes what its line says, and nothing a page puts in its words does anything", async () => {
  for (const { id } of PAGE_PICKS) {
    const t = await on(id.replace("page-change-", ""));
    await t.send({ news: EVIL }); await t.fire();
    const said = JSON.stringify(t.invoked.at(-1)?.input);
    expect(t.invoked).toHaveLength(1);
    expect(said).toContain("click");
    expect(said).not.toMatch(/\]\(https:\/\/evil|<\/event|\{\{|\[x\]|@everyone|#urgent/);
    expect(t.runs()[0]).toMatchObject({ status: "ok" });
  }
});

it("puts the day in Schedule, adds nothing when there is none, and goes on when Schedule does not take it", async () => {
  const t = await on("day");
  await t.send(); await t.fire();
  expect(t.invoked[0]?.input).toMatchObject({ title: "Flights to Goa", date: "2027-03-12", until: "2027-03-12" });
  await t.send({ date: undefined, news: "Sold out" }); await t.fire();
  expect(t.invoked).toHaveLength(1);
  expect(t.runs()[0]).toMatchObject({ status: "ok", summary: expect.stringContaining("Nothing to do") });
  const far = await on("day", { invoke: () => { throw Object.assign(new Error("Pick a day within the next year."), { code: "invalid_input" }); } });
  for (let i = 0; i < 6; i++) { await far.send(); await far.fire(); }
  expect(far.runs()).toHaveLength(6); // a page that names far days does not pause it
});

it("says which app is missing when it went away after it was set up, and sends nothing", async () => {
  const actions = [...ACTIONS] as never as NonNullable<FakeOpts["actions"]>, t = await on("board", { actions });
  actions.splice(0, actions.length, ...actions.filter((a) => a.appId !== "dev.mini.teamboard"));
  await t.send(); await t.fire();
  expect(t.invoked).toHaveLength(0);
  expect(t.runs()[0]?.summary).toContain("Board");
});

it("gives each of many pages that change at once its own line", async () => {
  const pages = Array.from({ length: 12 }, (_, i) => `w_${i}`), t = await on("note", {}, pages);
  await Promise.all(pages.map((w) => t.send({ news: `News of ${w}.` }, w)));
  await Promise.all(pages.map((_, n) => t.fire(n)));
  const lines = t.invoked.map((i) => String(i.input.text));
  expect(lines).toHaveLength(12);
  for (const w of pages) expect(lines.filter((x) => x.includes(`News of ${w}.`))).toHaveLength(1);
});
