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
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as unknown,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.keepintouch" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle },
    typed: () => ({ call }), call,
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    request: async () => { if (shell.apps instanceof Error) throw shell.apps; return shell.apps; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: unknown) => host.run<{ person: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => { const c = e.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll("[aria-hidden]")) x.remove(); return e.getAttribute("aria-label") ?? c.textContent?.trim() ?? ""; };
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
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.settings = {}; shell.apps = []; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const add = async (name: string, x: Record<string, unknown> = {}) => (await run("keepintouch.person.add.v1", { name, ...x })).person.id;

const stops = () => [...root.querySelectorAll<HTMLElement>(".kt-card button")].filter((b) => b.tabIndex === 0);

describe("the lists of people", () => {
  it("are one stop for Tab each, and the stop follows the arrow keys", async () => {
    for (const name of ["Ana", "Ben", "Carla", "Dan"]) await add(name);
    await mount();
    expect(new Set(stops().map((b) => b.closest("li")))).toHaveProperty("size", 1);
    const first = root.querySelector<HTMLElement>(".kt-card button");
    first?.focus();
    await key(first ?? root, "ArrowDown");
    expect(stops()).toContain(document.activeElement);
    expect(new Set(stops().map((b) => b.closest("li")))).toHaveProperty("size", 1);
  });
  it("take the keyboard to a person opened with it in a wide pane, and Escape brings it back", async () => {
    await add("Ana"); await add("Ben");
    wide = true;
    await mount();
    await press("Ben");
    expect(document.activeElement?.tagName).toBe("ASIDE");
    await key(document.activeElement ?? root, "Escape");
    await settle(30);
    expect(document.activeElement?.closest("li")?.textContent).toContain("Ben");
  });
  it("keep the keyboard among the circles when the button for more of them goes", async () => {
    for (let i = 0; i < 8; i++) await add(`Person ${i}`, { circles: [`Circle ${i}`] });
    await mount();
    await press("2 more");
    expect(nameOf(document.activeElement ?? root)).toMatch(/^Circle/);
  });
});

it("steps out of a half written note with Escape, and only then puts the person away", async () => {
  await add("Ana");
  wide = true;
  await mount();
  await press("Ana");
  const line = await type("Something worth remembering", "Moves in March");
  await key(line, "Escape");
  expect(line.isConnected).toBe(true);
  expect(line.value).toBe("Moves in March");
  expect(nameOf(document.activeElement ?? root)).toBe("Add this note");
  await key(document.activeElement ?? root, "Escape");
  expect(document.querySelector("aside")).toBeNull();
});

it.each([["Something worth remembering", "Add this note"], ["A gift idea", "Add this gift idea"]])("steps out of “%s” the same way in the sheet of a narrow pane, where Escape on an empty line closes the sheet, or first the line that was asked for", async (label, button) => {
  await add("Ana");
  await mount();
  await press("Ana");
  const sheet = () => document.querySelector('.mini-sheet[role="dialog"]');
  if (label === "A gift idea") await press("Add a gift idea");
  const line = await type(label, "Moves in March");
  await settle();
  await key(line, "Escape");
  expect(sheet()).not.toBeNull();
  expect(line.value).toBe("Moves in March");
  expect(nameOf(document.activeElement ?? root)).toBe(button);
  await type(label, "");
  await settle();
  await key(line, "Escape");
  if (label === "A gift idea") {
    expect(line.isConnected).toBe(false);
    expect(sheet()).not.toBeNull();
    await settle(20);
    await key(document.activeElement ?? root, "Escape");
  }
  expect(sheet()).toBeNull();
});

it("goes to Close when the last deleted person is brought back", async () => {
  const id = await add("Ana");
  await add("Ben");
  await run("keepintouch.person.delete.v1", { id });
  await mount();
  await press("More"); await press("Deleted people");
  await press("Bring back Ana");
  expect(nameOf(document.activeElement ?? root)).toBe("Close");
});

describe("the talks on a person's page", () => {
  const talks = () => [...document.querySelectorAll<HTMLElement>("[data-days] button")], at = () => talks().indexOf(document.activeElement as HTMLElement);
  it("are one stop for Tab after Show all, with the arrows, Home and End between them", async () => {
    const id = await add("Ana");
    for (let d = 1; d <= 12; d++) await run("keepintouch.talked.v1", { id, date: `2026-12-${String(d).padStart(2, "0")}` });
    await mount();
    await press("Ana");
    await press("Show all 12");
    expect(talks()).toHaveLength(12);
    expect(talks().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    talks()[0]?.focus();
    await key(talks()[0] ?? root, "ArrowDown");
    expect(at()).toBe(1);
    expect(talks().filter((b) => b.tabIndex === 0)).toEqual([document.activeElement]);
    await key(document.activeElement ?? root, "End");
    expect(at()).toBe(11);
    await key(document.activeElement ?? root, "Home");
    expect(at()).toBe(0);
  });
});

it.each([["beside the list", true], ["in a sheet", false]])("puts an empty line for a gift idea away with Escape, and leaves the person open %s", async (_where, room) => {
  wide = room;
  await add("Ana");
  await mount();
  await press("Ana");
  await press("Add a gift idea");
  const line = document.activeElement as HTMLInputElement;
  expect(line.getAttribute("aria-label")).toBe("A gift idea");
  await key(line, "Escape");
  await settle(20);
  expect(nameOf(document.activeElement as Element)).toBe("Add a gift idea");
  expect(document.querySelector(".kt-page")).toBeTruthy();
  await key(document.activeElement as Element, "Escape");
  await settle(20);
  expect(document.querySelector(".kt-page")).toBeNull();
});

describe.each([["beside the list", true], ["in a sheet", false]])("words not added yet, %s", (_where, room) => {
  const line = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const twice = async (from: Element) => { await key(from, "Escape"); await key(document.activeElement ?? root, "Escape"); await settle(20); };

  it.each([["Something worth remembering", "Add this note"], ["A gift idea", "Add this gift idea"]])("are in “%s” again after the person was put away, until they are added", async (label, button) => {
    wide = room;
    await add("Ana"); await add("Ben");
    await mount();
    await press("Ana");
    if (label === "A gift idea") await press("Add a gift idea");
    await twice(await type(label, "A kite"));
    expect(document.querySelector(".kt-page")).toBeNull();
    await press("Ben");
    expect(line(label)?.value ?? "").toBe("");
    await twice(document.activeElement ?? root);
    await press("Ana");
    expect(line(label)?.value).toBe("A kite");
    // Opened to look, not to go on writing: the keyboard is where it always is.
    expect(document.activeElement).not.toBe(line(label));
    await press(button);
    expect(line(label)?.value).toBe("");
    await press("Ben"); await press("Ana");
    expect(line(label)?.value).toBe("");
  });
});
