// @vitest-environment happy-dom
// The view on the real worker and a stand-in host: what a person sees and does, from the first workout to a deleted exercise.
import { homeOf } from "@mini/types/region";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), said: [] as string[],
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, handoff: undefined as unknown, title: [] as unknown[],
  sent: [] as unknown[], reply: { ok: true } as unknown, arrive: undefined as ((p: Record<string, unknown>, h?: unknown) => void) | undefined,
  linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      intents: { send: (m: unknown) => { shell.sent.push(m); return Promise.resolve(shell.reply); } },
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>, h?: unknown) => void) => { shell.arrive = f; f(shell.params, shell.handoff); return () => {}; },
    },
  };
});
import { App } from "../src/App";
import { eventOf } from "../src/toSchedule";

/** Where the person is, for the first day of their week. */
const livesIn = (country: string) => { Object.assign(globalThis, { miniHome: homeOf({ country }) }); };

let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> => host.run(worker, action, input) as Promise<Actions[K]["output"]>;
const close = async (): Promise<void> => { await act(async () => { render(null, root); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const [first] = all(q).filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<HTMLInputElement> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  return f;
}
const key = async (k: string, on: Element | null = document.activeElement): Promise<void> => { await act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const add = async (text: string): Promise<void> => { const f = await type("What you did", text); await act(async () => { f.form?.requestSubmit(); }); await settle(); };
const fire = async (name: string, v?: unknown): Promise<void> => { await act(async () => { for (const f of shell.heard.get(name) ?? []) f(v); }); await settle(150); };
const page = (): string => (document.querySelector("main")?.textContent ?? "").replace(/\s+/g, " ");
const rows = (): string[] => all(".rows li .mini-lr-title").map((r) => r.textContent ?? "");
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const at = (): string => (document.activeElement ? nameOf(document.activeElement as HTMLElement) : "");
const value = (name: string): string => (control(name) as HTMLInputElement).value;

beforeEach(() => {
  livesIn("GB");
  host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv: { setup: { v: 1, weight: "kg", distance: "km", rest: 0 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, JSON.parse(JSON.stringify(input)) as never); host.clock.advance(5); return out; };
  shell.heard.clear(); shell.linkable.length = 0; shell.sent.length = 0; shell.reply = { ok: true };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await close(); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

describe("first run", () => {
  it("has one thing to press, and plans to begin with", async () => {
    await open();
    expect(all(".btn.primary").map(nameOf)).toEqual(["Start a workout"]);
    await press("Upper body");
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "Row", "Overhead press", "Lat pulldown", "Biceps curl"]);
    expect(page()).toContain("First time");
    expect(shell.title).toEqual(["Workouts", "Under way"]);
  });
  it("shows a first workout in the units it was typed in, whatever the computer's place", async () => {
    host.kv.delete("setup");
    await open();
    await press("More"); const guess = page().includes("lb, mi") || document.body.textContent?.includes("lb, mi") ? "lb" : "kg"; await key("Escape");
    const typed = guess === "lb" ? "bench press 60 kg 3x8" : "bench press 135 lb 3x8";
    await add(typed);
    expect(page()).toContain(guess === "lb" ? "60 kg × 8, 8, 8" : "135 lb × 8, 8, 8");
  });
  it("keeps no workout that was started and left with nothing in it", async () => {
    await open();
    await press("Start a workout");
    expect(shell.title).toEqual(["Workouts", "Under way"]);
    await press("Back to all workouts");
    expect(shell.title).toEqual(["Workouts", undefined]);
    expect(told()).toBe("");
    expect(all("button").map(nameOf)).toContain("Start a workout");
  });
  it("has the line ready when Mini asks for the first step", async () => {
    await open({ startWith: "first" });
    expect(at()).toBe("What you did");
  });
  it("says so when nothing can be read, and tries again", async () => {
    const works = shell.call;
    shell.call = () => Promise.reject(new Error("Mini is locked."));
    await open();
    expect(page()).toContain("Mini is locked.");
    shell.call = works;
    await press("Try again");
    expect(page()).toContain("Write down your first workout");
  });
});

describe("the line", () => {
  it("shows how it is understood, saves that, and takes it back", async () => {
    await open();
    await type("What you did", "bench 60 3x8, cable crunch 30 kg 12, 10 yesterday");
    expect(document.querySelector(".entry-panel")?.textContent).toBe("YesterdayBench press 60 kg × 8, 8, 8Cable crunch 30 kg × 12, 10New exercise, weight and reps");
    await add("bench 60 3x8, cable crunch 30 kg 12, 10 yesterday");
    expect(rows()).toEqual(["Bench press, Cable crunch"]);
    // What was lifted goes on under itself instead of ending in "…".
    expect(document.querySelector(".rows li .mini-lr")?.hasAttribute("data-wrap")).toBe(true);
    expect(page()).toContain("This week1 workout");
    expect(at()).toBe("What you did");
    await press("Undo");
    expect(page()).toContain("Write down your first workout");
  });
  it("says what is missing instead of saving", async () => {
    await open();
    await add("bench 60");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Say how many reps");
    expect(rows()).toEqual([]);
    expect(value("What you did")).toBe("bench 60");
  });
});

describe("the workout under way", () => {
  beforeEach(async () => {
    await run("workouts.log.v1", { text: "bench 60 kg 8, 8, 7", date: "2026-12-16" });
    await run("workouts.plan.save.v1", { name: "Push", exercises: [{ name: "Bench press", sets: 3, each: { reps: 8 } }, { name: "Plank" }] });
  });
  const begin = async (): Promise<void> => { await open(); await press("Start a workout"); await press("Push", "[role=menuitem]"); };
  it("fills a set in with last time's numbers at one press, and gives them back at the next", async () => {
    await begin();
    expect(all(".set .set-last").map((s) => s.textContent)).toEqual(["60 kg × 8", "60 kg × 8", "60 kg × 7", ""]);
    await press("Bench press, set 3: write down 60 kg × 7");
    expect([value("Bench press, set 3, weight in kg"), value("Bench press, set 3, reps")]).toEqual(["60", "7"]);
    expect(control("Bench press, set 3 done, 60 kg × 7").getAttribute("aria-pressed")).toBe("true");
    await press("Bench press, set 3 done, 60 kg × 7");
    expect(value("Bench press, set 3, reps")).toBe("");
    expect(control("Bench press, set 3: write down 60 kg × 7")).toBeTruthy();
  });
  it("steps from last time, takes a comma, and survives a reload", async () => {
    await begin();
    await press("More: Bench press, set 1, weight in kg");
    expect(value("Bench press, set 1, weight in kg")).toBe("62.5");
    await type("Bench press, set 2, weight in kg", "61,25");
    await type("Bench press, set 2, reps", "9");
    await press("Bench press, set 1: write down 60 kg × 8");
    await close();
    await open();
    expect([value("Bench press, set 1, weight in kg"), value("Bench press, set 1, reps"), value("Bench press, set 2, weight in kg"), value("Bench press, set 2, reps")]).toEqual(["62.5", "8", "61.25", "9"]);
  });
  it("means last time's weight when only the reps are typed", async () => {
    await begin();
    const reps = await type("Bench press, set 1, reps", "10");
    await act(async () => { reps.blur(); });
    await settle();
    expect(value("Bench press, set 1, weight in kg")).toBe("60");
    expect(control("Bench press, set 1 done, 60 kg × 10")).toBeTruthy();
  });
  it("goes through a whole exercise with Enter alone", async () => {
    await begin();
    control("Bench press, set 1, weight in kg").focus();
    for (let i = 0; i < 6; i++) await key("Enter");
    expect(all(".tick[data-done]")).toHaveLength(3);
    expect(at()).toBe("Plank, set 1, time in seconds");
    await key("ArrowUp");
    expect(value("Plank, set 1, time in seconds")).toBe("0:05");
  });
  it("is finished into the list, with a way back into it", async () => {
    await begin();
    expect((control("Finish") as HTMLButtonElement).disabled).toBe(true);
    await press("Bench press, set 1: write down 60 kg × 8");
    await type("Bench press, set 2, weight in kg", "65");
    await press("Finish");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("1 set is not complete");
    await press("Finish without");
    expect(rows()).toEqual(["Push", "Bench press"]);
    expect(told()).toContain("Saved Push");
    await press("Undo");
    expect(value("Bench press, set 2, weight in kg")).toBe("65");
    expect((await run("workouts.recent.v1", {})).workouts).toHaveLength(1);
  });
  it("adds an exercise by name, and takes one out with a way back", async () => {
    await begin();
    await press("Add exercise");
    await type("Find or name an exercise", "farmer walk");
    await press("Add “farmer walk”", "[role=option]");
    await press(/^Distance and time/);
    await press("Add exercise", "[role=dialog] .btn.primary");
    await settle(80);
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "Plank", "farmer walk"]);
    expect(at()).toBe("farmer walk, set 1, distance in km");
    await press("More for Plank"); await press("Take out exercise", "[role=menuitem]");
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "farmer walk"]);
    await press("Undo");
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "Plank", "farmer walk"]);
  });
  it("puts back a last set that had numbers in it, and just drops an empty one", async () => {
    await begin();
    const sets = () => all('[aria-label="Bench press"] .set').length, had = sets();
    await press("Add a set of Bench press");
    await press("More for Bench press"); await press("Take out the last set", "[role=menuitem]");
    expect(sets()).toBe(had);
    expect(told()).toBe("");
    await type(`Bench press, set ${had}, weight in kg`, "62.5"); await type(`Bench press, set ${had}, reps`, "5");
    await press("More for Bench press"); await press("Take out the last set", "[role=menuitem]");
    expect(sets()).toBe(had - 1);
    expect(told()).toContain(`Set ${had} of Bench press taken out.`);
    await press("Undo");
    expect(sets()).toBe(had);
    expect(value(`Bench press, set ${had}, weight in kg`)).toBe("62.5");
    expect(value(`Bench press, set ${had}, reps`)).toBe("5");
  });
  it("says a set is not saved for as long as it is not, and never finishes without it", async () => {
    await begin();
    const works = shell.call;
    const full = Object.assign(new Error("Mini could not save because the disk is full. Free some space and try again."), { code: "internal" });
    shell.call = async (action, input) => { if (action === "workouts.current.save.v1") throw full; return works?.(action, input); };
    await press("Bench press, set 1: write down 60 kg × 8");
    expect(page()).toContain("Not saved yet. Mini could not save because the disk is full.");
    await press("Finish");
    expect(rows()).toEqual([]);
    expect(page()).toContain("Not saved yet.");
    await press("Back to all workouts");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Your last changes to this workout are not saved yet.");
    await press("Keep editing");
    shell.call = works;
    await press("Try again");
    expect(page()).not.toContain("Not saved yet.");
    expect((await run("workouts.current.get.v1", {})).current?.items[0]?.sets[0]?.v).toMatchObject({ weight: 60, reps: 8 });
    await press("Back to all workouts");
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
  it("takes over what another window wrote, and leaves when it is finished there", async () => {
    await begin();
    const { current } = await run("workouts.current.get.v1", {}), [bench, ...rest] = current?.items ?? [];
    if (!current || !bench) throw new Error("no workout");
    await run("workouts.current.save.v1", { current: { ...current, items: [{ ...bench, sets: [{ v: { weight: 70, weightUnit: "kg", reps: 3 } }] }, ...rest] } });
    await fire("storage.changed", { key: "current" });
    expect(value("Bench press, set 1, weight in kg")).toBe("70");
    await run("workouts.finish.v1", {});
    await fire("storage.changed", { key: "month:2026-12" });
    expect(rows()).toEqual(["Push", "Bench press"]);
  });
  it("rests by the clock, also while the pane was hidden, and only when asked for", async () => {
    await begin();
    await press("Bench press, set 1: write down 60 kg × 8");
    expect(document.querySelector(".rest")).toBeNull();
    await run("workouts.setup.set.v1", { restSeconds: 90 });
    await fire("storage.changed", { key: "setup" });
    await press("Bench press, set 2: write down 60 kg × 8");
    expect(document.querySelector("[role=timer]")?.textContent).toMatch(/^1:(30|29)$/);
    await fire("visibility", false);
    host.clock.advance(60_000);
    await fire("visibility", true);
    expect(document.querySelector("[role=timer]")?.textContent).toMatch(/^0:(30|29)$/);
    host.clock.advance(60_000);
    await fire("visibility", true);
    expect(document.querySelector(".rest")?.textContent).toContain("Rest is over");
    await press("Close rest timer");
    expect(document.querySelector(".rest")).toBeNull();
  });
  it("makes a set a warm-up at one press: it has no number, and is offered as one the next time", async () => {
    await begin();
    const numbers = (): string[] => all(".ex:first-of-type .set-n").map((n) => n.textContent ?? "");
    await press("Bench press, set 1: warm-up");
    expect(numbers()).toEqual(["W", "1", "2"]);
    // What counts keeps last time's sets that count: the first of them is beside its first.
    expect(all(".set .set-last").map((s) => s.textContent)).toEqual(["", "60 kg × 8", "60 kg × 8", ""]);
    await type("Bench press, warm-up, weight in kg", "40"); await type("Bench press, warm-up, reps", "10");
    await press("Bench press, set 1: write down 60 kg × 8");
    await press("More for Bench press"); await press("Add a warm-up set", "[role=menuitem]");
    expect(numbers()).toEqual(["W", "W", "1", "2"]);
    expect(at()).toBe("Bench press, warm-up 2, weight in kg");
    await press("Bench press, warm-up 2: write down 40 kg × 10");
    await press("Finish");
    expect(document.querySelector(".rows li .mini-lr-sub")?.textContent).toContain("Bench press");
    await begin();
    expect(numbers()).toEqual(["W", "W", "1", "2", "3"]);
    expect(page()).toContain("60 kg × 8"); expect(all(".last-line").map((l) => l.textContent).join("")).not.toContain("40 kg");
    await press("Bench press, warm-up: write down 40 kg × 10");
    // Pressed again it counts, with the numbers it has.
    await press("Bench press, warm-up: warm-up");
    expect(numbers()).toEqual(["1", "W", "2", "3", "4"]);
    expect(control(/^Bench press, set 1 done, 40 kg × 10/)).toBeTruthy();
  });
  it("closes the rest time with Done also while it is still being saved", async () => {
    await run("workouts.setup.set.v1", { restSeconds: 60 });
    await begin();
    await press("Bench press, set 1: write down 60 kg × 8"); await press("Rest time after Bench press");
    const call = shell.call, held: { go?: () => void } = {};
    shell.call = async (action, input) => { if (action === "workouts.exercise.save.v1") await new Promise<void>((r) => { held.go = r; }); return call?.(action, input); };
    const s = control("Rest timer") as HTMLSelectElement;
    await act(async () => { s.value = "180"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await press("Done");
    held.go?.(); await settle(150);
    expect(all("[role=dialog]")).toHaveLength(0);
    expect((await run("workouts.exercise.list.v1", {})).exercises.find((e) => e.name === "Bench press")).toMatchObject({ restSeconds: 180 });
  });
  it("rests longer after one exercise than after the others, set at the timer or in the exercise's menu", async () => {
    await run("workouts.setup.set.v1", { restSeconds: 60 });
    await begin();
    const left = (): string => document.querySelector("[role=timer]")?.textContent ?? "";
    const choose = async (v: string): Promise<void> => { const s = control("Rest timer") as HTMLSelectElement; await act(async () => { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(150); };
    await press("Bench press, set 1: write down 60 kg × 8");
    expect(left()).toMatch(/^(1:00|0:59)$/);
    await press("Rest time after Bench press");
    expect(all<HTMLSelectElement>("[role=dialog] select")[0]?.selectedOptions[0]?.textContent).toBe("As usual (1 min)");
    // The one that runs goes by it at once.
    await choose("180");
    expect(left()).toMatch(/^(3:00|2:5\d)$/);
    await press("Done");
    await press("Bench press, set 2: write down 60 kg × 8");
    expect(left()).toMatch(/^(3:00|2:5\d)$/);
    await type("Plank, set 1, time in seconds", "45"); await act(async () => { (document.activeElement as HTMLElement).blur(); }); await settle();
    expect(left()).toMatch(/^(1:00|0:59)$/);
    await press("More for Plank"); await press(/^Rest time…/, "[role=menuitem]"); await choose("0"); await press("Done");
    expect(document.querySelector(".rest")).toBeNull();
    // Off for all: the exercise with a rest of its own still has it.
    await run("workouts.setup.set.v1", { restSeconds: 0 }); await fire("storage.changed", { key: "setup" });
    await press("Bench press, set 3: write down 60 kg × 7");
    expect(left()).toMatch(/^(3:00|2:5\d)$/);
  });
  it("says in the title of its pane that there is a rest, how long, and that it is over", async () => {
    await run("workouts.setup.set.v1", { restSeconds: 90 });
    await begin();
    await press("Bench press, set 1: write down 60 kg × 8");
    expect(String(shell.title[1])).toMatch(/^Rest 1:(30|29)$/);
    // Out of sight the seconds would stand still: only that there is a rest is said.
    await fire("visibility", false);
    expect(shell.title).toEqual(["Workouts", "Resting"]);
    host.clock.advance(100_000);
    await fire("visibility", true);
    expect(shell.title).toEqual(["Workouts", "Rest is over"]);
    await press("Close rest timer");
    expect(shell.title).toEqual(["Workouts", "Under way"]);
  });
  it("says how far it is: the sets written down and how long it takes", async () => {
    await begin();
    const sub = () => document.querySelector(".top-text p")?.textContent ?? "";
    expect(sub()).toBe("");
    await press("Bench press, set 1: write down 60 kg × 8");
    expect(sub()).toMatch(/^1 of \d+ sets$/);
    host.clock.advance(25 * 60_000);
    await fire("visibility", true);
    expect(sub()).toMatch(/^1 of \d+ sets · 25 min$/);
  });
  it("types a new weight once: the sets after it go on with it", async () => {
    await begin();
    await type("Bench press, set 1, weight in kg", "65"); await press(/^Bench press, set 1: write down/);
    expect(value("Bench press, set 1, weight in kg")).toBe("65");
    await press("Bench press, set 2: write down 65 kg × 8");
    expect(value("Bench press, set 2, weight in kg")).toBe("65");
    // Last time's third set had the same weight and fewer reps.
    control("Bench press, set 3: write down 65 kg × 7");
  });
  it("swaps an exercise for another in its place, keeps what was written down, and takes it back", async () => {
    await begin();
    const heads = () => all(".ex h2").map((h) => h.textContent);
    const was = heads();
    await press("Bench press, set 1: write down 60 kg × 8");
    await press("More for Bench press"); await press("Swap for another…", "[role=menuitem]");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("In place of Bench press");
    await type("Find or name an exercise", "Dips"); await key("Enter");
    expect(heads()).toEqual(["Bench press", "Dips", ...was.slice(1)]);
    expect(all('[aria-label="Bench press"] .set')).toHaveLength(1);
    await press("Undo");
    expect(heads()).toEqual(was);
    expect(value("Bench press, set 1, weight in kg")).toBe("60");
  });
  it("puts an exercise last in one press", async () => {
    for (const name of ["A", "B", "C"]) await run("workouts.exercise.save.v1", { name, kind: "reps" });
    const ids = (await run("workouts.exercise.list.v1", {})).exercises;
    await run("workouts.plan.save.v1", { name: "Three", exercises: ["A", "B", "C"].map((n) => ({ id: ids.find((e) => e.name === n)?.id ?? "" })) });
    await open(); await press("Start a workout"); await press("Three", "[role=menuitem]");
    const heads = () => all(".ex h2").map((h) => h.textContent);
    await press("More for A"); await press("Do it last", "[role=menuitem]");
    expect(heads()).toEqual(["B", "C", "A"]);
    await press("Undo");
    expect(heads()).toEqual(["A", "B", "C"]);
  });
  it("says what was the best ever, only when it was better than before", async () => {
    await begin();
    await press("Bench press, set 1: write down 60 kg × 8"); await press("Finish");
    expect(told()).not.toContain("New best");
    await add("bench press 62.5 kg 1x8");
    expect(told()).toContain("New best: Bench press 62.5 kg × 8.");
    await add("rowing machine 2000 m in 9 min");
    expect(told()).not.toContain("New best");
  });
  it("opens from a plan the launcher names, and never begins a second one", async () => {
    const [plan] = (await run("workouts.plan.list.v1", {})).plans;
    await open({ start: plan?.id });
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "Plank"]);
    await close();
    await open({ start: "" });
    expect(all("h2").map((h) => h.textContent)).toEqual(["Bench press", "Plank"]);
    expect(told()).toBe("");
  });
  it("does not begin again because its pane is drawn again", async () => {
    shell.handoff = { initial: true, resume: true, redelivered: false };
    await open({ start: "" });
    shell.handoff = undefined;
    expect(rows()).toEqual(["Bench press"]);
    expect((await run("workouts.current.get.v1", {})).current).toBeNull();
  });
});

describe("looking back", () => {
  beforeEach(async () => {
    await run("workouts.log.v1", { text: "bench 57.5 3x8", date: "2026-12-02" });
    await run("workouts.log.v1", { text: "bench 60 3x8, row 50 3x10", date: "2026-12-16", name: "Push" });
    await run("workouts.log.v1", { text: "ran 5 km in 28 min", date: "2026-12-22" });
  });
  it("lists workouts by week and says nothing of the weeks without one", async () => {
    await open();
    expect(all(".week h2").map((h) => h.textContent)).toEqual(["This week1 workout", "Last week1 workout", "30 November to 6 December1 workout"]);
    expect(rows()).toEqual(["Run", "Push", "Bench press"]);
  });
  it("begins the week on Sunday where the person's weeks do, also in the widget", async () => {
    livesIn("US");
    await run("workouts.log.v1", { text: "yoga 45 min", date: "2026-12-20" });
    await run("workouts.log.v1", { text: "swam 1 km", date: "2026-12-19" });
    await open();
    expect(all(".week h2").map((h) => h.textContent).slice(0, 2)).toEqual(["This week2 workouts", "Last week2 workouts"]);
    expect(await run("workouts.widget.week.v1", {})).toMatchObject({ value: 2, subtitle: "this week" });
  });
  it("deletes with the Delete key, keeps the keyboard in the list, and brings it back", async () => {
    await open();
    const first = document.querySelector<HTMLElement>(".rows .mini-lr-main");
    // The list is one stop for Tab, not one for every button in it.
    expect(all(".week:first-child li button").map((b) => b.tabIndex)).toEqual([0, 0]);
    first?.focus();
    await key("ArrowDown");
    expect(document.activeElement?.closest("li")?.textContent).toContain("Bench press, Row");
    await key("Delete");
    await settle(120);
    expect(rows()).toEqual(["Run", "Bench press"]);
    expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    expect(rows()).toEqual(["Run", "Push", "Bench press"]);
  });
  it("opens a workout, corrects it, and puts it back", async () => {
    await open();
    await act(async () => { all(".rows li")[1]?.querySelector("button")?.click(); });
    await settle();
    expect(all(".done .mini-lr-sub").map((d) => d.textContent)).toEqual(["60 kg × 8, 8, 8", "50 kg × 10, 10, 10"]);
    await press("Edit");
    await type("Bench press, set 3, reps", "6");
    await press("Save");
    expect(all(".done .mini-lr-sub")[0]?.textContent).toBe("60 kg × 8, 8, 6");
    await press("Undo");
    expect(all(".done .mini-lr-sub")[0]?.textContent).toBe("60 kg × 8, 8, 8");
  });
  it("shows kilometres among metres as metres, so that a step or a slip never makes 5 km into 5 m", async () => {
    const { workout } = await run("workouts.log.v1", { text: "ran 400 m in 1:20, 5 km in 28 min" });
    await open({ workout: workout.id });
    await press("Edit");
    expect([value("Run, set 1, distance in metres"), value("Run, set 2, distance in metres")]).toEqual(["400", "5000"]);
    await type("Run, set 1, time in minutes", "1:30");
    await press("Save");
    expect((await run("workouts.get.v1", { id: workout.id })).workout.text).toBe("Run: 400 m in 1 min 30 s, 5 km in 28 min");
    await press("Edit");
    await press("More: Run, set 2, distance in metres");
    await press("Save");
    expect((await run("workouts.get.v1", { id: workout.id })).workout.text).toBe("Run: 400 m in 1 min 30 s, 5100 m in 28 min");
  });
  it("keeps what was changed elsewhere while a workout is open for correcting, and never writes over the same thing", async () => {
    await open();
    await act(async () => { all(".rows li")[1]?.querySelector("button")?.click(); });
    await settle();
    await press("Edit");
    const [, w] = (await run("workouts.recent.v1", {})).workouts;
    await run("workouts.update.v1", { id: w?.id ?? "", note: "Slept badly" });
    await type("Bench press, set 3, reps", "6");
    await press("Save");
    expect((await run("workouts.get.v1", { id: w?.id ?? "" })).workout).toMatchObject({ note: "Slept badly", exercises: [{ text: "60 kg × 8, 8, 6" }, {}] });
    await press("Edit");
    await run("workouts.update.v1", { id: w?.id ?? "", exercises: [{ name: "Bench press", sets: [{ weight: 70, reps: 5 }] }] });
    await type("Bench press, set 1, reps", "9");
    await press("Save");
    expect(told()).toContain("was changed again since, so it was left as it is.");
    expect(value("Bench press, set 1, reps")).toBe("9");
    expect((await run("workouts.get.v1", { id: w?.id ?? "" })).workout.exercises.map((e) => e.text)).toEqual(["70 kg × 5"]);
  });
  it("asks before changes are left behind", async () => {
    await open();
    await act(async () => { all(".rows li")[1]?.querySelector("button")?.click(); });
    await settle();
    await press("Edit");
    await type("Bench press, set 1, reps", "9");
    await press("Back without saving");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Leave without saving?");
    await press("Discard changes");
    expect(all(".done .mini-lr-sub")[0]?.textContent).toBe("60 kg × 8, 8, 8");
  });
  it("shows an exercise over time, and deletes it only after asking", async () => {
    await open();
    await press("Exercises", "[role=tab]");
    expect(rows()).toEqual(["Run", "Bench press", "Row"]);
    await act(async () => { all(".rows li")[1]?.querySelector("button")?.click(); });
    await settle();
    expect(document.querySelector("dl.best")?.textContent).toBe("Heaviest60 kg × 8 16 December");
    expect(document.querySelector("figure")?.getAttribute("aria-label")).toBe("Heaviest set of Bench press, from 57.5 kg × 8 on 2 December to 60 kg × 8 on 16 December. The best is 60 kg × 8.");
    expect(rows()).toEqual(["60 kg × 8, 8, 8", "57.5 kg × 8, 8, 8"]);
    await press("More for Bench press"); await press("Delete exercise", "[role=menuitem]");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("from 2 workouts");
    await press("Delete exercise", "[role=dialog] .btn.danger");
    expect(rows()).toEqual(["Run", "Row"]);
    await press("Undo");
    expect(rows()).toEqual(["Run", "Bench press", "Row"]);
  });
  it("tries again when an exercise or an older workout could not be read, and not when it is gone", async () => {
    const works = shell.call, [w] = (await run("workouts.recent.v1", { limit: 1 })).workouts;
    const failing = (action: string): void => { shell.call = (a, i) => (a === action ? Promise.reject(new Error("Mini is locked.")) : works?.(a, i) ?? Promise.reject(new Error("No host"))); };
    failing("workouts.exercise.history.v1");
    await open({ exercise: w?.exercises[0]?.id });
    expect(page()).toContain("Mini is locked.");
    shell.call = works;
    await press("Try again");
    expect(page()).toContain("Every time");
    await close();
    await open({ workout: "w_gone" });
    expect(all("button").map(nameOf)).toContain("Back");
    expect(all("button").map(nameOf)).not.toContain("Try again");
    await close();
    failing("workouts.get.v1");
    await open({ workout: "w_old" });
    expect(page()).toContain("Mini is locked.");
    expect(all("button").map(nameOf)).toContain("Try again");
  });
  it("shows pounds when they are chosen, and 60 kg as 60 kg again after", async () => {
    await open();
    await press("More"); await press(/Units and rest timer/, "[role=menuitem]");
    await press("Pounds"); await press("Done");
    await act(async () => { all(".rows li")[1]?.querySelector("button")?.click(); });
    await settle();
    expect(all(".done .mini-lr-sub")[0]?.textContent).toBe("132.3 lb × 8, 8, 8");
    await run("workouts.setup.set.v1", { weightUnit: "kg" });
    await fire("storage.changed", { key: "setup" });
    expect(all(".done .mini-lr-sub")[0]?.textContent).toBe("60 kg × 8, 8, 8");
  });
  it("copies everything as a table", async () => {
    const wrote: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { wrote.push(t); } } });
    await open();
    await press("More"); await press("Copy everything as a table", "[role=menuitem]");
    expect(told()).toContain("Copied 3 workouts as a table.");
    expect(wrote[0]?.split("\r\n")).toHaveLength(12);
  });
});

describe("plans", () => {
  it("makes a plan, puts it in order, and asks for a name", async () => {
    await open();
    await press("Plans", "[role=tab]");
    await press("New plan");
    expect(at()).toBe("Name");
    await press("Save plan");
    expect(page()).toContain("Give the plan a name, like Upper body.");
    await type("Name", "Morning");
    await press("Add exercises");
    for (const n of ["plank", "run"]) { await type("Find or name an exercise", n); await key("Enter"); }
    await press("Done");
    await type("Sets of Plank", "3"); await type("Time of Plank", "1:15");
    await type("Distance (km) of Run", "abc");
    await press("Save plan");
    expect(page()).toContain("Write the distance as a number, like 5.");
    await type("Distance (km) of Run", "2,5");
    await press("Move Run up");
    await press("Save plan");
    expect(all(".plans .mini-lr-sub").map((s) => s.textContent)).toEqual(["Run 2.5 km, Plank 3 × 1 min 15 s"]);
    await press("Undo");
    expect(page()).toContain("Plan what you do often");
  });
  it("says where an exercise of a workout went when it is moved", async () => {
    await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "Plank" }, { name: "Run" }] });
    await open();
    await press("Plans", "[role=tab]");
    await press("Start A");
    await press("More for Run"); await press("Move up", "[role=menuitem]");
    expect(all(".ex h2").map((h) => h.textContent)).toEqual(["Run", "Plank"]);
    expect(document.querySelector("main p[role=status]")?.textContent).toBe("Run, now 1 of 2.");
  });
  it("says which exercise Enter adds, also after one was added", async () => {
    await open();
    await press("Plans", "[role=tab]");
    await press("New plan");
    await press("Add exercises");
    const said = (): string => document.querySelector("#pick-now")?.textContent ?? "";
    await type("Find or name an exercise", "plank");
    expect(said()).toBe("Plank");
    await key("Enter");
    expect(said()).toBe("Plank added.");
    await key("ArrowDown");
    expect(said()).toBe(all(".pick-list [role=option]")[1]?.querySelector(".mini-lr-title")?.textContent);
    await type("Find or name an exercise", "run");
    expect(said()).toBe("Run");
  });
  it("keeps a distance as it was planned, however often the plan is saved in the other unit", async () => {
    await run("workouts.plan.save.v1", { name: "Long", exercises: [{ name: "Run", each: { distance: 5, distanceUnit: "km" } }] });
    await run("workouts.setup.set.v1", { distanceUnit: "mi" });
    await open();
    await press("Plans", "[role=tab]");
    await press("Long: Run 3.11 mi. Edit");
    expect(value("Distance (mi) of Run")).toBe("3.11");
    await type("Name", "Long run");
    await press("Save plan");
    expect((await run("workouts.plan.list.v1", {})).plans[0]?.exercises[0]?.each).toEqual({ distance: 5, distanceUnit: "km" });
  });
  it("keeps the exercises that were added to a plan elsewhere while it is given another name", async () => {
    const { plan } = await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "Run" }] });
    await open();
    await press("Plans", "[role=tab]");
    await press("A: Run. Edit");
    await run("workouts.plan.save.v1", { id: plan.id, exercises: [{ name: "Run" }, { name: "Plank", sets: 3 }] });
    await type("Name", "Morning");
    await press("Save plan");
    expect(all(".plans .mini-lr-title").map((s) => s.textContent)).toEqual(["Morning"]);
    expect(all(".plans .mini-lr-sub").map((s) => s.textContent)).toEqual(["Run, Plank 3 sets"]);
  });
  it("puts back an exercise taken out of a plan, with its sets and where it stood", async () => {
    await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "Plank", sets: 3 }, { name: "Run" }] });
    await open();
    await press("Plans", "[role=tab]");
    const names = (): string[] => all(".plan-name").map((n) => n.textContent ?? "");
    await press("A: Plank 3 ×, Run. Edit".replace("Plank 3 ×, Run", (await run("workouts.plan.list.v1", {})).plans[0]?.text ?? ""));
    await press("Take out Plank");
    expect(names()).toEqual(["Run"]);
    expect(told()).toContain("Plank taken out.");
    await press("Undo");
    expect(names()).toEqual(["Plank", "Run"]);
    expect(value("Sets of Plank")).toBe("3");
    // Its Undo goes with the form.
    await press("Take out Run");
    await press("Back without saving"); await press("Discard changes");
    expect(told()).toBe("");
    expect((await run("workouts.plan.list.v1", {})).plans[0]?.exercises).toHaveLength(2);
  });
  it("duplicates, reorders and deletes with a way back", async () => {
    await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "Run" }] });
    await open();
    await press("Plans", "[role=tab]");
    await press("More for A"); await press("Duplicate", "[role=menuitem]");
    expect(rows()).toEqual(["A", "A 2"]);
    await press("More for A 2"); await press("Move up", "[role=menuitem]");
    expect(rows()).toEqual(["A 2", "A"]);
    await press("More for A"); await press("Delete", "[role=menuitem]");
    expect(rows()).toEqual(["A 2"]);
    await press("Undo");
    expect(rows()).toEqual(["A 2", "A"]);
  });
});

it("moves on to the next day at midnight while it is open", async () => {
  await run("workouts.log.v1", { text: "ran 5 km" });
  await open();
  expect(document.querySelector(".day")?.textContent).toBe("Today");
  host.clock.advance(24 * 3_600_000);
  await fire("visibility", true);
  expect(document.querySelector(".day")?.textContent).toBe("Wed 23");
});

it("opens a workout or a plan from what it is linked to, tells Mini which one is on screen, and never loses what was typed", async () => {
  const { workout } = await run("workouts.log.v1", { text: "ran 5 km" }), { plan } = await run("workouts.plan.save.v1", { name: "Upper body", exercises: [{ name: "Bench press" }] });
  await open();
  const go = async (k: string): Promise<void> => { await act(async () => { shell.open?.(k); }); await settle(); };
  for (const k of ["mine:gone", workout.id]) { await go(k); expect(told()).toContain("That workout is not there any more."); }
  expect(shell.linkable.filter(Boolean)).toEqual([]);
  await go(`mine:${workout.id}`);
  expect(document.querySelector("h1")?.textContent).toBe("Run");
  expect(shell.linkable.at(-1)).toEqual({ key: `mine:${workout.id}`, title: "Run" });
  await go(`mine:${plan.id}`);
  expect(value("Name")).toBe("Upper body");
  expect(shell.linkable.at(-1)).toEqual({ key: `mine:${plan.id}`, title: "Upper body" });
  await type("Name", "Arms"); await go(`mine:${workout.id}`);
  expect(told()).toContain("Finish or close what is open in Workouts first.");
  expect(value("Name")).toBe("Arms");
  await press("Back without saving"); await press("Discard changes");
  expect(shell.linkable.at(-1)).toBeNull();
  expect(control("Plans", "[role=tab]").getAttribute("aria-selected")).toBe("true");
});

describe("a plan in Schedule", () => {
  let id: string;
  const underWay = async () => (await run("workouts.current.get.v1", {})).current;
  const arrive = async (plan: string, handoff?: unknown): Promise<void> => { await act(async () => { shell.arrive?.({ plan }, handoff); }); await settle(); };
  const put = async (): Promise<void> => { await press("More for Legs"); await press("Put it in Schedule", "[role=menuitem]"); };
  beforeEach(async () => { id = (await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Squat", sets: 3, each: { reps: 5 } }] })).plan.id; });

  it("hands over the name, an hour and the way back, and says only what went wrong", async () => {
    await open({ plans: true });
    await put();
    expect(shell.sent).toEqual([{ intent: "create.event", data: { title: "Legs", start: "2026-12-23T11:00", end: "2026-12-23T12:00", back: { view: "main", params: { plan: id } } } }]);
    expect(told()).toBe("");
    shell.reply = { ok: false, status: "cancelled" }; await put();
    expect(told()).toBe("");
    shell.reply = { ok: false, status: "none" }; await put();
    expect(told()).toContain("Schedule is not here. Add it from the Library, then try again.");
    shell.reply = { ok: false, status: "failed", error: { message: "Schedule is busy." } }; await put();
    expect(told()).toContain("Schedule is busy.");
  });
  it("offers tomorrow morning when it is late", () => {
    const hours = (h: number) => { const { start, end } = eventOf({ id: "p", name: "Legs" }, new Date(2026, 11, 31, h, 30)); return [start, end]; };
    expect(hours(20)).toEqual(["2026-12-31T21:00", "2026-12-31T22:00"]);
    for (const h of [21, 23]) expect(hours(h)).toEqual(["2027-01-01T09:00", "2027-01-01T10:00"]);
  });
  it("opens from the event, ready to start, also when the app is open already", async () => {
    await open({ plan: id });
    expect(value("Name")).toBe("Legs");
    await press("Back without saving");
    expect(control("Plans", "[role=tab]").getAttribute("aria-selected")).toBe("true");
    await press("Exercises", "[role=tab]"); await arrive(id);
    expect(value("Name")).toBe("Legs");
    // With something typed there is something to save first.
    await type("Name", "Legs and back");
    expect(all("button").map(nameOf)).not.toContain("Start Legs");
    await arrive(id);
    expect(told()).toContain("Finish or close what is open in Workouts first."); expect(value("Name")).toBe("Legs and back");
    await press("Back without saving"); await press("Discard changes"); await arrive(id);
    await press("Start Legs");
    expect(all("h2").map((h) => h.textContent)).toEqual(["Squat"]);
    expect((await underWay())?.name).toBe("Legs");
  });
  it("says so when the plan was deleted since, and not again when its pane is drawn again", async () => {
    await run("workouts.plan.delete.v1", { id });
    await open({ plan: id });
    expect(told()).toContain("That plan is not there any more.");
    expect(control("Plans", "[role=tab]").getAttribute("aria-selected")).toBe("true");
    await press("Workouts", "[role=tab]"); await arrive(id, { initial: true, resume: true, redelivered: false });
    expect(told()).toBe("");
  });
  it.each([["as the app opens", false], ["while it is open", true]])("keeps a workout under way, %s", async (_when, later) => {
    await run("workouts.start.v1", {});
    const before = await underWay();
    await open(later ? {} : { plan: id });
    if (later) await arrive(id);
    expect(value("Name")).toBe("Legs"); expect(all("button").map(nameOf)).not.toContain("Start Legs");
    expect(await underWay()).toEqual(before);
    await press("Back without saving");
    expect(control("Finish")).toBeTruthy(); expect(await underWay()).toEqual(before);
    await arrive("gone");
    expect(told()).toContain("That plan is not there any more."); expect(control("Finish")).toBeTruthy();
    expect(await underWay()).toEqual(before);
  });
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves in the workout under way", () => {
  afterEach(stopWatching);
  it("a set comes and goes, its tick pops, and the rest timer comes with it, takes more time in place and goes when it is stopped", async () => {
    await run("workouts.setup.set.v1", { restSeconds: 60 }); await run("workouts.log.v1", { text: "bench press 60 kg 3x8", date: "2026-12-21" }); await run("workouts.start.v1", { exercises: [{ name: "Bench press" }] } as never).catch(() => run("workouts.start.v1", {}));
    await open();
    if (!document.querySelector(".set")) { await press("Bench press"); await settle(80); }
    applyMotion("full"); const seen = watchMoves(), sets = () => all(".set").length, had = sets();
    await press(/^Bench press, set 1: write down/); expect(seen).toContain("pops"); expect(seen).toContainEqual(expect.stringMatching(/^comes Rest/));
    const timer = document.querySelector(".rest"); seen.length = 0; await press("Add 30 s");
    expect(document.querySelector(".rest")).toBe(timer); expect(timer?.textContent).toMatch(/1:(2\d|30)/); expect(seen).toContainEqual(expect.stringMatching(/^pops 1:/));
    seen.length = 0; await press("Stop resting"); expect(document.querySelector(".rest:not([data-exit])")).toBeNull(); expect(seen).toContainEqual(expect.stringMatching(/^goes Rest/));
    seen.length = 0; await press("Add a set of Bench press"); expect(sets()).toBe(had + 1); expect(seen).toContainEqual(expect.stringMatching(/^slides Add set/));
    seen.length = 0; applyMotion("off"); await press(/^Bench press, set 2: write down/); await press("Stop resting"); expect(seen).toEqual([]);
  });
});
