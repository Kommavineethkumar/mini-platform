// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.

import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(),
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.chores" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle },
    typed: () => ({ call }), call,
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: unknown) => host.run<{ chore: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => root.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.settings = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const stops = (q: string) => [...root.querySelectorAll<HTMLElement>(`${q} button`)].filter((b) => b.tabIndex === 0).map(nameOf);

describe("a list of chores", () => {
  beforeEach(async () => { for (const name of ["Descale the kettle", "Water the plants", "Wash the car"]) await run("chores.add.v1", { name, rhythm: "1 week" }); });

  it("is one stop for Tab with its row's own buttons, and the stop follows the arrow keys", async () => {
    await mount();
    expect(stops(".ch-card").map((s) => s.replace(/ .*/, ""))).toHaveLength(3);
    const first = root.querySelector<HTMLElement>(".ch-card button");
    first?.focus();
    await key(first ?? root, "ArrowDown");
    const row = document.activeElement?.closest("li");
    expect(row).not.toBe(first?.closest("li"));
    expect([...(row?.querySelectorAll<HTMLElement>("button") ?? [])].map((b) => b.tabIndex)).toEqual([0, 0, 0]);
    expect(first?.tabIndex).toBe(-1);
  });
  it("takes the keyboard to a chore opened with it in a wide pane, and Escape brings it back", async () => {
    wide = true;
    await mount();
    await press("Water the plants");
    expect(document.activeElement?.tagName).toBe("ASIDE");
    await key(document.activeElement ?? root, "Escape");
    await settle(30);
    expect(document.activeElement?.closest("li")?.textContent).toContain("Water the plants");
  });
  it("goes to the next chore when the one open beside the list is deleted from its page", async () => {
    wide = true;
    await mount();
    const names = [...root.querySelectorAll(".ch-card li")].map((li) => li.querySelector('[data-col="open"]')?.textContent ?? "");
    const open = "Water the plants", at = names.findIndex((n) => n.startsWith(open)), next = names[at + 1] ?? names[at - 1];
    await press(open);
    const more = root.querySelector<HTMLElement>('aside [aria-label="More for Water the plants"]');
    await act(async () => { more?.focus(); more?.click(); });
    await settle();
    await press("Delete");
    await settle(30);
    expect(root.querySelector("aside")).toBeNull();
    expect(document.activeElement?.closest("li")?.querySelector('[data-col="open"]')?.textContent).toBe(next);
  });
  it("keeps the keyboard on the page when Show all goes", async () => {
    for (let i = 0; i < 9; i++) await run("chores.add.v1", { name: `Chore ${i}`, rhythm: "1 week" });
    await mount();
    await type("Search chores", "zzz");
    await press("Show all");
    expect(document.activeElement?.closest(".ch-main")).not.toBeNull();
  });
});

it("goes on in the list when Try again brought it", async () => {
  await run("chores.add.v1", { name: "Wash the car", rhythm: "1 week" });
  const real = shell.call;
  shell.call = () => Promise.reject(new Error("Mini was busy."));
  await mount();
  expect(text()).toContain("could not be read");
  shell.call = real;
  await press("Try again");
  expect(document.activeElement?.closest(".ch-main")).not.toBeNull();
});

describe("Enter in the forms", () => {
  it("adds a chore from the box for how many", async () => {
    await mount();
    await press("Add chore");
    await type("What needs doing", "Clean the filter");
    const n = document.querySelector<HTMLInputElement>('input[type="number"]');
    n?.focus();
    await key(n ?? root, "Enter");
    expect(dialog()).toBeNull();
    expect(text()).toContain("Clean the filter");
  });
  it("marks one done from the box for the day", async () => {
    await run("chores.add.v1", { name: "Wash the car", rhythm: "1 week" });
    await mount();
    await press("More for Wash the car"); await press("Done on another day…");
    await key(document.querySelector('input[type="date"]') ?? root, "Enter");
    expect(dialog()).toBeNull();
  });
});

it("goes to Close when the last deleted chore is brought back", async () => {
  const { chore } = await run("chores.add.v1", { name: "Wash the car", rhythm: "1 week" });
  await run("chores.add.v1", { name: "Water the plants", rhythm: "1 week" });
  await run("chores.delete.v1", { id: chore.id });
  await mount();
  await press("More"); await press("Deleted chores");
  await press("Bring back Wash the car");
  expect(nameOf(document.activeElement ?? root)).toBe("Close");
});

describe("the days on a chore's page", () => {
  const days = () => [...document.querySelectorAll<HTMLElement>(".ch-history button")], at = () => days().indexOf(document.activeElement as HTMLElement);
  it("are one stop for Tab after Show all, with the arrows, Home and End between them, and a removed one leaves the keyboard on its neighbour", async () => {
    const { chore } = await run("chores.add.v1", { name: "Wash the car", rhythm: "1 week" });
    for (let d = 1; d <= 15; d++) await run("chores.done.v1", { id: chore.id, date: `2026-12-${String(d).padStart(2, "0")}` });
    await mount();
    await press("Wash the car");
    await press("Show all 15");
    expect(days()).toHaveLength(15);
    expect(days().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    days()[0]?.focus();
    await key(days()[0] ?? root, "ArrowDown");
    expect(at()).toBe(1);
    expect(days().filter((b) => b.tabIndex === 0)).toEqual([document.activeElement]);
    await key(document.activeElement ?? root, "End");
    expect(at()).toBe(14);
    await key(document.activeElement ?? root, "Home");
    expect(at()).toBe(0);
    await key(document.activeElement ?? root, "ArrowDown");
    const next = nameOf(days()[2] ?? root);
    await press(nameOf(document.activeElement ?? root));
    await press("Remove");
    await settle(30);
    expect(days()).toHaveLength(14);
    expect(nameOf(document.activeElement ?? root)).toBe(next);
  });
});

/** What a screen reader is told without being asked. */
const told = () => [...document.querySelectorAll('[role="status"]')].map((e) => (e.textContent ?? "").trim()).filter(Boolean);

it("says what the line for a first chore is read as, once the typing stops, and what is asked then", async () => {
  await mount(); await settle(20);
  await type("What needs doing, and how often", "water the plants every 3 days");
  expect(told()).toEqual([]);
  await settle(750);
  expect(told()).toEqual([expect.stringMatching(/^[Ww]ater the plants, Every 3 days.*\. When did you last do it\?$/)]);
  await type("What needs doing, and how often", ""); await settle(20);
  expect(told()).toEqual([]);
});

it("a day that cannot be leads back to the day, with the words at it", async () => {
  await run("chores.add.v1", { name: "Wash the car", rhythm: "1 week" });
  await mount();
  const here = () => { const el = document.activeElement as HTMLInputElement; return [el.labels?.[0]?.textContent, el.getAttribute("aria-invalid"), document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent]; };
  await press("More for Wash the car"); await press("Done on another day…");
  await type("Day it was done", "2027-02-01"); await press("Mark done");
  expect(here()).toEqual(["Day it was done", "true", "That day has not come yet. Pick today or a day before it."]);
  await press("Cancel");
  await press("More for Wash the car"); await press("Put off until a day…");
  await type("Due again on", "2026-12-01"); await press("Put off");
  expect(here()).toEqual(["Due again on", "true", "Give a day after today to put it off to."]);
  await type("Due again on", "2027-01-08");
  expect(document.activeElement?.hasAttribute("aria-invalid")).toBe(false);
});
