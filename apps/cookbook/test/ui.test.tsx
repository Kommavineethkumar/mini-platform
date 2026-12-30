// @vitest-environment happy-dom
// The real view on the real worker: `mini.call` runs the action on the test host, as Mini would.
import { applyMotion } from "@mini/kit";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, params: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  apps: [] as unknown, notes: [] as { text: string }[], timers: [] as { name: string; minutes: number }[], changed: [] as string[], gone: false, opened: [] as unknown[], handoff: undefined as unknown, answer: null as Promise<void> | null,
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    if (action === "notes.create.v1") { await h.answer; h.notes.push(input as { text: string }); return { id: `n_${h.notes.length}` }; }
    if (action === "platform.timer.start.v1") { const t = input as { name: string; minutes: number }; h.timers.push(t); return { id: `t${h.timers.length}`, nextAt: Date.now() + t.minutes * 60_000 }; }
    if (action === "platform.timer.change.v1" || action === "platform.reminder.remove.v1") {
      const i = input as { id: string; do?: string }; h.changed.push(`${i.do ?? "remove"} ${i.id}`);
      if (h.gone) throw Object.assign(new Error("That timer is not there any more."), { code: "not_found" });
      return i.do === "pause" ? { id: i.id, nextAt: null, leftMs: 300_000 } : { id: i.id, nextAt: Date.now() + (i.do === "add" ? 11 : 5) * 60_000 };
    }
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: { call, typed: () => ({ call }), on, onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); }, context: { workspace: "local:ws_1" }, request: async () => h.apps, ui: { setTitle: (_name: string, state?: string) => { h.title = state; }, openView: (o: unknown) => { h.opened.push(o); } } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const emit = async (name: string, e: unknown): Promise<void> => { for (const fn of h.listeners.get(name) ?? []) fn(e); await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle(); };
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const add = async (name: string, ingredients: string[] = ["2 onions"], over = {}): Promise<string> => (await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name, ingredients, steps: ["Chop.", "Fry for 10 minutes.", "Eat."], ...over })).dish.id;

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  Object.assign(h, { title: "", params: {}, refuse: null, copied: "", apps: [], notes: [], opened: [], handoff: undefined, answer: null }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select, [role=option]")];
const fits = (e: Element, name: string | RegExp): boolean => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e)));
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => fits(e, name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string | RegExp): boolean => controls().some((e) => fits(e, name));
const press = async (name: string | RegExp): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** A key as the browser gives it: Enter presses the button that has the focus, and sends the form of a field. */
const key = async (k: string, init: KeyboardEventInit = {}): Promise<void> => {
  const at = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    if (!at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })) || k !== "Enter") return;
    if (at.tagName === "BUTTON") at.click();
    if (at.tagName === "INPUT") at.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};
const text = (): string => document.body.textContent ?? "";
const h1 = (): string | undefined => document.querySelector('h1, [role="heading"][aria-level="1"]')?.textContent ?? undefined;
const focused = (): string => nameOf(document.activeElement ?? document.body);
const rows = (): string[] => [...document.querySelectorAll("[data-dish]")].map((e) => e.querySelector(".words")?.textContent ?? "");
const items = (): string[] => [...document.querySelectorAll("[data-item]")].map((e) => `${e.hasAttribute("data-ticked") ? "x " : ""}${[...e.querySelectorAll(".item-text > *")].map((s) => s.textContent).join(", ")}`);

describe("dishes", () => {
  it("finds the list as it was left when Back is pressed: what was searched for, how far down, and the dish itself", async () => {
    for (let i = 1; i <= 70; i++) await add(`Soup ${String(i).padStart(2, "0")}`);
    await add("Paneer and peas");
    // Coming near the end of the rows draws the next ones, as scrolling does.
    vi.stubGlobal("IntersectionObserver", class { constructor(private readonly met: (e: { isIntersecting: boolean }[]) => void) {} observe() { this.met([{ isIntersecting: true }]); } disconnect() {} });
    try {
      await open();
      await write("Search by name, ingredient or tag", "soup");
      expect(rows()).toHaveLength(70);
      const page = document.querySelector(".cookbook") as HTMLElement;
      page.scrollTop = 3100;
      await press(/^Soup 68/);
      expect([h1(), page.scrollTop]).toEqual(["Soup 68", 0]);
      vi.stubGlobal("IntersectionObserver", undefined); // Back must not wait for the rows to be scrolled to again
      await press("All dishes");
      expect([(find("Search by name, ingredient or tag") as HTMLInputElement).value, rows().length, page.scrollTop]).toEqual(["soup", 70, 3100]);
      expect(focused()).toMatch(/^Soup 68/);
      // Another tab is another start: the whole list, from its top.
      await press("This week"); await press("Dishes");
      expect([(find("Search by name, ingredient or tag") as HTMLInputElement).value, rows()[0]]).toEqual(["", "Paneer and peas"]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("plans a first week with its shopping list from the dishes that are ticked, and takes it all back", async () => {
    await open();
    expect(h1()).toBe("What is for dinner this week?");
    expect(has("Paste a whole recipe")).toBe(true);
    expect([...document.querySelectorAll<HTMLInputElement>(".picks input")].map((i) => i.checked)).toEqual([true, true, true, true, true, false, false, false]);
    await press(/^Paneer and peas/);
    await press("Plan 4 dinners");
    expect(document.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("This week");
    expect([...document.querySelectorAll(".meal .words")].map((e) => e.textContent)).toEqual(["Red lentil soup with lemon", "Egg fried rice", "Tomato pasta with basil", "Black bean tacos"]);
    expect(text()).toMatch(/Planned 4 dinners for 2\. \d+ things? to buy\./);
    await press("Show list");
    expect(items().length).toBeGreaterThan(15);
    await press("Dishes");
    expect(rows()).toHaveLength(4);
  });
  it("leaves nothing of the first week behind after Undo", async () => {
    await open();
    await press("Plan 5 dinners");
    await press("Undo");
    await press("Dishes");
    expect(h1()).toBe("What is for dinner this week?");
    await press("Shopping");
    expect(items()).toEqual([]);
  });
  it("shows the picks when Mini asks for the first step, also from the empty week, and leaves a cookbook alone", async () => {
    await open();
    await press("This week");
    await press("Pick dishes");
    expect(h1()).toBe("What is for dinner this week?");
    await press("This week");
    await emit("params", { startWith: "first" });
    expect(focused()).toMatch(/^Red lentil soup/);
    await press("Plan 5 dinners"); await press("Shopping");
    await emit("params", { startWith: "first" });
    expect(document.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Shopping");
  });
  it("keeps tags, notes and the link under More details, open when one of them has a value", async () => {
    await open(); await press("Add dish");
    const more = () => find(/^More details/);
    expect(more().getAttribute("aria-expanded")).toBe("false");
    await press(/^More details/); await write("Tags", "quick"); await write("Name", "Dal"); await press("Add dish");
    await press("More"); await press("Edit dish");
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect((find("Tags") as HTMLInputElement).value).toBe("quick");
  });

  it("writes one down, says what is missing beside its field, and shows it", async () => {
    await open();
    await press("Add dish");
    expect(focused()).toBe("Name");
    await press("Add dish");
    expect(text()).toContain("Give the dish a name.");
    expect(focused()).toBe("Name");
    await write("Name", "Palak paneer");
    await write("Ingredients, one on each line", "- 200 g paneer, cubed\n\n1 egg + 1 yolk");
    expect(text()).toContain("2 ingredients. 1 line could not be read and is kept as written.");
    await write("Steps, one on each line", "1. Fry.\n2. Eat.");
    await write("Tags", "quick, green");
    await press("Add dish");
    expect(h1()).toBe("Palak paneer");
    expect([...document.querySelectorAll(".ingredients li")].map((e) => e.textContent)).toEqual(["200 g paneer, cubed", "1 egg + 1 yolk"]);
    expect([...document.querySelectorAll(".steps li")].map((e) => e.textContent)).toEqual(["Fry.", "Eat."]);
    await key("Escape");
    expect(rows()).toEqual(["Palak paneer"]);
    expect(focused()).toMatch(/^Palak paneer/);
  });
  it("shows what was read from a pasted recipe, and saves it only then", async () => {
    await open();
    await press("Paste a whole recipe");
    expect(focused()).toBe("The whole recipe");
    await press("Read it");
    expect(text()).toContain("Paste the recipe first.");
    await write("The whole recipe", "Toast\nServes 1\nIngredients\n2 slices bread\nMethod\nToast it.");
    await press("Read it");
    expect((find("Name") as HTMLInputElement).value).toBe("Toast");
    expect((find("Serves") as HTMLInputElement).value).toBe("1");
    expect(h.host.kv.size).toBe(0);
    await write("Name", "Plain toast");
    await press("Save dish");
    expect(h1()).toBe("Plain toast");
  });
  it("saves only what was changed in the form, so that what the Agent changed meanwhile stays", async () => {
    const { dish: { id } } = await h.host.run(worker, "cookbook.dish.add.v1", { name: "Dal", ingredients: ["For the pan", "1 onion"], steps: ["Fry."], notes: "old" }) as { dish: { id: string } };
    await open(); await press(/^Dal/); await press("More"); await press("Edit dish");
    await write("Name", "Dal fry");
    await h.host.run(worker, "cookbook.dish.update.v1", { id, notes: "from Asha", steps: ["Fry slowly."], ingredients: ["For the pan", "2 onions"] });
    await press("Save dish");
    expect(h.host.kv.get(`dish:${id}`)).toMatchObject({ name: "Dal fry", notes: "from Asha", steps: ["Fry slowly."], ingredients: ["For the pan", "2 onions"] });
  });
  it("asks before it loses what was typed", async () => {
    await open();
    await press("Add dish");
    await write("Name", "Dal");
    await key("Escape");
    expect(text()).toContain("Leave without saving?");
    await press("Keep editing");
    expect((find("Name") as HTMLInputElement).value).toBe("Dal");
    await key("Escape"); await press("Discard");
    expect(h1()).toBe("What is for dinner this week?");
  });
  it("changes the amounts for more people and leaves the saved dish alone", async () => {
    const id = await add("Dal", ["1 cup dal", "2 onions"]);
    await open({ dish: id });
    await press("Increase"); await press("Increase");
    expect(text()).toContain("1½ cups dal"); expect(text()).toContain("3 onions");
    await press("Back to 4");
    expect(text()).toContain("1 cup dal");
    expect((h.host.kv.get(`dish:${id}`) as { serves: number }).serves).toBe(4);
  });
  it("finds by ingredient and by tag", async () => {
    for (const n of ["A", "B", "C", "D", "E"]) await add(n);
    await add("Soup", ["1 kg pumpkin"], { tags: ["winter"] });
    await open();
    await write("Search by name, ingredient or tag", "pumpkin");
    expect(rows()).toEqual(["Soup"]); expect(h1()).toBe("1 dish found");
    await write("Search by name, ingredient or tag", "pie");
    await press("Show all dishes");
    expect(rows()).toHaveLength(6);
    await press(/^winter/);
    expect(rows()).toEqual(["Soup"]);
  });
  it("deletes from the list with a way back, and the focus stays in the list", async () => {
    await add("Dal"); await add("Pie");
    await open();
    await press("More for Dal"); await press("Delete dish");
    expect(rows()).toEqual(["Pie"]);
    expect(focused()).toBe("More for Pie");
    await press("Undo");
    expect(rows()).toEqual(["Dal", "Pie"]);
  });
  it("shows the link as a link that opens elsewhere, and copies the dish as text", async () => {
    await open({ dish: await add("Dal", ["1 cup dal"], { source: "https://www.example.com/dal" }) });
    const a = document.querySelector("a");
    expect([a?.textContent, a?.getAttribute("href"), a?.getAttribute("rel")]).toEqual(["example.com/dal", "https://www.example.com/dal", "noopener noreferrer"]);
    await press("Copy the link"); expect(h.copied).toBe("https://www.example.com/dal");
    await press("More"); await press("Copy as text"); expect(h.copied).toMatch(/^Dal\nServes 4\n.*\n\nIngredients\n- 1 cup dal/);
  });
});

describe("what is planned around today", () => {
  const plan = (dish: string, date: string): Promise<unknown> => run("cookbook.week.plan.v1", { dish, date });
  const choose = async (label: string, value: string): Promise<void> => { const e = find(label) as HTMLSelectElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };

  it("puts first what was not planned lately, says when each was, and keeps the search", async () => {
    const ids: Record<string, string> = {};
    for (const n of ["Aloo gobi", "Bean soup", "Chole", "Dal", "Egg rice", "Fish curry"]) ids[n] = await add(n, ["1 onion"], n === "Dal" ? { minutes: 15 } : n === "Chole" ? { minutes: 40 } : {});
    await plan(ids["Aloo gobi"] as string, "2026-12-20"); await plan(ids["Bean soup"] as string, "2026-12-27"); await plan(ids.Chole as string, "2026-12-10");
    await open();
    const subs = (): string[] => [...document.querySelectorAll("[data-dish]")].map((e) => (e.textContent ?? "").replace(/\s+/g, " "));
    expect(rows()).toEqual(["Aloo gobi", "Bean soup", "Chole", "Dal", "Egg rice", "Fish curry"]);
    expect(subs()[1]).toContain("Planned for Sunday");
    expect(subs()[0]).not.toContain("Last planned");
    await choose("Order of the dishes", "lately");
    expect(rows()).toEqual(["Dal", "Egg rice", "Fish curry", "Chole", "Aloo gobi", "Bean soup"]);
    expect(subs()[4]).toContain("Last planned Sunday");
    await choose("Order of the dishes", "quick");
    expect(rows()).toEqual(["Dal", "Chole", "Aloo gobi", "Bean soup", "Egg rice", "Fish curry"]);
    await press(/^Chole/);
    expect(document.querySelector(".about")?.textContent).toContain("Last planned Thursday");
  });

  it("offers to write down a dish that is not there, with the words as its name", async () => {
    for (const n of ["A", "B", "C", "D", "E", "F"]) await add(`Soup ${n}`);
    await open();
    await write("Search by name, ingredient or tag", " lemon  rice ");
    await press("Add “lemon rice”");
    expect([h1(), (find("Name") as HTMLInputElement).value]).toEqual(["Add dish", "Lemon rice"]);
    expect(focused()).toMatch(/^Ingredients/);
    // Nothing was typed in the form, so it can be left without a question.
    await key("Escape");
    expect((find("Search by name, ingredient or tag") as HTMLInputElement).value).toBe(" lemon  rice ");
  });

  it("begins with the first day that has nothing yet, and says what the others have", async () => {
    const dal = await add("Dal"), soup = await add("Soup");
    await plan(soup, "2026-12-24"); await plan(soup, "2026-12-25"); await run("cookbook.week.plan.v1", { text: "Eating out", date: "2026-12-25" });
    await open({ dish: dal });
    await press("Plan");
    const day = document.querySelector('[role=dialog] select') as HTMLSelectElement, said = [...day.options].map((o) => o.textContent);
    expect(day.value).toBe("2026-12-26");
    expect(said.slice(0, 3)).toEqual(["Today, 24 December: Soup", "Tomorrow, 25 December: Soup and 1 more", "Saturday 26 December"]);
  });

  it("goes on with the next empty day of the week until none is left", async () => {
    const dal = await add("Dal"), soup = await add("Soup");
    await plan(soup, "2026-12-25");
    for (const d of ["27", "28", "29", "30"]) await plan(soup, `2026-12-${d}`);
    await open({ tab: "week" });
    await press("Plan something for today");
    await press(/^Dal/);
    await press("Add and plan Saturday");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Plan Saturday");
    expect(focused()).toBe("A dish, or a few words of your own");
    // The last empty day: a line of one's own ends it.
    await press("Eating out");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    const { days } = await run<{ days: { meals: { name: string; dish: string | null }[] }[] }>("cookbook.week.get.v1", {});
    expect(days.map((d) => d.meals.map((m) => m.name).join())).toEqual(["Dal", "Soup", "Eating out", "Soup", "Soup", "Soup", "Soup"]);
    expect(days[0]?.meals[0]?.dish).toBe(dal);
  });

  it("asks for a note once a dish is finished, and adds it under those that are there", async () => {
    const id = await add("Dal", ["200 g lentils"], { steps: ["Boil."], notes: "From Meena" });
    await open({ dish: id, cook: true });
    await press("Finish");
    expect(text()).toContain("Dal is done.");
    await press("Add a note"); await press("Add note");
    expect(text()).toContain("Write a few words first.");
    await write("Note", " Less salt "); await press("Add note");
    expect(document.querySelector(".notes .lines")?.textContent).toBe("From Meena\nLess salt");
    await press("Undo");
    expect(document.querySelector(".notes .lines")?.textContent).toBe("From Meena");
  });
});

describe("cooking", () => {
  it("brings the next step into sight below a long list of ingredients", async () => {
    await open({ dish: await add("Dal", ["1 cup dal"]), cook: true });
    const shown: (string | null | undefined)[] = [];
    const was = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { shown.push(this.querySelector(".cook-text")?.textContent); };
    try { await press("1 cup dal"); expect(shown).toEqual([]); await press("Next step"); expect(shown).toEqual(["Fry for 10 minutes."]); } finally { HTMLElement.prototype.scrollIntoView = was; }
  });
  it("goes step by step with the arrow keys, ticks ingredients, and keeps its place", async () => {
    await open({ dish: await add("Dal", ["1 cup dal", "2 onions"]), cook: true });
    expect(text()).toContain("Step 1 of 3");
    await key("ArrowLeft"); await key("ArrowRight");
    expect(text()).toContain("Step 2 of 3"); expect(document.querySelector(".cook-text")?.textContent).toBe("Fry for 10 minutes.");
    await press("1 cup dal");
    expect(text()).toContain("1 of 2 ticked");
    await key("Escape"); await press("Carry on cooking");
    expect(text()).toContain("Step 2 of 3"); expect(text()).toContain("1 of 2 ticked");
    await press("Next step"); await press("Finish");
    expect(h1()).toBe("Dal"); expect(has("Cook")).toBe(true);
    await press("Cook");
    expect(text()).toContain("Step 1 of 3");
    await press("All steps");
    expect(document.querySelectorAll(".cook-all li")).toHaveLength(3);
  });
  it("can be finished with all steps on screen too, which clears the ticks for the next time", async () => {
    await open({ dish: await add("Dal", ["1 cup dal", "2 onions"]), cook: true });
    await press("1 cup dal"); await press("All steps");
    expect(text()).toContain("1 of 2 ticked"); expect(controls().filter((e) => nameOf(e) === "Finish")).toHaveLength(1);
    await press("Finish"); expect(h1()).toBe("Dal");
    await press("Cook"); expect(text()).not.toContain("ticked"); expect(text()).toContain("Step 1 of 3");
  });
  it("starts a timer for a time a step names, and says when it is up, also after going to another step", async () => {
    h.timers = [];
    const dal = await add("Dal", ["1 cup dal"]);
    await open({ dish: dal, cook: true }); await press("Next step");
    expect(text()).toContain("Fry for 10 minutes."); expect(has("Start a timer for 10 minutes")).toBe(false);
    await press("Stop cooking"); await act(async () => { render(null, root); }); h.apps = [{ id: "dev.mini.platform", enabled: true }];
    await open({ dish: dal, cook: true });
    h.refuse = "timer"; await press("Start a timer for 10 minutes");
    expect(text()).toContain("Mini is not answering."); expect(h.timers).toEqual([]);
    h.refuse = null; await press("Start a timer for 10 minutes");
    expect(h.timers).toEqual([{ name: "Dal, step 2", minutes: 10 }]); expect(text()).toContain("Timer for 10 minutes is up at"); expect(text()).not.toContain("not answering");
    await press("Next step"); expect(text()).not.toContain("is up at"); await press("All steps");
    expect(text()).toContain("Timer for 10 minutes is up at"); expect(has("Start a timer for 10 minutes")).toBe(false);
    // Done with it: its timers are not in the bar of the next dish.
    await press("Finish");
  });
  const curry = (): Promise<string> => add("Curry", ["2 tbsp oil", "1 onion, chopped", "400 g tinned tomatoes"], { serves: 2, steps: ["Heat half of the oil and fry the onion for 8 minutes.", "Add the tomatoes and the rest of the oil.", "Serve."] });
  const needs = (): string[] => [...document.querySelectorAll(".needs li, .needs-line li")].map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim());
  it("says how much goes in at each step, for as many as they cook for", async () => {
    await open({ dish: await curry(), cook: true });
    expect(needs()).toEqual(["1 tbsp oil half of it", "1 onion chopped"]);
    expect(text()).not.toContain("The times in the steps");
    await write("People", "4");
    expect(text()).toContain("The times in the steps are for 2. A larger pot takes longer.");
    expect(text()).toContain("Ingredients for 4"); expect(needs()).toEqual(["2 tbsp oil half of it", "2 onions chopped"]);
    await press("Next step"); expect(needs()).toEqual(["800 g tinned tomatoes", "oil some of the 4 tbsp"]);
    await press("Next step"); expect(needs()).toEqual([]);
    // The number of people stays with their place, and is let go once the dish is done.
    await press("Stop cooking"); await press("All dishes"); await press("Carry on cooking Curry"); expect(text()).toContain("Ingredients for 4");
    await press("Finish"); await press("Cook"); expect(text()).toContain("Ingredients for 2");
    await press("All steps"); expect(needs()).toHaveLength(4);
  });
  it("keeps every timer in sight, and pauses, adds to and stops it", async () => {
    Object.assign(h, { timers: [], changed: [], gone: false, apps: [{ id: "dev.mini.platform", enabled: true }] });
    await open({ dish: await curry(), cook: true });
    await press("Start a timer for 8 minutes"); await press("Next step");
    const bar = (): string => document.querySelector(".timer-bar")?.textContent ?? "";
    expect(bar()).toContain("8:00"); expect(bar()).toContain("Step 1");
    await press("Pause the timer for Step 1"); expect(bar()).toContain("5:00"); expect(bar()).toContain("paused");
    await press("Go on with the timer for Step 1"); await press("+1 min for Step 1"); expect(bar()).toContain("11:00");
    await press(/^Step 1: 11 minutes left$/); expect(text()).toContain("Step 1 of 3");
    await press("Another timer"); await press("3 minutes"); expect(h.timers.at(-1)).toEqual({ name: "Curry, step 1", minutes: 3 }); expect(document.querySelectorAll(".timer-bar li")).toHaveLength(2);
    await press("Stop the timer for Step 1"); expect(document.querySelectorAll(".timer-bar li")).toHaveLength(1);
    expect(h.changed).toEqual(["pause t1", "resume t1", "add t1", "remove t2"]);
    // Stopped in Mini meanwhile: it goes from here too.
    h.gone = true; await press("Pause the timer for Step 1"); expect(document.querySelector(".timer-bar")).toBeNull();
  });
  it("shows a dish in other measures, on its page and while cooking, and as written again", async () => {
    const id = await add("Bread", ["2 cups flour", "8 oz butter", "1 tsp salt"], { serves: 2, steps: ["Heat the oven to 350°F.", "Rub the butter into the flour in a 9 inch tin.", "Bake."] });
    await open({ dish: id }); expect(text()).toContain("2 cups flour"); expect(text()).not.toContain("Show as written");
    await press("More"); await press(/^Measures/); await press(/^Metric/);
    expect(text()).toContain("about 240 g flour"); expect(text()).toContain("225 g butter"); expect(text()).toContain("Heat the oven to 180 °C."); expect(text()).toContain("in a 23 cm tin"); expect(text()).toContain("Turned into metric measures. “About” means the weight of a cup");
    await press("More"); await press("Copy as text"); expect(h.copied).toContain("- 225 g butter");
    // More people, still metric; the dish itself stays as it was written.
    await write("Serves", "4"); expect(text()).toContain("450 g butter"); expect((await run<{ dish: { ingredients: { text: string }[] } }>("cookbook.dish.get.v1", { id })).dish.ingredients[1]?.text).toBe("8 oz butter");
    await press("Cook"); expect(text()).toContain("Heat the oven to 180 °C."); await press("Next step"); expect(needs()).toEqual(["450 g butter", "480 g flour"]);
    await press("Show as written"); expect(needs()).toEqual(["1 lb butter", "4 cups flour"]); expect(text()).not.toContain("Turned into"); await press("Next step"); await press("Finish");
  });
  it("says what to use instead, what is missing first, from the dish and while cooking", async () => {
    await run("cookbook.pantry.add.v1", { text: "Milk, Lemon juice, Eggs" });
    const id = await add("Pancakes", ["2 eggs", "250 ml buttermilk", "200 g flour"], { serves: 2, steps: ["Mix.", "Fry."] });
    await open({ dish: id }); await press("More"); await press("Use something else");
    const swaps = (): string[] => [...document.querySelectorAll(".swaps > li")].map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(swaps()).toHaveLength(2); expect(swaps()[0]).toMatch(/^250 ml buttermilk Not at home250 ml milk and 16 ml lemon juice At homeHas milk\.Stir/); expect(swaps()[1]).toMatch(/^2 eggs2 tbsp ground flaxseed/);
    await press("Done"); expect(document.querySelector(".swaps")).toBeNull();
    // For more people while cooking, and without what they leave out.
    await run("cookbook.avoid.change.v1", { add: ["dairy"] });
    await press("Cook"); await write("People", "4"); await press("Run out of something?"); expect(swaps()).toHaveLength(1); expect(swaps()[0]).toContain("4 tbsp ground flaxseed"); await press("Done");
    await press("Next step"); await press("Finish");
  });
  it("says when to start each dish of today to eat at a chosen time, and reminds them", async () => {
    Object.assign(h, { timers: [], apps: [{ id: "dev.mini.platform", enabled: true }] });
    const dal = await add("Slow dal", ["1 cup dal"], { minutes: 90 }), rice = await add("Plain rice", ["1 cup rice"], { minutes: 25 });
    await run("cookbook.week.plan.v1", { date: "2026-12-24", dish: rice });
    await open({ dish: dal }); await press("More"); await press("When to start");
    const starts = (): string[] => [...document.querySelectorAll(".starts li")].map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(starts()).toHaveLength(2); expect(starts()[0]).toMatch(/^(5:30 PM|17:30)Slow dal/); expect(starts()[1]).toMatch(/^(6:35 PM|18:35)Plain rice/);
    await press("Remind me"); expect(h.timers).toEqual([{ name: "Start cooking Slow dal", minutes: 450 }, { name: "Start cooking Plain rice", minutes: 515 }]); expect(text()).toContain("Mini tells you when to start Slow dal at"); expect(document.querySelector(".starts")).toBeNull();
    // Mini did not answer: they can try again.
    h.timers = []; h.refuse = "timer.start"; await press("More"); await press("When to start"); await press("Remind me"); expect(text()).toContain("Mini is not answering."); expect(h.timers).toEqual([]);
    h.refuse = null; await press("Remind me"); expect(h.timers).toHaveLength(2);
    // Too soon: it says when they can eat. What is left out is not counted.
    await press("More"); await press("When to start"); await write("Eat at", "11:00"); expect(starts()[0]).toMatch(/^NowSlow dal/); expect(text()).toContain("That is too soon for Slow dal. If you start now, you can eat at");
    await press("Use that"); expect(text()).not.toContain("too soon"); await press("Plain rice"); expect(starts()).toHaveLength(1);
  });
  describe("read aloud", () => {
    let said: string[] = [], voices: { lang: string; localService: boolean; default: boolean }[] = [];
    beforeEach(() => {
      said = []; voices = [{ lang: "en-US", localService: true, default: true }];
      vi.stubGlobal("SpeechSynthesisUtterance", class { onend: (() => void) | null = null; constructor(public text: string) {} });
      vi.stubGlobal("speechSynthesis", { getVoices: () => voices, speak: (u: { text: string }) => { said.push(u.text); }, cancel: () => { said.push("(quiet)"); } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    it("reads the step in front with what goes in, and each one they go to", async () => {
      await open({ dish: await curry(), cook: true }); expect(said).toEqual([]); expect(has("Read it again")).toBe(false);
      await press("Read the steps aloud"); expect(find("Read the steps aloud").getAttribute("aria-pressed")).toBe("true");
      expect(said).toEqual(["Step 1.", "Heat half of the oil and fry the onion for 8 minutes.", "You need 1 tablespoon oil, 1 onion."]);
      said = []; await press("Next step"); expect(said).toEqual(["(quiet)", "Step 2.", "Add the tomatoes and the rest of the oil.", "You need 400 grams tinned tomatoes, some of the 2 tablespoons oil."]);
      said = []; await press("Read it again"); expect(said.slice(0, 2)).toEqual(["(quiet)", "Step 2."]);
      said = []; await press("All steps"); expect(said).toEqual(["(quiet)"]);
      await press("One step"); said = []; await press("Read the steps aloud"); expect(said).toEqual(["(quiet)"]); await press("Next step"); expect(said).toEqual(["(quiet)"]);
      await press("Finish");
    });
    it("goes quiet when they stop cooking", async () => {
      const id = await curry(); await open({ dish: id, cook: true }); await press("Read the steps aloud");
      said = []; await press("Stop cooking"); expect(said).toEqual(["(quiet)"]);
    });
    it("says that a timer is up, once", async () => {
      Object.assign(h, { timers: [], gone: false, apps: [{ id: "dev.mini.platform", enabled: true }] });
      await open({ dish: await curry(), cook: true }); await press("Read the steps aloud"); await press("Start a timer for 8 minutes"); said = [];
      await act(async () => { await h.host.clock.advance(9 * 60_000); await new Promise((r) => setTimeout(r, 1100)); }); await settle(); expect(said).toEqual(["Time is up for step 1."]);
      await press("Next step"); expect(said.filter((x) => x.startsWith("Time is up"))).toHaveLength(1);
      await press("Done"); await press("Read the steps aloud"); await press("Next step"); await press("Finish");
    });
    it("says so when this device has no voice of its own", async () => {
      voices = [{ lang: "en-US", localService: false, default: true }];
      await open({ dish: await curry(), cook: true }); await press("Read the steps aloud");
      expect(said).toEqual([]); expect(text()).toContain("This device has no voice for this."); expect(find("Read the steps aloud").getAttribute("aria-pressed")).toBe("false");
      await press("Next step"); await press("Next step"); await press("Finish");
    });
  });
  it("says when time is up, and gives one more minute", async () => {
    Object.assign(h, { timers: [], gone: false, apps: [{ id: "dev.mini.platform", enabled: true }] });
    await open({ dish: await curry(), cook: true }); await press("Start a timer for 8 minutes");
    await act(async () => { await h.host.clock.advance(9 * 60_000); }); await press("Next step");
    expect(document.querySelector(".timer-bar [role=alert]")?.textContent).toBe("Time is up: Step 1");
    await press("1 more minute"); expect(h.timers.at(-1)).toEqual({ name: "Curry, step 1", minutes: 1 }); expect(document.querySelector(".timer-bar")?.textContent).toContain("1:00");
    await act(async () => { await h.host.clock.advance(2 * 60_000); }); await press("Back"); await press("Done"); expect(document.querySelector(".timer-bar")).toBeNull();
  });
  it("goes between two dishes on the stove, each at its own step", async () => {
    const rice = await add("Rice", ["1 cup rice"]);
    await open({ dish: await curry(), cook: true }); await press("Next step"); await press("Stop cooking");
    await act(async () => { render(null, root); }); await open({ dish: rice, cook: true });
    await press("Curry, step 2 of 3"); expect(h1()).toBe("Curry"); expect(text()).toContain("Step 2 of 3"); expect(text()).not.toContain("Also cooking");
    await press("Stop cooking"); await press("All dishes"); expect(text()).toContain("Step 2 of 3");
    await press("Stop keeping your place in Curry"); expect(has("Carry on cooking Curry")).toBe(false);
  });
  it("shows the person's own notes beside the steps, and nothing where there are none", async () => {
    await open({ dish: await add("Dal", ["1 cup dal"], { notes: "Less salt than it says.\nSoak it overnight." }), cook: true });
    expect(document.querySelector(".cook-side .lines")?.textContent).toBe("Less salt than it says.\nSoak it overnight.");
    await press("Next step"); expect(text()).toContain("Soak it overnight.");
    await press("Stop cooking"); await open({ dish: await add("Rice", ["1 cup rice"]), cook: true });
    expect(has("Notes")).toBe(false);
  });
});

/** What is animated during `work`, on a page where every element stands under the one before it. */
async function moving(work: () => Promise<void>): Promise<Element[]> {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }, seen: Element[] = [];
  proto.animate = function (this: Element) { seen.push(this); const a = { cancel() {}, onfinish: null as null | (() => void), finished: Promise.resolve() }; setTimeout(() => a.onfinish?.(), 0); return a; };
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const y = [...document.querySelectorAll("*")].indexOf(this);
    return { left: 0, top: y, right: 100, bottom: y + 10, width: 100, height: 10, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  applyMotion("full");
  try { await work(); } finally { applyMotion("system"); box.mockRestore(); delete proto.animate; }
  return seen;
}

describe("what was cooked", () => {
  it("keeps the day once a dish is finished, asks how it was, and shows it with the others", async () => {
    const id = await add("Khichdi"); await add("Pie");
    await open({ dish: id, cook: true }); await press("All steps"); await press("Finish");
    expect(text()).toContain("You cooked this today. How was it?"); await press("Loved it"); expect(text()).not.toContain("How was it?"); expect(text()).toContain("Cooked once, today");
    await press("Cooked once, today"); expect(document.querySelector(".made-days")?.textContent).toContain("Loved it");
    await press("More"); await press("I cooked this"); await write("Day", "2026-12-20"); await press("Good"); await press("Save"); expect(text()).toContain("Cooked 2 times, last today");
    await press("All dishes"); expect(text()).toContain("Loved it"); await press("More"); await press("What you cooked");
    expect(h1()).toBe("You cooked twice this month"); expect(text()).toContain("You make these most"); expect(document.querySelectorAll(".rows li")).toHaveLength(2);
    await press("More for Khichdi, today"); await press("Remove this day"); expect(document.querySelectorAll(".rows li")).toHaveLength(1); await press("Undo"); expect(document.querySelectorAll(".rows li")).toHaveLength(2);
  });
});

describe("at home", () => {
  it("says what can be cooked from what is there, and buys only what is missing", async () => {
    await add("Khichdi", ["200 g rice", "100 g lentils", "Salt"]); await add("Saag", ["400 g spinach", "1 onion"]);
    await open({ tab: "home" }); expect(h1()).toBe("What is at home?");
    await press("Rice is at home"); await write("Add what is at home", "red lentils, 3 onions"); await press("Add");
    expect(h1()).toBe("You can cook 1 dish now"); expect(h.title).toBe("3 things at home"); expect(text()).toContain("You have everything"); expect(text()).toContain("Missing spinach");
    await press("Add what is missing for Saag to shopping"); expect(text()).toContain("At home already: onion."); expect((await run<{ groups: { items: { name: string }[] }[] }>("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => i.name))).toEqual(["Spinach"]);
    await press("Rice is used up"); expect(text()).toContain("Rice is used up."); expect(h1()).toBe("3 things at home".replace("3", "2")); await press("Undo"); expect(h1()).toBe("You can cook 1 dish now");
    await press("More for Onions"); await press(/^Runs low/); expect(document.querySelector(".thing-note")?.textContent).toBe("Runs low");
    await press("More for Onions"); await press(/^Use by a day/); await write("Use by", "2026-12-25"); await press("Save"); expect(text()).toContain("Use by tomorrow, Runs low"); expect(text()).toContain("Uses your onions");
    await press("More for Onions"); await press(/^Always at home/); expect(document.querySelector(".always")?.textContent).toContain("Salt, Water, Oil, Onions");
  });
  it("takes what was bought, and asks what is used up once a dish is done", async () => {
    const id = await add("Khichdi", ["200 g rice", "100 g lentils"]);
    await run("cookbook.shopping.add.v1", { text: "rice, milk" }); await run("cookbook.shopping.tick.v1", { name: "rice" });
    await open({ tab: "shopping" }); await press("Put them away at home"); expect(text()).toContain("Put 1 thing away at home."); expect(h1()).toBe("1 thing to buy");
    await act(async () => { render(null, root); }); await open({ dish: id }); expect(text()).toContain("Missing lentils"); await press("Cook"); await press("All steps"); await press("Finish");
    await press("Used something up"); await press("Rice"); await press("1 thing used up"); expect(text()).toContain("Rice is used up, and on the shopping list.");
    expect(h1()).toBe("Khichdi"); expect((await run<{ things: unknown[] }>("cookbook.pantry.get.v1", {})).things).toEqual([]);
  });
});

describe("the week", () => {
  it("shows a dish travel to its new day, also when it is the only one", async () => {
    await run("cookbook.week.plan.v1", { text: "Leftovers" });
    await open({ tab: "week" });
    const meal = (): HTMLElement => document.querySelector<HTMLElement>("[data-meal]:not([data-exit])") as HTMLElement;
    const seen = await moving(async () => { await act(async () => { meal().querySelector<HTMLElement>(".meal-main")?.focus(); }); await key("ArrowDown", { altKey: true }); });
    expect(meal().closest("section")?.getAttribute("aria-label")).toBe("Friday 25 December");
    expect(seen).toContain(meal());
  });
  const plan = (): string[] => [...document.querySelectorAll(".day")].flatMap((d) => [...d.querySelectorAll(".meal-main")].map((m) => `${d.getAttribute("aria-label")?.split(" ")[0]}: ${m.textContent}`));
  it("plans a dish by typing, and a line of one's own", async () => {
    await add("Palak paneer"); await add("Pie");
    await open({ tab: "week" });
    await press("Plan something for today");
    expect(focused()).toBe("A dish, or a few words of your own");
    await write("A dish, or a few words of your own", "pal"); await key("Enter");
    expect(focused()).toBe("For how many");
    await write("For how many", "6"); await key("Enter");
    expect(plan()).toEqual(["Thursday: Palak paneerfor 6"]);
    expect(h.title).toBe("Today: Palak paneer");
    await press("Plan something for tomorrow"); await press("Eating out");
    await press("Plan something for Saturday"); await write("A dish, or a few words of your own", "Soup at Mina's"); await key("Enter");
    expect(plan()).toEqual(["Thursday: Palak paneerfor 6", "Friday: Eating out", "Saturday: Soup at Mina's"]);
  });
  it("moves and removes with the keyboard and by the menu, with a way back", async () => {
    await run("cookbook.week.plan.v1", { dish: await add("Dal") });
    await open({ tab: "week" });
    find(/^Dal/).focus();
    await key("ArrowUp", { altKey: true });
    expect(plan()).toEqual(["Thursday: Dalfor 4"]);
    await key("ArrowDown", { altKey: true });
    expect(plan()).toEqual(["Friday: Dalfor 4"]); expect(focused()).toMatch(/^Dal/);
    await press("More for Dal"); await press(/^Move to…/); await press(/^Monday/);
    expect(plan()).toEqual(["Monday: Dalfor 4"]);
    find(/^Dal/).focus(); await key("Delete");
    expect(plan()).toEqual([]); expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    expect(plan()).toEqual(["Monday: Dalfor 4"]);
    await press("More for Dal"); await press(/^Change servings/); await write("For how many", "2"); await press("Save");
    expect(plan()).toEqual(["Monday: Dalfor 2"]);
    await press("Seven days later"); expect(h1()).toBe("Next week"); expect(plan()).toEqual([]);
    await press("Today"); expect(h1()).toBe("This week");
  });
  it("adds the week to shopping once, says what is there, and adds the rest", async () => {
    await add("Dal", ["1 cup dal", "2 onions", "salt"]); await add("Pie", ["3 onions"]);
    await run("cookbook.week.plan.v1", { dish: "Dal" });
    await open({ tab: "week" });
    await press("Add this week to shopping");
    expect(text()).toContain("Left out, because you always have it: salt.");
    await press("Add 1 dish");
    expect(text()).toContain("Added 2 things for Dal."); expect(text()).toContain("Added to shopping");
    await run("cookbook.week.plan.v1", { dish: "Pie", date: "2026-12-25" }); await emit("storage.changed", {});
    await press("Add this week to shopping");
    expect(text()).toContain("Today, for 4. Added to your list already");
    expect((find("Dal Today, for 4. Added to your list already".replace("Dal ", "Dal")) as HTMLInputElement).checked).toBe(false);
    await press("Add the rest: 1 dish");
    await press("Show list");
    expect(items()).toEqual(["Onions, 5", "Dal, 1 cup"]);
    // With all of it there the button goes to the list; adding it again is in the menu.
    await press("This week"); expect(has("Add this week to shopping")).toBe(false);
    await press("More"); await press("Add to shopping again");
    expect(text()).toContain("Everything planned here was added to your list already."); await press("Close");
    await press("Show shopping list");
    expect(items()).toEqual(["Onions, 5", "Dal, 1 cup"]);
    // A dinner for more people needs more, so there is something to add.
    await press("This week"); await press("More for Pie"); await press(/^Change servings/); await write("For how many", "8"); await press("Save");
    expect(has("Show shopping list")).toBe(false); expect(has("Add this week to shopping")).toBe(true);
  });
});

describe("shopping", () => {
  const paste = async (value: string): Promise<boolean> => {
    const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => value } });
    await act(async () => { find("Add something to buy").dispatchEvent(e); }); await settle(); return e.defaultPrevented;
  };
  const entry = (): HTMLInputElement => find("Add something to buy") as HTMLInputElement;
  it("keeps the lines of a pasted list apart, shows them first, and adds each as its own thing", async () => {
    await open({ tab: "shopping" });
    entry().focus(); expect(await paste("- 2 onions\r\n\r\n\u2022 milk\npaneer, cubed\n")).toBe(true);
    expect(entry().tagName).toBe("TEXTAREA"); expect(entry().value).toBe("- 2 onions\n\u2022 milk\npaneer, cubed"); expect(document.activeElement).toBe(entry()); expect(items()).toEqual([]);
    await key("Enter");
    expect(items().map((i) => i.toLowerCase()).sort()).toEqual(["milk", "onions, 2", "paneer"].sort());
    expect(entry().tagName).toBe("INPUT"); expect(entry().value).toBe(""); expect(document.activeElement).toBe(entry());
    await press("Undo"); expect(items()).toEqual([]);
  });
  it("leaves one pasted line to the box, and a list that is too long says so", async () => {
    await open({ tab: "shopping" });
    expect(await paste("milk\n")).toBe(false);
    await paste(Array(500).fill("two onions").join("\n")); expect(text()).toContain("Paste a shorter list."); expect(entry().tagName).toBe("INPUT");
  });
  it("adds by typing, ticks, moves ticked things down with the focus on the next one, and clears with a way back", async () => {
    await open({ tab: "shopping" });
    for (const t of ["2 onions", "carrots", "milk"]) { await write("Add something to buy", t); await key("Enter"); expect(focused()).toBe("Add something to buy"); }
    expect(items()).toEqual(["Onions, 2", "Carrots", "Milk"]);
    // The line under the heading is there before the first tick, so that nothing moves with it.
    const line = () => document.querySelector(".head-text p")?.textContent;
    expect(line()).toBe("Tick what you have.");
    await press(/^Onions2$/);
    expect(line()).toBe("1 tickedPut them away at homeClear ticked");
    expect(items()).toEqual(["Carrots", "x Onions, 2", "Milk"]); expect(focused()).toBe("Carrots");
    expect(h.title).toBe("2 things to buy");
    await key("ArrowDown"); expect(focused()).toBe("Onions2"); await key("End"); expect(focused()).toBe("Milk");
    await press("Clear ticked");
    expect(items()).toEqual(["Carrots", "Milk"]);
    await press("Undo");
    expect(items()).toEqual(["Carrots", "x Onions, 2", "Milk"]);
    await press("Copy list");
    expect(h.copied).toBe("Vegetables and fruit\n- Carrots\n\nDairy and eggs\n- Milk");
  });
  it("says what a thing is for, and changes it", async () => {
    await run("cookbook.shopping.add.v1", { dish: await add("Dal", ["2 onions, chopped"]) });
    await run("cookbook.shopping.add.v1", { text: "1 onion" });
    await open({ tab: "shopping" });
    await press("What Onions is for, and changes");
    expect([...document.querySelectorAll(".item-more li")].map((e) => e.textContent)).toEqual(["2 onions, chopped, for Dal", "1 onion, added by you"]);
    await press("Change"); await write("Amount", "1 bag"); await press("Save");
    expect(items()).toEqual(["Onions, 1 bag"]); expect(focused()).toBe("Onions1 bag");
    await key("Delete"); expect(items()).toEqual([]);
    await press("Undo"); expect(items()).toEqual(["Onions, 1 bag"]);
  });
  it("says where a thing is bought and what it costs, adds that up, and reads the list by place", async () => {
    await run("cookbook.shopping.add.v1", { text: "2 onions\nmilk\nbread" });
    await open({ tab: "shopping" });
    await press("More"); expect(has("Group by where you buy it")).toBe(false); await press("More");
    const change = async (name: string, from: string, cost = ""): Promise<void> => { await press(`What ${name} is for, and changes`); await press("Change"); await write("Where you buy it", from); if (cost) await write("Cost ($)", cost); };
    await change("Onions", "Metro", "a lot"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("For 2. It follows when the amount changes."); await press("Save");
    expect(find("Cost ($)").getAttribute("aria-invalid")).toBe("true");
    await write("Cost ($)", "1.50"); await press("Save");
    expect(items()).toEqual(["Onions, 2, Metro, $1.50", "Milk", "Bread"]); expect(text()).toContain("About $1.50 for 1 of 3 things");
    await change("Bread", ""); await press("Metro"); await write("Cost ($)", "3"); await press("Save");
    await press("Onions2Metro$1.50"); expect(text()).toContain("About $4.50 for 2 of 3 things, $3 of it still to buy"); await press("Onions2Metro$1.50");
    await press("More"); await press("Group by where you buy it");
    expect([...document.querySelectorAll(".groups h2")].map((e) => e.textContent)).toEqual(["Metro", "No place yet"]); expect(document.querySelector(".group-sum")?.textContent).toBe("$4.50");
    expect(items()).toEqual(["Onions, 2, $1.50", "Bread, $3", "Milk"]);
    await press("Copy what to buy at Metro"); expect(h.copied).toBe("Metro\n- Onions, 2\n- Bread"); expect(text()).toContain("Copied 2 things.");
    await press("Copy list"); expect(h.copied).toBe("Metro\n- Onions, 2\n- Bread\n\nNo place yet\n- Milk");
  });
  it("keeps the list of what is always at home", async () => {
    await open({ tab: "shopping" });
    await press("More"); await press("Always at home");
    await write("Add something you always have", "cumin"); await key("Enter");
    await press("Remove Salt");
    expect((await run<{ items: string[] }>("cookbook.basics.get.v1", {})).items).toEqual(["Water", "Oil", "Cumin"]);
  });
  it("puts a tick back and says so when it could not be saved", async () => {
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await open({ tab: "shopping" });
    h.refuse = "shopping.tick";
    await press("Milk");
    expect(items()).toEqual(["Milk"]); expect(text()).toContain("Mini is not answering.");
  });
});

it("follows changes made elsewhere without losing what is being typed", async () => {
  await open({ tab: "shopping" });
  await write("Add something to buy", "2 lem");
  await run("cookbook.shopping.add.v1", { text: "bread" }); await emit("storage.changed", { key: "shopping" });
  expect(items()).toEqual(["Bread"]);
  expect((find("Add something to buy") as HTMLInputElement).value).toBe("2 lem");
});
it("says when the cookbook cannot be read, and tries again", async () => {
  h.refuse = "cookbook";
  await open();
  expect(text()).toContain("Your cookbook could not be read");
  h.refuse = null;
  const lay = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  await press("Try again");
  // The button went with the message: the keyboard goes on in what came in its place.
  expect(document.activeElement === document.body ? "nothing" : document.activeElement?.closest("main")?.tagName).toBe("MAIN");
  lay.mockRestore();
  expect(h1()).toBe("What is for dinner this week?");
});

describe("handed over by another app", () => {
  const RECIPE = { intent: "share.text", from: "dev.mini.browser", data: { text: "Ingredients\n200 g paneer\nMethod\nFry it.", title: "Palak paneer | Good Kitchen", url: "https://example.com/palak" } };
  const PAGE = { intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/dal", title: "Dal" } };
  const value = (name: string): string => (find(name) as HTMLInputElement).value;
  it("opens a recipe as it was read, keeps nothing until it is saved, and saves it with its page", async () => {
    await open(RECIPE);
    expect(h1()).toBe("Save as a dish"); expect(text()).toContain("This is what was read. Check it, then save.");
    expect([value("Name"), value("Ingredients, one on each line"), value("Link")]).toEqual(["Palak paneer", "200 g paneer", "https://example.com/palak"]);
    expect([...h.host.kv.keys()]).toEqual([]);
    await press("Save dish");
    expect((await run<{ dish: object }>("cookbook.dish.get.v1", { name: "palak" })).dish).toMatchObject({ source: "https://example.com/palak", steps: ["Fry it."] });
  });
  it("can be left without a question when nothing was changed", async () => {
    await open(RECIPE);
    await press("Go back");
    expect(h1()).toBe("What is for dinner this week?");
  });
  it("says that a page came without its recipe, and reads the recipe once it is pasted", async () => {
    await open(PAGE);
    expect(text()).toContain("Only the page's name and address came along");
    expect([value("Name"), value("Link")]).toEqual(["Dal", "https://example.com/dal"]);
    await press("Paste the recipe");
    expect(focused()).toBe("The whole recipe");
    await write("The whole recipe", "1 cup dal\n2 tomatoes\n\nBoil for 20 minutes.");
    await press("Read it");
    expect([value("Name"), value("Ingredients, one on each line"), value("Link")]).toEqual(["Dal", "1 cup dal\n2 tomatoes", "https://example.com/dal"]);
  });
  it("does not take the place of a dish that is being written before asking", async () => {
    await open(); await press("Add dish"); await write("Name", "Soup");
    await emit("params", PAGE);
    expect(value("Name")).toBe("Soup"); expect(text()).toContain("Open the new dish?");
    await press("Keep writing");
    expect(value("Name")).toBe("Soup"); expect(text()).not.toContain("Open the new dish?");
    await emit("params", RECIPE); await press("Discard and open");
    expect(value("Name")).toBe("Palak paneer");
    await emit("params", PAGE);
    expect(value("Name")).toBe("Dal");
  });
  it("opens as usual with something it cannot use, and once only when its pane is drawn again", async () => {
    await open({ intent: "share.url", data: { url: "javascript:x" } });
    expect(h1()).toBe("What is for dinner this week?");
    await act(async () => { render(null, root); }); h.handoff = { resume: true };
    await open(RECIPE);
    expect(h1()).toBe("What is for dinner this week?");
  });
});

describe("a week that plans itself", () => {
  const planned = (): string[] => [...document.querySelectorAll(".day")].flatMap((d) => [...d.querySelectorAll(".meal-main")].map((m) => `${d.getAttribute("aria-label")}: ${(m.textContent ?? "").replace(/\s+/g, " ").trim()}`));
  it("fills the empty days with dishes that are not left out, and takes them back at once", async () => {
    await add("Dal"); await add("Satay", ["2 tbsp peanut butter"]); await add("Soup");
    await run("cookbook.week.plan.v1", { text: "Eating out", date: "2026-12-25" });
    await open({ tab: "week" });
    await press("More"); await press("Foods to leave out");
    expect(text()).toContain("can miss some");
    await press("Nuts"); await press("Save");
    expect(text()).toContain("Mini leaves out dishes with nuts.");
    await press("More"); await press("Fill the empty days");
    expect(planned()).toEqual(["Thursday 24 December: Dalfor 4", "Friday 25 December: Eating out", "Saturday 26 December: Soupfor 4"]);
    expect(text()).toContain("Planned 2 dinners. There was no other dish for 4 days.");
    await press("Undo");
    expect(planned()).toEqual(["Friday 25 December: Eating out"]);
  });
  it("shows what a planned dinner names, says it before a dish is planned, and forgets it when it is taken off", async () => {
    await add("Satay", ["2 tbsp peanut butter"]); await run("cookbook.week.plan.v1", { dish: "Satay" }); await run("cookbook.avoid.change.v1", { add: ["peanuts"] });
    await open({ tab: "week" });
    expect(planned()).toEqual(["Thursday 24 December: Satayfor 4Has peanuts"]);
    await press("Plan something for tomorrow");
    expect(find(/^Satay/).textContent).toContain("Has peanuts");
    await press("Cancel");
    await press("More"); await press("Foods to leave out"); await write("Leave out", ""); await press("Save");
    expect(planned()).toEqual(["Thursday 24 December: Satayfor 4"]);
    expect(text()).toContain("No food is left out now.");
  });
  it("asks for foods in place of a way of eating, and keeps what was typed", async () => {
    await open({ tab: "week" });
    await press("More"); expect(has("Fill the empty days")).toBe(false); await press("Foods to leave out");
    await write("Leave out", "vegan"); await press("Save");
    expect(text()).toContain("write what you do not eat, like meat, fish");
    expect((find("Leave out") as HTMLInputElement).value).toBe("vegan");
  });
});

it("copies one's own week as text, and offers it only once something is planned", async () => {
  await open({ tab: "week" }); await press("More"); expect(has("Copy this week as text")).toBe(false);
  await act(async () => { render(null, root); });
  await run("cookbook.week.plan.v1", { text: "Leftovers" });
  await open({ tab: "week" }); await press("More"); await press("Copy this week as text");
  expect(h.copied).toBe("Dinners, 24 to 30 December\n\nThursday 24 December: Leftovers");
  expect(text()).toContain("Copied these days.");
});

describe("into a note", () => {
  const WITH_NOTES = [{ id: "dev.mini.notes", enabled: true }];
  it("is offered only while Notes is there and on", async () => {
    await run("cookbook.week.plan.v1", { text: "Leftovers" }); await run("cookbook.shopping.add.v1", { text: "milk" });
    for (const apps of [[], [{ id: "dev.mini.notes", enabled: false }], null]) {
      h.apps = apps;
      await open({ tab: "week" }); await press("More"); expect(has("Put this week in a note")).toBe(false);
      await emit("params", { tab: "shopping" }); await press("More"); expect(has("Put the list in a note")).toBe(false);
      await act(async () => { render(null, root); });
    }
  });
  it("offers the shopping list every week with Recipes there too, on one's own list, and opens it filled in", async () => {
    h.apps = WITH_NOTES;
    await open({ tab: "shopping" }); await press("More"); expect(has("Put this in a note every week…")).toBe(false);
    await act(async () => { render(null, root); });
    h.apps = [...WITH_NOTES, { id: "dev.mini.recipes", enabled: true }];
    await open({ tab: "shopping" }); await press("More"); await press("Put this in a note every week…");
    expect(h.opened).toEqual([{ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "shopping-for-week", routine: { onlyOne: true } } }]);
    expect(h.notes).toEqual([]);
  });
  it("makes one note of the week, however often it is pressed meanwhile, and opens it", async () => {
    h.apps = WITH_NOTES;
    await run("cookbook.week.plan.v1", { text: "Leftovers" });
    await open({ tab: "week" });
    let done = (): void => {};
    h.answer = new Promise((ok) => { done = ok; });
    await press("More"); await press("Put this week in a note"); await press("More"); await press("Put this week in a note");
    done(); await settle();
    expect(h.notes).toHaveLength(1); expect(h.notes[0]).toMatchObject({ text: "Dinners, 24 to 30 December\n\n- Thursday 24 December: Leftovers", app: "Cookbook", expectedWorkspace: "local:ws_1" });
    await press("Open note");
    expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } }]);
  });
  it("puts the shopping list in one, and says when Notes would not", async () => {
    h.apps = WITH_NOTES;
    await run("cookbook.shopping.add.v1", { text: "2 onions" });
    await open({ tab: "shopping" });
    h.refuse = "notes.create"; await press("More"); await press("Put the list in a note");
    expect(text()).toContain("Mini is not answering."); expect(h.notes).toEqual([]);
    h.refuse = null; await press("More"); await press("Put the list in a note");
    expect(h.notes[0]?.text).toContain("- [ ] Onions, 2");
  });
});
