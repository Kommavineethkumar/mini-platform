// @vitest-environment happy-dom
// A habit kept together, as a person uses it: the real view on the real worker, with a team room in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  talk: true, asked: 0, did: [] as { words: string; item: unknown }[], listeners: new Map<string, Set<(e: unknown) => void>>(), shown: undefined as unknown, linkable: undefined as unknown, open: (_key: string): unknown => undefined, workspace: "w1", tick: () => {},
  call: async (_action: string, _input: unknown): Promise<unknown> => ({}), cap: async (_op: string, _args: unknown): Promise<unknown> => ({}), collab: undefined as unknown,
  actions: [] as string[], events: [] as object[], answer: { created: true } as object,
}));
vi.mock("@mini/sdk", async (orig) => {
  const on = (name: string, fn: (e: unknown) => void) => { const set = fake.listeners.get(name) ?? new Set(); fake.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return {
    ...(await orig<typeof import("@mini/sdk")>()),
    mini: {
      app: { id: "dev.mini.habits" }, get context() { return { workspace: fake.workspace }; }, on, onResync: () => () => {}, onActive: (fn: (a: boolean) => void) => { fn(true); return () => {}; },
      activeInterval: (fn: () => void) => { fake.tick = fn; return () => {}; }, ui: { setTitle: () => {} },
      typed: () => ({ call: (action: string, input: unknown) => fake.call(action, input) }), cap: async (id: string, op: string, args: unknown) => (id === "actions.invoke" ? { actions: fake.actions.map((a) => ({ id: a })) } : fake.cap(op, args)),
      call: async (_action: string, input: object) => { fake.events.push(input); return fake.answer; },
      get collab() { return fake.collab; },
      shared: { show: (item: unknown) => { fake.shown = item; }, linkable: (item: unknown) => { fake.linkable = item; }, onOpen: (fn: (key: string) => unknown) => { fake.open = fn; return () => {}; }, onInfo: (fn: (i: { available: boolean }) => void) => { fn({ available: fake.talk }); return () => {}; }, discuss: () => { fake.asked++; }, did: (words: string, item: unknown) => { fake.did.push({ words, item }); }, gone: (item: string) => { fake.did.push({ words: "gone", item }); } },
    },
  };
});
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import { App } from "../src/App";
import type { Member } from "../src/together";
import worker, { type Actions } from "../src/worker";
import { team } from "./teamRoom";

let host: ReturnType<typeof createTestHost>, root: HTMLElement, restore: () => void;
const table = worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(input, host.ctx) as Promise<Actions[K]["output"]>;
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const emit = async (name: string, e: unknown = {}) => { await act(async () => { for (const fn of [...(fake.listeners.get(name) ?? [])]) fn(e); await new Promise((r) => setTimeout(r, 160)); }); await settle(); };

beforeEach(() => {
  host = createTestHost({ manifest, context: { workspace: "w1" }, now: new Date(2026, 11, 24, 9, 0) });
  restore = host.clock.install();
  fake.listeners.clear(); fake.shown = undefined; fake.talk = true; fake.asked = 0; fake.did = []; fake.workspace = "w1"; fake.actions = ["schedule.event.create.v1"]; fake.events = []; fake.answer = { created: true };
  fake.call = async (action, input) => structuredClone(await (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(structuredClone(input), host.ctx));
  fake.cap = (op, args) => host.ctx.cap("storage.kv", op, args as Record<string, unknown>);
  team.reset(); fake.collab = team.collab; team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); restore(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const names = () => [...document.querySelectorAll<HTMLElement>("button")].filter((e) => !e.closest("[hidden]")).map(nameOf);
const control = (name: string) => { const e = [...document.querySelectorAll<HTMLElement>("button")].find((b) => nameOf(b) === name) ?? [...document.querySelectorAll<HTMLElement>("button")].find((b) => nameOf(b).startsWith(name)); if (!e) throw new Error(`There is no ${name}. There is: ${names().join(" | ")}`); return e; };
const press = async (name: string) => { const e = control(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const open = async () => { act(() => render(<App />, root)); await settle(); };
const close = async () => { act(() => render(null, root)); await settle(); };
const text = (sel?: string) => (sel ? root.querySelector(sel) : root)?.textContent ?? "";
const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const ids = () => team.entries().map((e) => e.id.replace(/:[a-z0-9]{12}(?=:|$)/g, ":*"));
const mine = () => team.entries().find((e) => e.id.startsWith("m:") && e.by === "me1")?.value as Member | undefined;
const READ = { name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "" };
const asha = (done: string[] = [], habit: object = READ) => { team.put("asha", "h:r1", habit); team.put("asha", "m:r1:t1:asha", { name: "Asha", since: "2026-12-01", done }); };
const TODAY = "2026-12-24";

describe("in a personal workspace", () => {
  it("has no word of any of this, and opens nothing", async () => {
    team.state.scope = { ...team.team(), kind: "personal" };
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("More for Read");
    expect(names()).not.toContain("Keep it together");
    expect(document.body.textContent).not.toMatch(/together/i);
    expect(team.state.opened).toBe(0);
  });
});

describe("keeping one of your own together", () => {
  it("says first what others will see, shares nothing before that, and can be undone", async () => {
    for (const name of ["Read", "Private one"]) await run("habits.add.v1", { name });
    await run("habits.tick.v1", { name: "Read" });
    await open(); await press("More for Read"); await press("Keep it together");
    expect(dialog()).toContain("Keep Read together?");
    expect(dialog()).toContain("People in Studio will see its name, how often it is, and that you keep it, and the days you do it from today on.");
    expect(team.state.writes).toEqual([]);
    await press("Keep it together");
    expect(dialog()).toBe("");
    expect(ids()).toEqual(["m:*:*:me1", "h:*"]);
    expect(mine()).toEqual({ name: "Ben", since: TODAY, done: [TODAY] });
    expect(JSON.stringify(team.entries())).not.toContain("Private");
    await press("Undo");
    expect(team.entries()).toEqual([]);
    expect((await run("habits.list.v1", {})).habits).toHaveLength(2);
  });
  it("shows on its page who did it, never who did not, and cheers with one press and back", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("Read"); await press("More"); await press("Keep it together"); await press("Keep it together");
    expect(text(".with")).toContain("Nobody else keeps it yet. People in Studio find it in Habits, under Together.");
    const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2) ?? "";
    expect(fake.shown).toEqual({ key: id, title: "Read" });
    // Asking somebody is Mini's own discussion, about the habit it was just told of, and is offered until somebody keeps it.
    await press("Ask someone to keep it too"); expect(fake.asked).toBe(1);
    const say = (who: string, done: string[]) => act(() => { team.put(who.toLowerCase(), `m:${id}:t1:${who.toLowerCase()}`, { name: who, since: "2026-12-01", done }); });
    say("Asha", [TODAY, "2026-12-22"]); say("Cara", []);
    await settle();
    expect(text(".with")).toContain("With Asha and Cara, in Studio"); expect(names()).not.toContain("Ask someone to keep it too");
    expect([...root.querySelectorAll(".with-news li")].map((l) => l.querySelector(".with-who")?.textContent)).toEqual(["Asha did it today"]);
    expect(text(".with")).toContain("Done 2 times between you in the last 7 days");
    expect(text(".with")).not.toMatch(/not done|missed|not yet/i);
    // Between them they did it every day: said, and remembered for everybody. When nobody did, nothing is said.
    say("Cara", ["2026-12-21", "2026-12-23"]); await settle();
    expect(text(".with")).toContain("Done 4 times between you in the last 7 days · 4 days in a row"); expect(team.entries().find((e) => e.id === `r:${id}`)?.value).toEqual({ from: "2026-12-21", to: TODAY });
    say("Cara", []); await settle(); expect(text(".with")).not.toContain("in a row");
    await press("Cheer Asha on");
    expect(control("Cheer Asha on").getAttribute("aria-pressed")).toBe("true");
    expect(team.entries().find((e) => e.id === `c:${id}:asha:me1`)?.value).toEqual({ name: "Ben", day: TODAY });
    expect(text("[role=status]")).toBe("You cheered Asha on.");
    await press("Cheer Asha on");
    expect(team.entries().some((e) => e.id.startsWith("c:"))).toBe(false);
  });
  it("tells you when somebody cheered you on, in the list and on the page", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("More for Read"); await press("Keep it together"); await press("Keep it together"); await press("Read, today");
    const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2) ?? "";
    act(() => { team.put("asha", `m:${id}:t1:asha`, { name: "Asha", since: "2026-12-01", done: [] }); });
    await settle();
    expect(text(".habit-note")).toBe("Every day · with Asha");
    act(() => { team.put("asha", `c:${id}:me1:asha`, { name: "Asha", day: TODAY }); });
    await settle();
    expect(text(".habit-note")).toBe("Every day · Asha cheered you on");
    await press("Read, Every day");
    expect(text(".with")).toContain("You did it todayAsha cheered you on.");
    await press("More"); await press("Stop keeping it together");
    expect(root.querySelector(".with")).toBeNull();
    expect(fake.shown).toBeNull();
    expect(team.entries().map((e) => e.by)).toEqual(["me1", "asha", "asha"]);
    expect(fake.did.map((d) => d.words)).not.toContain("gone");
    await press("Undo");
    expect(mine()?.done).toEqual([TODAY]);
  });
  it("takes a line on how it went, once it is done and somebody else keeps it, and shows theirs", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("More for Read"); await press("Keep it together"); await press("Keep it together"); await press("Read, Every day");
    const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2) ?? "", line = () => team.entries().find((e) => e.id === `n:${id}:me1`)?.value;
    act(() => { team.put("asha", `m:${id}:t1:asha`, { name: "Asha", since: "2026-12-01", done: [TODAY] }); team.put("asha", `n:${id}:asha`, { day: TODAY, text: "On the train" }); }); await settle();
    expect(text(".with-news")).toContain("Asha did it todayOn the train"); expect(names()).not.toContain("Say how it went");
    await run("habits.tick.v1", { name: "Read" }); await emit("storage.changed", { appId: "dev.mini.habits", key: "ticks" });
    await press("Say how it went"); expect(dialog()).toContain("How did Read go today?");
    const save = async () => { await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((b) => b.classList.contains("mini-btn-primary") || /^(Save|Remove)$/.test(nameOf(b)))?.click(); }); await settle(); };
    const type = async (words: string) => { const field = document.querySelector("[role=dialog] input") as HTMLInputElement; await act(async () => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
    await save(); expect(dialog()).toContain("Write a line first."); expect(line()).toBeUndefined();
    await type("  Two   chapters "); await save(); expect(dialog()).toBe(""); expect(line()).toEqual({ day: TODAY, text: "Two chapters" });
    expect(text(".with-mine")).toContain("You wrote about todayTwo chapters");
    await press("Change what you wrote"); await type(""); await save(); expect(line()).toBeUndefined(); expect(names()).toContain("Say how it went");
  });
  it("follows ticks from the launcher, a stop and a delete, also after Habits was closed", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read" });
    await open(); await press("More for Read"); await press("Keep it together"); await press("Keep it together");
    expect(mine()?.done).toEqual([]);
    await run("habits.tick.v1", { id: habit.id }); await emit("storage.changed", { appId: "dev.mini.habits", key: "ticks" });
    expect(mine()?.done).toEqual([TODAY]);
    await close();
    await run("habits.tick.v1", { id: habit.id, done: false });
    expect(mine()?.done).toEqual([TODAY]);
    await open();
    expect(mine()?.done).toEqual([]);
    await press("More for Read"); await press("Delete");
    expect(team.entries()).toEqual([]);
    await press("Undo");
    expect(ids()).toEqual(["m:*:*:me1", "h:*"]);
  });
  it("joins one of the same name rather than sharing it twice", async () => {
    asha(); await run("habits.add.v1", { name: "read" });
    await open(); await press("More for read"); await press("Keep it together");
    expect(dialog()).toContain("Keep read with Asha?");
    await press("Keep it too");
    expect(team.entries().filter((e) => e.id.startsWith("h:"))).toHaveLength(1);
    expect(team.entries().some((e) => e.id.startsWith("m:r1:") && e.by === "me1")).toBe(true);
  });
});

describe("a goal for the week", () => {
  const start = async (done: string[]) => {
    asha(done); await run("habits.add.v1", { name: "Read" });
    await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read, Every day");
  };
  const goal = () => team.entries().find((e) => e.id === "g:r1")?.value;
  const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input") as HTMLInputElement;
  const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); };

  it("is offered with others only, starts a little under everything, and counts all of you", async () => {
    await start(["2026-12-22"]);
    await press("More"); await press("Set a goal for the week");
    expect(field().value).toBe("11");
    expect(dialog()).toContain("If both of you do it every time, that is 14.");
    await type("3"); await press("Save goal");
    expect(dialog()).toBe("");
    expect(goal()).toEqual({ times: 3 });
    expect(text(".with")).toContain("1 of 3 this week, between you");
    expect(root.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("33");
    expect(document.body.textContent).not.toMatch(/left|missing|behind/i);
  });
  it("tells everyone the moment it is reached, once, and not when it already was", async () => {
    team.put("asha", "g:r1", { times: 2 });
    await start(["2026-12-22"]);
    const word = "Read: you reached 2 this week, between you.";
    expect(document.body.textContent).not.toContain(word);
    act(() => { team.put("asha", "m:r1:t1:asha", { name: "Asha", since: "2026-12-01", done: ["2026-12-22", TODAY] }); }); await settle();
    expect(document.body.textContent).toContain(word);
    expect(text(".with")).toContain("You reached 2 this week, between you");
    await close(); await open();
    expect(document.body.textContent).not.toContain(word);
    expect(text(".habit-note")).toContain("with Asha, 2 of 2 together this week");
  });
  it("can be changed and removed, says when it was not saved, and goes with the habit", async () => {
    team.put("asha", "g:r1", { times: 5 });
    await start([]);
    await press("More"); await press("Change goal"); await type("0"); await press("Save goal");
    expect(dialog()).toContain("Choose a whole number from 1 to 999.");
    team.state.refuse = new Error("no"); await type("6"); await press("Save goal");
    expect(dialog()).toContain("Your goal was not saved. Try again.");
    team.state.refuse = undefined; await press("Save goal");
    expect(goal()).toEqual({ times: 6 });
    await press("More"); await press("Change goal"); await press("Remove goal");
    expect(goal()).toBeUndefined();
    act(() => { team.put("asha", "g:r1", { times: 4 }); team.drop("m:r1:t1:asha"); }); await settle();
    await press("More"); await press("Stop keeping it together");
    expect(team.entries()).toEqual([]);
  });
});

describe("a new habit kept together from the start", () => {
  const box = () => [...document.querySelectorAll<HTMLElement>("[role=dialog] input[type=checkbox], [role=dialog] [role=checkbox]")].find((e) => (e.closest("label") ?? e.parentElement)?.textContent?.includes("Keep it together"));
  const named = async (v: string) => { const f = document.querySelector("[role=dialog] input") as HTMLInputElement; await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  const tick = async () => { await act(async () => box()?.click()); await settle(); };
  const save = async () => { const b = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((x) => nameOf(x) === "Add habit"); await act(async () => b?.click()); await settle(); };
  const fresh = async (name: string) => { await run("habits.add.v1", { name: "Private one" }); await open(); await press("Add habit"); await named(name); };

  it("is shared only when that is chosen, after what others will see, and Undo takes all of it back", async () => {
    await fresh("Walk"); expect(dialog()).toContain("Keep it together with people in Studio"); expect(dialog()).not.toContain("They see"); await save(); expect(team.entries()).toEqual([]);
    await press("Add habit"); await named("Stretch"); await tick(); expect(dialog()).toContain("They see its name, how often it is, that you keep it, and the days you do it from today on."); expect(team.entries()).toEqual([]);
    await save(); expect(dialog()).toBe(""); expect(ids()).toEqual(["m:*:*:me1", "h:*"]); expect(document.body.textContent).toContain("Stretch is kept together in Studio."); expect(JSON.stringify(team.entries())).not.toMatch(/Walk|Private/); expect(fake.did.map((d) => d.words)).toEqual(["shared it"]);
    await press("Undo"); expect(team.entries()).toEqual([]); expect((await run("habits.list.v1", {})).habits.map((h: { name: string }) => h.name)).toEqual(["Private one", "Walk"]);
  });
  it("asks for the day to start, and joins on the day the others chose", async () => {
    team.put("asha", "h:r1", { ...READ, name: "Run" }); team.put("asha", "s:r1", { from: "2026-12-30" }); team.put("asha", "m:r1:t1:asha", { name: "Asha", since: "2026-12-30", done: [] });
    await fresh("Walk"); const days = () => [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input[type=date]")]; await tick(); expect(days()).toHaveLength(1);
    const on = async (v: string) => { await act(async () => { const f = days()[0] as HTMLInputElement; f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
    await on("2026-12-01"); await save(); expect(dialog()).toContain("Choose today to start on, or a later day."); await on("2026-12-28"); expect(dialog()).toContain("the days you do it from that day on"); await save();
    expect(team.entries().filter((e) => e.id.startsWith("s:") && e.by === "me1").map((e) => e.value)).toEqual([{ from: "2026-12-28" }]);
    await press("Add habit"); await named("run"); await tick(); expect(dialog()).toContain("they see the days you do it from Wednesday 30 December on"); expect(dialog()).not.toContain("Start on"); await save();
    expect((await run("habits.list.v1", {})).habits.find((h: { name: string }) => h.name === "run")?.from).toBe("2026-12-30");
  });
  it("joins what others keep by that name, and is not offered to someone who may only look, or for a change", async () => {
    asha([TODAY]); await fresh("read"); await tick(); expect(dialog()).toContain("Asha keeps one of that name already. You join in"); await save();
    expect(team.entries().filter((e) => e.id.startsWith("h:"))).toHaveLength(1); expect(document.body.textContent).toContain("You keep read too."); await press("More for read"); expect(names()).toContain("Stop keeping it together");
    await press("Edit"); expect(box()).toBeUndefined(); await press("Cancel");
    expect(names()).not.toContain("Start mine then too");
    await act(async () => team.say(team.team({ role: "viewer" }))); await settle(); await press("Add habit"); expect(box()).toBeUndefined();
  });
});

describe("starting one together on a day", () => {
  const START = "2026-12-28", say = (id: string) => team.entries().find((e) => e.id.startsWith(id))?.value;
  const own = async () => (await run("habits.list.v1", {})).habits.map((h: { name: string; from: string; status: string }) => [h.name, h.from, h.status]);
  const again = () => emit("storage.changed", { appId: "dev.mini.habits" });
  const starts = (from = START) => { asha(); team.put("asha", "s:r1", { from }); };

  it("is said to everyone by who shares one that starts later, moves with it, and goes when it starts today after all", async () => {
    await run("habits.add.v1", { name: "Read", from: START }); await open(); await press("More for Read"); await press("Keep it together");
    expect(dialog()).toContain("It starts on Monday 28 December. Until then others can join, and you all start on the same day."); expect(dialog()).toContain("the days you do it from then on");
    await press("Keep it together"); expect(say("s:")).toEqual({ from: START }); expect(mine()?.since).toBe(START); expect(document.body.textContent).toContain("Read is kept together in Studio, from Monday 28 December."); expect(fake.did.at(-1)?.words).toBe("shared it, to start on Monday 28 December");
    await press("Read, "); expect(text(".with")).toContain("It starts in 4 days, so others can still join.");
    await run("habits.update.v1", { habit: "Read", from: "2026-12-25" }); await again(); expect(say("s:")).toEqual({ from: "2026-12-25" }); expect(text(".with")).toContain("It starts tomorrow, so");
    await run("habits.update.v1", { habit: "Read", from: TODAY }); await again(); expect(say("s:")).toBeUndefined(); expect(mine()?.since).toBe(TODAY); expect(text(".with")).not.toContain("It starts");
    // Nobody else keeps it, so its name goes from what the team keeps.
    const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2);
    await press("More"); await press("Stop keeping it together"); expect(team.entries()).toEqual([]); expect(fake.did.at(-1)).toEqual({ words: "gone", item: id });
    await press("Undo"); expect(fake.did.at(-1)).toEqual({ words: "shared it again", item: { key: id, title: "A habit to keep together" } });
  });
  it("lets others join before it, and theirs starts on that day", async () => {
    starts(); await open(); expect(text(".others")).toContain("Asha starts on Monday 28 December"); await press("Keep Read too");
    expect(dialog()).toContain("It is added to your habits, every day, from Monday 28 December, when Asha starts too."); await press("Keep it too");
    expect(await own()).toEqual([["Read", START, "later"]]); expect(mine()?.since).toBe(START); expect(document.body.textContent).toContain("You keep Read too, from Monday 28 December."); expect(document.activeElement?.textContent).toContain("Starts on Monday 28 December · with Asha");
    await press("Read, "); expect(text(".with")).toContain("You start together in 4 days."); expect(names()).not.toContain("Start mine then too");
    // A last day comes after the first one, and counting begins with it.
    await press("More"); await press("Set a last day"); const field = document.querySelector("[role=dialog] input") as HTMLInputElement; expect(field.value).toBe("2027-01-27");
    await act(async () => { field.value = "2026-12-27"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await press("Save last day"); expect(dialog()).toContain("Choose a day after it starts, on Monday 28 December.");
    await act(async () => { field.value = "2027-01-27"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await press("Save last day"); expect(say("u:")).toEqual({ from: START, until: "2027-01-27" });
    // Asha moves the first day: nothing changes by itself.
    await act(async () => team.put("asha", "s:r1", { from: "2026-12-30" })); await settle(); expect(text(".with")).toContain("You start together on Wednesday 30 December, in 6 days. Yours starts on Monday 28 December."); expect(await own()).toEqual([["Read", START, "later"]]);
    await press("Start mine then too"); expect(await own()).toEqual([["Read", "2026-12-30", "later"]]); expect(names()).not.toContain("Start mine then too"); expect(document.activeElement?.textContent).toBe("Kept together");
    await press("Undo"); expect(await own()).toEqual([["Read", START, "later"]]);
  });
  it("leaves a habit the person has already as it is, and shows others none of its days before the start", async () => {
    await run("habits.add.v1", { name: "Read" }); await run("habits.tick.v1", { name: "Read" }); starts(); await open(); await press("Keep Read too");
    expect(dialog()).toContain("You start together on Monday 28 December. Yours goes on as it is until then."); await press("Keep it too");
    expect(await own()).toEqual([["Read", TODAY, "active"]]); expect(mine()).toMatchObject({ since: START, done: [] }); await press("Read, "); expect(text(".with")).toContain("You start together on Monday 28 December, in 4 days."); expect(names()).not.toContain("Start mine then too");
  });
});

describe("what the team hears of", () => {
  const type = async (label: string, v: string) => { const f = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input")].find((x) => (x.labels?.[0]?.textContent ?? "").includes(label)) as HTMLInputElement; await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };

  it("is a habit that was shared, without its name while nobody else keeps it", async () => {
    await run("habits.add.v1", { name: "Read" }); await open(); await press("More for Read"); await press("Keep it together"); expect(fake.did).toEqual([]);
    await press("Keep it together");
    const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2);
    expect(fake.did).toEqual([{ words: "shared it", item: { key: id, title: "A habit to keep together" } }]);
    await press("Undo"); expect(fake.did.slice(1)).toEqual([{ words: "gone", item: id }]); expect(JSON.stringify(fake.did)).not.toContain("Read");
  });
  it("is what people agree on, never who did it, what they say, or that they are away", async () => {
    asha([TODAY]); await run("habits.add.v1", { name: "Read" }); await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read, ");
    const item = { key: "r1", title: "Read" };
    expect(fake.did.splice(0)).toEqual([{ words: "joined in", item }]);
    await press("More"); await press("Set a goal for the week"); await type("", "5"); await press("Save goal");
    await press("Suggest a time"); await type("Time", "17:30"); await press("Suggest it");
    expect(fake.did.splice(0)).toEqual([{ words: "set a goal for the week", item }, { words: "suggested a time to do it together", item }]);
    await run("habits.tick.v1", { name: "Read" }); await emit("storage.changed", { key: "habit:x", appId: "dev.mini.habits", workspace: "w1" });
    await press("Cheer Asha on"); await press("Change the time"); await press("Call it off"); await press("More"); await press("Change goal"); await press("Remove goal");
    expect(fake.did).toEqual([]);
  });
});

describe("two people at the same moment", () => {
  const typed = async (v: string) => { const f = document.querySelector<HTMLInputElement>("[role=dialog] input") as HTMLInputElement; await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const value = (id: string) => team.entries().find((e) => e.id === id)?.value;
  const start = async () => { asha(); await run("habits.add.v1", { name: "Read" }); await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read, "); };

  it("set a goal: the first one stands, and the second person is told", async () => {
    await start(); await press("More"); await press("Set a goal for the week"); await typed("3");
    team.state.first = () => team.put("asha", "g:r1", { times: 5 });
    await press("Save goal");
    expect(value("g:r1")).toEqual({ times: 5 }); expect(dialog()).toContain("Your goal was not saved. Try again.");
    await typed("3"); await press("Save goal"); expect(value("g:r1")).toEqual({ times: 3 });
  });
  it("set a last day: the first one stands, also over an Undo of going on", async () => {
    await start(); await press("More"); await press("Set a last day"); await typed("2026-12-31");
    team.state.first = () => team.put("asha", "u:r1", { from: TODAY, until: "2027-01-02" });
    await press("Save last day");
    expect(value("u:r1")).toEqual({ from: TODAY, until: "2027-01-02" }); expect(dialog()).toContain("It was not saved. Try again.");
  });
});

describe("a last day", () => {
  const end = () => team.entries().find((e) => e.id === "u:r1")?.value, field = () => document.querySelector<HTMLInputElement>("[role=dialog] input") as HTMLInputElement;
  const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
  const start = async (o: object = {}) => {
    asha(); team.put("asha", "m:r1:t1:asha", { name: "Asha", since: "2026-12-01", done: ["2026-12-22"], ...o });
    await run("habits.add.v1", { name: "Read" }); await run("habits.tick.v1", { name: "Read" });
    await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read, ");
  };

  it("is agreed by anyone who keeps it, adds up what you all do, and can be changed and removed", async () => {
    await start(); await press("More"); await press("Set a last day");
    expect(field().value).toBe("2027-01-23");
    await type(TODAY); await press("Save last day"); expect(dialog()).toContain("Choose a day that is still to come.");
    await type("2028-02-01"); await press("Save last day"); expect(dialog()).toContain("Choose a day within a year."); expect(end()).toBeUndefined();
    await type("2026-12-31"); team.state.refuse = new Error("no"); await press("Save last day"); expect(dialog()).toContain("It was not saved. Try again.");
    team.state.refuse = undefined; await press("Save last day"); expect(dialog()).toBe("");
    expect(end()).toEqual({ from: TODAY, until: "2026-12-31" }); expect(mine()?.sum).toEqual({ from: TODAY, days: 1 });
    expect(text(".with-end")).toContain("Until Thursday 31 December, 7 days left. Done once between you so far.");
    await run("habits.tick.v1", { name: "Read", done: false }); await emit("storage.changed", { appId: "dev.mini.habits" }); expect(mine()?.sum).toEqual({ from: TODAY, days: 0 }); expect(text(".with-end")).not.toContain("Done");
    await press("More"); await press("Change last day"); await type("2027-01-10"); await press("Save last day"); expect(end()).toEqual({ from: TODAY, until: "2027-01-10" });
    await press("Back"); expect(text(".habit-note")).toContain("with Asha, until 10 January"); await press("Read, ");
    await press("More"); await press("Change last day"); await press("Remove last day"); expect(end()).toBeUndefined(); expect(mine()?.sum).toBeUndefined(); await press("More"); expect(names()).toContain("Set a last day");
  });
  it("says what it came to once it is over, never whose part was small, and goes on with one press", async () => {
    team.put("asha", "u:r1", { from: "2026-12-10", until: "2026-12-23" });
    await start({ sum: { from: "2026-12-10", days: 12 } });
    expect(text(".with-end")).toContain("Done 12 times between you. You kept it together until Wednesday 23 December."); expect(document.body.textContent).not.toMatch(/missed|only|0 times/i);
    await press("Keep it going"); expect(end()).toBeUndefined(); expect(document.activeElement?.textContent).toBe("Kept together"); expect(root.querySelector(".with-end")).toBeNull();
    await press("Undo"); expect(end()).toEqual({ from: "2026-12-10", until: "2026-12-23" });
    await press("Set a new last day"); expect(names()).not.toContain("Remove last day"); await type("2026-12-30"); await press("Save last day");
    expect(end()).toEqual({ from: "2026-12-10", until: "2026-12-30" }); expect(text(".with-end")).toContain("Done 13 times between you so far.");
  });
  it("stands with how far you are until then, after what people did", async () => {
    team.put("asha", "u:r1", { from: "2026-12-10", until: "2026-12-31" }); await start({ done: ["2026-12-23"] });
    act(() => { team.put("asha", "c:r1:me1:asha", { name: "Asha", day: TODAY }); }); await settle();
    const part = text(".with"), at = ["You did it todayAsha cheered you on.", "Asha did it", "Until Thursday 31 December", "between you in the last 7 days"].map((w) => part.indexOf(w));
    expect(at).not.toContain(-1); expect(at).toEqual([...at].sort((a, b) => a - b));
  });
  it("is said to someone who may keep it too", async () => {
    asha(); team.put("asha", "u:r1", { from: "2026-12-10", until: "2026-12-31" });
    await open(); expect(text(".others")).toContain("Asha keeps it, until 31 December");
    await press("Keep Read too"); expect(dialog()).toContain("Asha keeps it until 31 December. You can go on after that.");
  });
});

describe("a time to do it together", () => {
  const AT = new Date(2026, 11, 24, 17, 30).getTime();
  const entry = (id: string) => team.entries().find((e) => e.id === id)?.value, plain = (sel?: string) => text(sel).replace(/\s?[AP]M/g, "").replace("17:", "5:");
  const type = async (label: string, v: string) => { const f = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input")].find((x) => (x.labels?.[0]?.textContent ?? "").includes(label)) as HTMLInputElement; await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const confirm = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((b) => nameOf(b) === name)?.click(); }); await settle(); };
  const start = async () => { asha(); await run("habits.add.v1", { name: "Read" }); await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read, "); };

  it("is suggested to those who keep it too, changed and called off by who suggested it, and offers to tell them", async () => {
    await start(); await press("Suggest a time");
    expect(dialog()).toContain("Do Read together"); expect(dialog()).toContain("People in Studio see it in Habits, on their own clock.");
    await type("Time", "08:00"); await confirm("Suggest it"); expect(dialog()).toContain("Choose a time that is still to come.");
    await type("Time", "17:30"); await type("Day", "2027-01-20"); await confirm("Suggest it"); expect(dialog()).toContain("Choose a day within a week."); expect(entry("t:r1:me1")).toBeUndefined();
    await type("Day", TODAY); await type("Where", "  The library "); team.state.refuse = new Error("no"); await confirm("Suggest it"); expect(dialog()).toContain("It was not saved. Try again.");
    team.state.refuse = undefined; await confirm("Suggest it"); expect(dialog()).toBe("");
    expect(entry("t:r1:me1")).toEqual({ at: AT, place: "The library" });
    expect(plain(".with-news")).toContain("Today at 5:30The libraryYou suggested it."); expect(names()).not.toContain("Suggest a time");
    expect(document.body.textContent).toContain("Asha can see it in Habits."); await press("Tell them now"); expect(fake.asked).toBe(1);
    act(() => { team.put("asha", "i:r1:me1:asha", { at: AT }); }); await settle(); expect(text(".with-news")).toContain("You suggested it, and Asha is in.");
    await press("Change the time"); expect(dialog()).toContain("With another time, Asha can say again whether they are in."); await confirm("Call it off");
    expect(entry("t:r1:me1")).toBeUndefined(); expect(names()).toContain("Suggest a time");
  });
  it("is answered with one press and back, on the page, and stands in the list", async () => {
    await start(); act(() => { team.put("asha", "t:r1:asha", { at: AT }); }); await settle();
    await press("Count me in"); expect(entry("i:r1:asha:me1")).toEqual({ at: AT }); expect(text(".with-news")).toContain("Asha suggested it, and you are in."); expect(plain("[role=status]")).toContain("You are in, today at 5:30.");
    await press("Back"); expect(plain(".habit-note")).toContain("together today at 5:30 with Asha"); await press("Read, ");
    await press("I cannot come"); expect(entry("i:r1:asha:me1")).toBeUndefined(); expect(text(".with-news")).toContain("Asha suggested it."); expect(document.body.textContent).not.toMatch(/not coming|declined/i);
  });
  it("goes into your own Schedule once you are in, and says so, also when it was there before", async () => {
    await start(); act(() => { team.put("asha", "t:r1:asha", { at: AT, place: "The river gate" }); }); await settle();
    expect(names().join()).not.toContain("Add it to my Schedule"); await press("Count me in");
    fake.answer = { created: false, message: "Schedule is still opening. Try again in a moment." }; await press("Add it to my Schedule");
    expect(document.body.textContent).toContain("Schedule is still opening."); expect(names().join()).toContain("Add it to my Schedule");
    fake.answer = { created: false, id: "e1", message: "That is already on your schedule." }; fake.events = []; const writes = team.state.writes.length; await press("Add it to my Schedule");
    expect(fake.events).toEqual([{ title: "Read together", date: TODAY, time: "17:30", minutes: 30, notes: "The river gate" }]); expect(team.state.writes).toHaveLength(writes);
    expect(text(".with-news")).toContain("you are in. It is in your Schedule."); expect(names().join()).not.toContain("Add it to my Schedule"); expect(document.activeElement?.textContent).toBe("Kept together");
    await press("I cannot come"); expect(text("[role=status]")).toBe("The others see that you cannot come. It is still in your Schedule."); expect(text(".with-news")).not.toContain("Schedule");
    act(() => { team.put("asha", "t:r1:asha", { at: AT + 3_600_000 }); }); await settle(); await press("Count me in"); expect(names().join()).toContain("Add it to my Schedule");
  });
  it("is not offered for Schedule while that app is not here", async () => {
    fake.actions = []; await start(); act(() => { team.put("asha", "t:r1:asha", { at: AT }); }); await settle(); await press("Count me in");
    expect(names().join()).toContain("I cannot come"); expect(names().join()).not.toContain("Schedule");
  });
  it("is only read by somebody who may only look, and not offered while nobody else keeps it", async () => {
    await run("habits.add.v1", { name: "Read" }); await open(); await press("Read, "); await press("More"); await press("Keep it together"); await press("Keep it together");
    expect(names()).not.toContain("Suggest a time"); await press("More"); expect(names()).not.toContain("Set a goal for the week");
  });
});

describe("when who shared it does it another way", () => {
  const start = async () => { asha([TODAY]); await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read"); };
  const now = (habit: object) => act(async () => { team.put("asha", "h:r1", { ...READ, ...habit }); }).then(settle);
  const own = async () => (await run("habits.list.v1", {})).habits[0];
  it("says so, and the person's own follows when they say it does, with a way back", async () => {
    await start(); expect(names()).not.toContain("Change mine too");
    await now({ every: "days", days: ["mon", "thu"] }); expect(text(".with")).toContain("Asha now keeps it Mon and Thu. Yours is every day."); expect((await own())?.every).toBe("day");
    await press("Back"); expect(text()).toContain("Asha changed how often it is"); await press("Read"); await press("Change mine too"); expect(document.activeElement?.textContent).toBe("Kept together"); expect((await own())?.days).toEqual(["mon", "thu"]); expect(names()).not.toContain("Change mine too");
    await press("Undo"); expect((await own())?.every).toBe("day"); expect(text(".with")).toContain("Asha now keeps it Mon and Thu.");
  });
  it("leaves the person's own as it is when they want that, and tells of the next change again", async () => {
    await start(); await now({ name: "Read a book", every: "week", times: 3 }); expect(text(".with")).toContain("Asha now calls it Read a book and keeps it 3 times a week. Yours is every day.");
    await press("Keep mine"); expect(text(".with")).not.toContain("now calls it"); expect(await own()).toMatchObject({ name: "Read", every: "day" }); await close(); await open(); await press("Read"); expect(names()).not.toContain("Keep mine");
    await now({ name: "Read a book", every: "week", times: 4 }); expect(text(".with")).toContain("Asha now keeps it 4 times a week."); await press("Change mine too"); expect(await own()).toMatchObject({ name: "Read", every: "week", times: 4 });
  });
  it("asks nothing when the person's own is like that already, or was another way from the start", async () => {
    await run("habits.add.v1", { name: "Read", every: "week", times: 2 }); asha([TODAY]); await open(); await press("Keep Read too"); await press("Keep it too"); await press("Read"); expect(names()).not.toContain("Keep mine");
    await now({ every: "week", times: 2 }); expect(names()).not.toContain("Keep mine"); await now({ every: "week", times: 5 }); expect(names()).toContain("Keep mine");
  });
  it("is told to the team by who changed it, once somebody else keeps it", async () => {
    await run("habits.add.v1", { name: "Walk" }); await open(); await press("Walk"); await press("More"); await press("Keep it together"); await press("Keep it together"); const id = team.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2) ?? "";
    act(() => { team.put("asha", `m:${id}:t1:asha`, { name: "Asha", since: "2026-12-01", done: [] }); }); await settle(); fake.did = [];
    await press("Edit"); await act(async () => { document.querySelectorAll<HTMLInputElement>("input[name=often]")[2]?.click(); }); await press("Save changes"); expect(fake.did.map((d) => d.words)).toEqual(["changed how often it is"]); expect(names()).not.toContain("Change mine too");
  });
});

describe("being away", () => {
  const type = async (v: string) => { const field = document.querySelector("[role=dialog] input") as HTMLInputElement; await act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const habit = async () => (await run("habits.list.v1", {})).habits[0], mineAway = () => team.entries().find((e) => e.id === "a:me1")?.value;
  const start = async () => { asha(); team.put("asha", "g:r1", { times: 14 }); for (const name of ["Read", "Private one"]) await run("habits.add.v1", { name }); await open(); expect(names()).not.toContain("Say you are away"); await press("Keep Read too"); await press("Keep it too"); };

  it("is said once for all you keep here, pauses it until then, and can be undone, changed and ended early", async () => {
    await start(); await press("More"); await press("Say you are away");
    expect(dialog()).toContain("Pause Read until then"); expect(dialog()).not.toContain("Private one"); expect(document.querySelector<HTMLInputElement>("[role=dialog] input")?.value).toBe("2026-12-31");
    await type(TODAY); await press("Say I am away"); expect(dialog()).toContain("Choose a day that is still to come."); expect(mineAway()).toBeUndefined();
    await type("2026-12-28"); team.state.refuse = new Error("no"); await press("Say I am away"); expect(dialog()).toContain("It was not saved. Try again."); expect((await habit())?.status).toBe("active");
    team.state.refuse = undefined; await press("Say I am away"); expect(dialog()).toBe("");
    expect(mineAway()).toEqual({ name: "Ben", from: TODAY, back: "2026-12-28" }); expect(await habit()).toMatchObject({ status: "paused", pausedUntil: "2026-12-28" }); expect(text(".head")).toContain("You are away, back on Monday 28 December");
    await press("Undo"); expect(mineAway()).toBeUndefined(); expect((await habit())?.status).toBe("active");
    await press("More"); await press("Say you are away"); await type("2026-12-28"); await press("Say I am away"); await press("Read, ");
    expect(text(".with")).toContain("You are away, back on Monday 28 December."); expect(text(".with")).toContain("0 of 10 this week, between you"); expect(text(".with")).toContain("The goal is 10 this week rather than 14, for the days somebody is away.");
    await press("More"); await press("Change when you are back"); await type("2026-12-30"); await press("Save"); expect(await habit()).toMatchObject({ pausedUntil: "2026-12-30" }); expect(mineAway()).toMatchObject({ from: TODAY, back: "2026-12-30" });
    await press("I am back"); expect(mineAway()).toBeUndefined(); expect((await habit())?.status).toBe("active"); expect(text(".with")).toContain("0 of 14 this week, between you"); expect(text(".with")).not.toContain("away");
  });
  it("can leave your habits as they are, and a teammate's is said in words that ask nothing", async () => {
    await start(); act(() => { team.put("asha", "a:asha", { name: "Asha", from: "2026-12-22", back: "2027-01-04" }); }); await settle();
    await press("Read, "); expect(text(".with")).toContain("Asha is away, back on Monday 4 January."); expect(names()).not.toContain("I am back");
    act(() => { team.put("asha", "m:r1:t1:asha", { name: "Asha", since: "2026-12-01", done: ["2026-12-23"] }); }); await settle();
    expect(text(".with-news")).toContain("Asha did it yesterdayAway, back on Monday 4 January"); expect(text(".with")).not.toContain("Asha is away");
    await press("More"); await press("Say you are away"); await act(async () => { document.querySelector<HTMLInputElement>("[role=dialog] input[type=checkbox]")?.click(); }); await press("Say I am away");
    expect(mineAway()).toBeDefined(); expect((await habit())?.status).toBe("active"); expect(text(".with")).not.toMatch(/missed|not done|behind/i);
  });
});

describe("keeping one that others keep", () => {
  it("adds it to your own habits the way they keep it, and Undo takes it away again", async () => {
    asha([TODAY], { name: "Swim", every: "days", days: ["mon", "thu"], times: 0, amount: 1, unit: "" });
    await open();
    expect(text(".others")).toContain("Together in Studio");
    expect(text(".others")).toContain("Mon and Thu · Asha keeps it");
    await press("Keep Swim too");
    expect(dialog()).toContain("It is added to your habits, Mon and Thu.");
    await press("Keep it too");
    expect((await run("habits.list.v1", {})).habits).toMatchObject([{ name: "Swim", days: ["mon", "thu"] }]);
    expect(root.querySelector(".others")).toBeNull();
    expect(document.activeElement?.className).toBe("habit-open");
    expect(mine()?.since).toBe(TODAY);
    await press("Undo");
    expect((await run("habits.list.v1", {})).habits).toEqual([]);
    expect(team.entries().map((e) => e.by)).toEqual(["asha", "asha"]);
    expect(text(".others")).toContain("Swim");
  });
  it("lets someone who may only look see it, and change nothing", async () => {
    team.state.scope = team.team({ role: "viewer" }); asha([TODAY]);
    await run("habits.add.v1", { name: "Walk" });
    await open();
    expect(text(".others")).toContain("Asha keeps it");
    expect(names()).not.toContain("Keep Read too");
    await press("More for Walk");
    expect(names()).not.toContain("Keep it together");
    expect(team.state.writes).toEqual([]);
  });
  it("opens from a teammate's link: the page of one you keep, the line of one you do not, a word for one that is gone", async () => {
    asha(); act(() => { fake.open("r1"); });
    await open();
    act(() => { fake.open("r1"); }); await settle();
    expect(document.activeElement).toBe(control("Keep Read too"));
    await press("Keep Read too"); await press("Keep it too");
    act(() => { fake.open("r1"); }); await settle();
    expect(text("h1")).toBe("Read");
    act(() => { fake.open("nope"); }); await settle();
    expect(document.body.textContent).toContain("Nobody keeps that habit together any more.");
  });
});

describe("linked to something in another app", () => {
  it("opens the person's own habit by its key, also without a team, and names it to Mini alone", async () => {
    team.state.scope = { ...team.team(), kind: "personal" };
    const { habit } = await run("habits.add.v1", { name: "Read" });
    await open(); expect(fake.linkable).toBeNull();
    act(() => { fake.open(`mine:${habit.id}`); }); await settle();
    expect(text("h1")).toBe("Read");
    expect(fake.linkable).toEqual({ key: `mine:${habit.id}`, title: "Read" }); expect(fake.shown).toBeNull();
    act(() => { fake.open("mine:nope"); }); await settle();
    expect(document.body.textContent).toContain("That habit is not there any more.");
  });
  it("names one kept together as the person's own, and never opens a team's habit for a key of their own", async () => {
    asha(); const { habit } = await run("habits.add.v1", { name: "Read" });
    await open(); act(() => { fake.open("mine:r1"); }); await settle();
    expect(document.body.textContent).toContain("That habit is not there any more.");
    await press("Keep Read too"); await press("Keep it too"); act(() => { fake.open("r1"); }); await settle();
    expect(fake.linkable).toEqual({ key: `mine:${habit.id}`, title: "Read" }); expect(fake.shown).toEqual({ key: "r1", title: "Read" });
  });
});

describe("when the workspace cannot be reached", () => {
  it("says so, writes nothing, and catches up when it is back", async () => {
    const { habit } = await run("habits.add.v1", { name: "Read" });
    await open(); await press("Read"); await press("More"); await press("Keep it together"); await press("Keep it together");
    await act(async () => { team.setStatus("offline"); }); await settle();
    expect(text(".with")).toContain("Studio cannot be reached right now, so this may be behind.");
    const before = team.state.writes.length;
    await press("Read, today");
    expect(team.state.writes).toHaveLength(before);
    await act(async () => { team.setStatus("live"); }); await settle();
    expect(mine()?.done).toEqual([TODAY]);
    expect(text(".with")).not.toContain("cannot be reached");
    team.state.refuse = new Error("no");
    await run("habits.tick.v1", { id: habit.id, done: false }); await emit("storage.changed", { appId: "dev.mini.habits", key: "ticks" });
    expect(text(".with")).toContain("may be behind");
    team.state.refuse = undefined;
    await emit("visibility", true);
    expect(mine()?.done).toEqual([]);
  });
  it("does not say a habit is only yours while others still have it", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("Read"); await press("More"); await press("Keep it together"); await press("Keep it together");
    await act(async () => { team.setStatus("offline"); }); await settle();
    await press("More"); await press("Stop keeping it together");
    expect(document.body.textContent).toContain("Read is only yours once Studio can be reached again."); expect(mine()).toBeDefined();
    await act(async () => { team.setStatus("live"); }); await settle(); expect(mine()).toBeUndefined();
    await press("Undo"); expect(mine()).toBeDefined();
    await act(async () => { team.say(team.team({ role: "viewer" })); }); await settle();
    await press("More"); await press("Stop keeping it together");
    expect(document.body.textContent).toContain("You may only look in Studio, so what you did until now stays there."); expect(mine()).toBeDefined();
  });
  it("keeps each project apart from its workspace", async () => {
    await run("habits.add.v1", { name: "Read" });
    await open(); await press("More for Read"); await press("Keep it together"); await press("Keep it together");
    await act(async () => { team.say(team.team({ project: "Launch" })); }); await settle();
    expect(team.entries("j:acc/org/w1/Launch#together")).toEqual([]);
    await press("More for Read");
    expect(names()).toContain("Keep it together");
  });
});
