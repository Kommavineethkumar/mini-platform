// @vitest-environment happy-dom
// The insights, one day, the days off and a run that can be put right, as a person uses them: the real view on the real worker.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), cap: async (_c: string, _op: string, _args: unknown): Promise<unknown> => ({}), call: async (_action: string, _input: unknown): Promise<unknown> => ({}) }));
vi.mock("@mini/sdk", async (orig) => {
  const on = (name: string, fn: (e: unknown) => void) => { const set = fake.listeners.get(name) ?? new Set(); fake.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return {
    ...(await orig<typeof import("@mini/sdk")>()),
    mini: {
      handle: () => () => {}, app: { id: "dev.mini.habits" }, context: { workspace: "w1" }, on, onResync: () => () => {}, onActive: (fn: (a: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {}, ui: { setTitle: () => {} },
      get settings() { return fake.settings; }, cap: (c: string, op: string, args: unknown) => fake.cap(c, op, args), typed: () => ({ call: (action: string, input: unknown) => fake.call(action, input) }),
    },
  };
});
import { createTestHost } from "@mini/sdk/testing";
import { homeOf } from "@mini/types/region";
import manifest from "../manifest.json";
import { App } from "../src/App";
import { dateText, localDay } from "../src/days";
import worker, { type Actions } from "../src/worker";

let host: ReturnType<typeof createTestHost>, root: HTMLElement, restore: () => void;
const table = worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(input, host.ctx) as Promise<Actions[K]["output"]>;
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const back = (days: number) => dateText(localDay() - days);
beforeEach(() => {
  Object.assign(globalThis, { miniHome: homeOf({ country: "GB" }) });
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9, 0) });
  fake.cap = (c, op, args) => host.ctx.cap(c, op, args); restore = host.clock.install(); fake.listeners.clear();
  fake.call = async (action, input) => structuredClone(await (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(structuredClone(input), host.ctx));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); restore(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...(document.querySelector("[role=dialog]") ?? document).querySelectorAll<HTMLElement>("button,input")].filter((e) => !e.closest("[hidden]"));
const control = (name: string) => { const e = controls().find((x) => nameOf(x) === name) ?? controls().find((x) => nameOf(x).startsWith(name)); if (!e) throw new Error(`There is no ${name}. There is: ${controls().map(nameOf).slice(0, 40).join(" | ")}`); return e; };
const press = async (name: string) => { const e = control(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
/** Undo in the message, also while a dialog is open. */
const undo = async () => { const b = [...document.querySelectorAll<HTMLElement>("button")].filter((x) => nameOf(x) === "Undo").at(-1); await act(async () => { b?.click(); }); await settle(); };
const says = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const title = () => (root.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
const start = async () => { await act(async () => { render(<App />, root); }); await settle(); };
async function kept(name: string, days: number[]) { const { habit } = await run("habits.add.v1", { name, from: back(30) }); for (const d of days) await run("habits.tick.v1", { id: habit.id, date: back(d), done: true }); return habit.id; }

it("offers to put a run right that ended yesterday, once", async () => {
  await kept("Read", [2, 3, 4, 5, 6]); await kept("Walk", [2, 3, 4, 5]);
  await start();
  expect(says()).toContain("Read was at 5 days in a row");
  expect(says()).toContain("It was not ticked yesterday. Did you do it? 1 more after this.");
  await press("I did it");
  expect(says()).toContain("Read is back at 6 days in a row.");
  await undo();
  expect(says()).toContain("Read was at 5 days in a row");
  await press("It was a day off");
  expect(says()).toContain("Read is back at 5 days in a row.");
  await press("Let the run of Walk go");
  expect(root.querySelector(".mend")).toBeNull();
  expect((await run("habits.list.v1", {})).mends).toEqual([]);
});

it("shows how it is going, opens a day to put it right, and a habit and back", async () => {
  await kept("Read", [1, 2, 3, 4, 6, 7, 8]);
  await start();
  await press("How it is going");
  expect(title()).toBe("23% done");
  expect(says()).toContain("Runs that are on");
  await press("Month");
  expect(says()).toContain("Day by day");
  await press("Saturday 19 December: 0 of 1 done");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Not done");
  await press("Read, done");
  expect(says()).toContain("1 of 1 done");
  await press("The day before");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Friday 18 December");
  await press("Done");
  expect(title()).toBe("28% done");
  await press("Read");
  expect(title()).toBe("Read");
  expect(says()).toContain("Longest runs");
  await press("Back");
  expect(title()).toBe("28% done");
  await press("Back");
  expect(title()).toBe("0 of 1 done");
});

it("plans days off from the first screen, says them on top, and takes them back", async () => {
  await kept("Read", [1, 2, 3]); await kept("Walk", [1, 2, 3]);
  await start();
  await press("More"); await press("Days off…");
  await press("Today"); await press("Only some"); await press("Read"); await press("Plan a day off");
  expect(says()).toContain("Planned: Thursday 24 December, for Read.");
  expect(title()).toBe("0 of 1 done");
  expect(says()).toContain("Day off today · 3 days in a row");
  await undo();
  expect(title()).toBe("0 of 2 done");
  await press("How it is going"); await press("Plan days off"); await press("Tomorrow"); await press("Plan a day off"); await press("Back");
  expect(says()).toContain("Day off on Friday 25 December");
  await press("More"); await press("Days off…"); await press("Remove Friday 25 December");
  expect(says()).toContain("None are planned.");
  expect((await run("habits.daysoff.list.v1", {})).daysOff).toEqual([]);
});

it("says so when there is nothing to look back on, and cheers a long run once it is reached", async () => {
  await kept("Read", [1, 2, 3, 4, 5, 6]);
  await start();
  await press("Read, today");
  expect(says()).toContain("Read: 7 days in a row.");
  act(() => render(null, root));
  for (const h of (await run("habits.list.v1", {})).habits) await run("habits.delete.v1", { id: h.id });
  await run("habits.add.v1", { name: "New" });
  await start(); await press("How it is going");
  expect(says()).toContain("Nothing to look back on yet");
});
