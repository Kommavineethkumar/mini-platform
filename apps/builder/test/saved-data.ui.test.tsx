// @vitest-environment happy-dom
// Saved data on the screen (ui/DataView.tsx): add, change in place, tick and delete, and undo, over what was put in while trying.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Kv } from "../src/core/savedData";
import { SavedData } from "../src/ui/DataView";

const html = `<script type="application/json" data-mini-tables>{"jobs":{"one":"job","title":"name","fields":{"name":"text!","status":"choice:To do|Done","price":"number"}}}</script>`;
let root: HTMLElement, kv: Kv, version: number, n = 0;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); kv = {}; version = 0; n++; });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const draw = () => act(() => { render(h(SavedData, { html, name: "Jobs", place: `p${n}|empty`, tried: { version, get: () => kv, put: (next: Kv) => { kv = next; version++; draw(); }, restart: () => { kv = {}; version++; draw(); } }, onTry: vi.fn() }), root); });
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (words: string) => [...document.querySelectorAll("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words).at(-1) as HTMLButtonElement;
const press = async (words: string) => { act(() => button(words).click()); await wait(); };
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const records = () => Object.entries(kv).filter(([k]) => k.startsWith("tb:jobs:")).map(([, v]) => v as Record<string, unknown>);

it("adds, changes in place, deletes what is ticked, and takes each back", async () => {
  draw();
  expect(root.textContent).toContain("Data from trying it here");
  expect(root.textContent).toContain("No jobs yet");
  await press("Add job");
  // A name is needed: it is said at the field, and nothing is saved.
  await press("Add job");
  expect(records()).toHaveLength(0);
  expect(root.querySelector(".bd-dv-record [role=alert], .bd-dv-record [aria-invalid]")).toBeTruthy();
  type(root.querySelector(".bd-dv-form input") as HTMLInputElement, "Paint");
  await press("Add job");
  expect(records()).toMatchObject([{ name: "Paint", status: "To do" }]);
  expect(root.textContent).toContain("Added Paint.");

  const price = root.querySelectorAll('.bd-dv-rows [role="gridcell"]')[3] as HTMLElement;
  act(() => { price.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  const box = root.querySelector(".bd-dv-box input") as HTMLInputElement;
  type(box, "a lot");
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await wait();
  expect(root.querySelector(".bd-dv-said")?.textContent).toMatch(/number/);
  type(box, "120");
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await wait();
  expect(records()[0]).toMatchObject({ price: 120 });

  act(() => (root.querySelector('[aria-label="Tick Paint"]') as HTMLInputElement).click());
  await wait();
  expect(root.textContent).toContain("1 ticked");
  await press("Delete");
  await press("Delete job");
  expect(records()).toHaveLength(0);
  await press("Undo");
  expect(records()).toMatchObject([{ name: "Paint", price: 120 }]);
  await press("Changes");
  expect(document.body.textContent).toContain("Changed the price of Paint.");
  await press("Undo: Changed the price of Paint.");
  expect(records()[0]?.price).toBeNull();
});
