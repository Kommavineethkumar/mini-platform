// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { lengthKeys, putBack, without } from "../src/lengths";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const KEY = "focus.presets";
const SAVED = [{ title: "Deep block", minutes: 25 }, { title: "Wrting", minutes: 40 }, { title: "Long", minutes: 90 }];
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No button ${name}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const chips = () => [...root.querySelectorAll(".duration")].map((b) => b.textContent?.trim());
const rows = () => [...root.querySelectorAll(".preset-t")].map((b) => b.textContent);

beforeEach(() => { host.reset(); host.store().set(KEY, structuredClone(SAVED)); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("takes a saved length off, and Undo puts it back where it stood and picked as before", async () => {
  await mount();
  await press("40m, Wrting");
  expect(button("Start 40m focus")).toBeDefined();
  await press("Remove Wrting, 40 minutes");
  expect(chips()).toEqual(["25m", "90m", "Other"]);
  expect(host.store().get(KEY)).toEqual([SAVED[0], SAVED[2]]);
  expect(button("Start 25m focus")).toBeDefined();
  expect(root.querySelector("[aria-live]")?.textContent).toBe("Wrting removed.");
  expect(document.activeElement).toBe(button("Undo"));
  await press("Undo");
  expect(host.store().get(KEY)).toEqual(SAVED);
  expect(button("Start 40m focus")).toBeDefined();
  expect(button("Undo")).toBeUndefined();
  expect(document.activeElement).toBe(button("Remove Wrting, 40 minutes"));
});

const shortToLong = (l: { title: string; minutes: number }[]) => [...l].sort((a, b) => a.minutes - b.minutes);
it("saves a length with Enter from either field, and goes to the one that is wrong", async () => {
  await mount();
  const name = root.querySelector<HTMLInputElement>(".custom-row label:not(.mins) input"), mins = root.querySelector<HTMLInputElement>(".custom-row .mins input");
  if (!name || !mins) throw new Error("No fields");
  const write = async (f: HTMLInputElement, text: string) => { await act(async () => { f.focus(); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const enter = async (more: object = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more })); }); await flush(); };
  await write(name, "Reading"); await write(mins, "5"); act(() => name.focus()); await enter();
  expect(host.store().get(KEY)).toEqual(SAVED);
  expect(document.activeElement).toBe(mins);
  await write(mins, "45");
  // Choosing a word in an input method is no save.
  await enter({ isComposing: true });
  expect(host.store().get(KEY)).toEqual(SAVED);
  await enter();
  expect(host.store().get(KEY)).toEqual(shortToLong([...SAVED, { title: "Reading", minutes: 45 }]));
  expect(button("Start 45m focus")).toBeDefined();
  // A name is for those who want one.
  await write(mins, "10"); await enter();
  expect(host.store().get(KEY)).toEqual(shortToLong([...SAVED, { title: "Reading", minutes: 45 }, { title: "10 min block", minutes: 10 }]));
});

it("starts with four lengths in plain words, each under Add or remove a length", async () => {
  host.store().delete(KEY);
  await mount();
  expect(root.querySelector("details.custom > summary")?.textContent).toBe("Add or remove a length");
  expect(rows()).toEqual(["Short block", "Deep block", "Long block", "Full hour"]);
});

it("keeps the last length: it has no Remove", async () => {
  host.store().set(KEY, [SAVED[0]]);
  await mount();
  expect(rows()).toEqual(["Deep block"]);
  expect(root.querySelector('[aria-label^="Remove "]')).toBeNull();
});

it("changes nothing when another window changed the list first, and says so", async () => {
  await mount();
  const other = [...SAVED, { title: "Reading", minutes: 30 }];
  host.store().set(KEY, other);
  await press("Remove Wrting, 40 minutes");
  expect(host.store().get(KEY)).toEqual(other);
  expect(root.querySelector(".custom [role='alert']")?.textContent).toContain("Saved presets changed.");
  expect(button("Undo")).toBeUndefined();
  await press("Try again");
  expect(rows()).toContain("Reading");
});

it("keeps the length on screen when it could not be saved", async () => {
  await mount();
  host.state.failKeys = /presets/;
  await press("Remove Wrting, 40 minutes");
  expect(rows()).toEqual(["Deep block", "Wrting", "Long"]);
  expect(root.querySelector(".custom [role='alert']")?.textContent).toContain("Storage is not available.");
});

it("takes off and puts back by place, and never the only one", () => {
  expect(without([], 0)).toBeNull();
  expect(without(SAVED.slice(0, 1), 0)).toBeNull();
  expect(without(SAVED, 7)).toBeNull();
  const change = without(SAVED, 2);
  expect(change?.next).toEqual(SAVED.slice(0, 2));
  // The list got shorter since: it goes to the end.
  expect(change && putBack(SAVED.slice(0, 1), change.removed)).toEqual([SAVED[0], SAVED[2]]);
});

it("names a length the same after another one is taken off, and tells two that are alike apart", () => {
  const all = [{ title: "Deep", minutes: 50 }, { title: "Quick", minutes: 15 }, { title: "Quick", minutes: 15 }];
  expect(new Set(lengthKeys(all)).size).toBe(3);
  expect(lengthKeys(all.slice(1))).toEqual(lengthKeys(all).slice(1));
});
