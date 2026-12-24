// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  listeners: new Map<string, Set<(e: unknown) => void>>(), title: [] as unknown[], tick: () => {}, fail: "" as string,
  settings: {} as Record<string, unknown>, cap: async (_c: string, _op: string, _args: unknown): Promise<unknown> => ({}),
  call: async (_action: string, _input: unknown): Promise<unknown> => ({}),
}));
vi.mock("@mini/sdk", async (orig) => {
  const on = (name: string, fn: (e: unknown) => void) => { const set = fake.listeners.get(name) ?? new Set(); fake.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return {
    ...(await orig<typeof import("@mini/sdk")>()),
    mini: {
      app: { id: "dev.mini.habits" }, context: { workspace: "w1" }, on, onResync: () => () => {}, onActive: (fn: (a: boolean) => void) => { fn(true); return () => {}; },
      activeInterval: (fn: () => void) => { fake.tick = fn; return () => {}; }, ui: { setTitle: (...a: unknown[]) => { fake.title = a; } },
      get settings() { return fake.settings; }, cap: (c: string, op: string, args: unknown) => fake.cap(c, op, args),
      updateSettings: async (patch: object) => { fake.settings = { ...fake.settings, ...patch }; return fake.settings; },
      typed: () => ({ call: (action: string, input: unknown) => fake.call(action, input) }),
    },
  };
});
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import { App } from "../src/App";
import { dateText, localDay } from "../src/days";
import worker, { type Actions } from "../src/worker";
import { fakeSchedule } from "./schedule";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, root: HTMLElement, restore: () => void;
const table = worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(input, host.ctx) as Promise<Actions[K]["output"]>;
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 9, 0), caps: plan.caps });
  fake.settings = {}; fake.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  fake.listeners.clear(); fake.fail = "";
  fake.call = async (action, input) => { if (fake.fail === action) throw new Error("Storage is not available."); return structuredClone(await (table[action] as (i: unknown, c: unknown) => Promise<unknown>)(structuredClone(input), host.ctx)); };
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const need = <T,>(v: T | null | undefined, what: string): T => { if (v === null || v === undefined) throw new Error(`There is no ${what}. There is: ${names().join(" | ")}`); return v; };
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button,input")].filter((e) => !e.closest("[hidden]"));
const names = () => controls().map(nameOf);
const control = (name: string) => need(controls().find((e) => nameOf(e) === name) ?? controls().find((e) => nameOf(e).startsWith(name)), name);
const press = async (name: string) => { const e = control(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const open = async () => { act(() => render(<App />, root)); await settle(); };
const back = (days: number) => dateText(localDay() - days);

const list = () => [...root.querySelectorAll<HTMLElement>('ul[aria-label="Today"] > li')].map((li) => [...li.querySelectorAll<HTMLElement>("button")]);

describe("the habits of today", () => {
  beforeEach(async () => { for (const name of ["Read", "Walk", "Sing"]) await run("habits.add.v1", { name }); });

  it("are one stop for Tab with one for the week, and the arrows go to the same button of the next habit", async () => {
    await open();
    const rows = list();
    expect(rows).toHaveLength(3);
    // Its name, the newest of the days, the tick, and More.
    expect(rows.map((r) => r.filter((b) => b.tabIndex === 0).length)).toEqual([4, 0, 0]);
    const tick = rows[0]?.find((b) => b.classList.contains("tick"));
    tick?.focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(rows[1]?.find((b) => b.classList.contains("tick")));
    expect(rows.map((r) => r.filter((b) => b.tabIndex === 0).length)).toEqual([0, 4, 0]);
    await key("End");
    expect(document.activeElement).toBe(rows[2]?.find((b) => b.classList.contains("tick")));
  });
  it("go from day to day with Left and Right", async () => {
    await open();
    const days = [...root.querySelectorAll<HTMLElement>(".strip button")].slice(0, 6);
    expect(days.map((d) => d.tabIndex)).toEqual([-1, -1, -1, -1, -1, 0]);
    days[5]?.focus();
    await key("ArrowLeft");
    expect(document.activeElement).toBe(days[4]);
    await key("ArrowRight");
    expect(document.activeElement).toBe(days[5]);
  });
});

it("goes back with Escape, once a menu or a dialog that is open has had it", async () => {
  for (const name of ["Read", "Walk"]) await run("habits.add.v1", { name });
  await open();
  const heading = () => root.querySelector("h1")?.textContent;
  await press("Walk");
  await press("Edit");
  await key("Escape");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(heading()).toBe("Walk");
  await press("More");
  await key("Escape");
  expect(document.querySelector(".mini-menu")).toBeNull();
  expect(heading()).toBe("Walk");
  await key("Escape");
  expect(heading()).toBe("0 of 2 done");
  expect(document.activeElement?.closest("[data-habit]")?.querySelector(".habit-name")?.textContent).toBe("Walk");
  // Today is the first screen: there is nothing to go back to.
  await key("Escape");
  expect(heading()).toBe("0 of 2 done");
  await run("habits.update.v1", { habit: "Read", stopped: true });
  await act(async () => { for (const fn of fake.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.habits", key: "x" }); await new Promise((r) => setTimeout(r, 160)); });
  await settle();
  await press("More"); await press("Stopped habits");
  await press("Read"); await key("Escape");
  expect(heading()).toBe("Stopped habits");
  await key("Escape");
  expect(heading()).toBe("0 of 1 done");
});

it("keeps the calendar's Tab stop on the same day when earlier weeks come in before it", async () => {
  await run("habits.add.v1", { name: "Read", from: back(200) });
  await open();
  await press("Read");
  const stop = () => root.querySelector<HTMLElement>('.cal button[tabindex="0"]');
  stop()?.focus();
  await key("ArrowUp");
  const day = stop()?.getAttribute("aria-label");
  await press("Show earlier weeks");
  expect(stop()?.getAttribute("aria-label")).toBe(day);
});
