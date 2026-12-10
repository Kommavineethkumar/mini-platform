// @vitest-environment happy-dom
// Settings › Appearance › Sidebar › Row details: one box per row property (state/rowFacts.ts), ticked as the person's choice
// stands, and a Reset that is there only while a choice differs from the defaults.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { Appearance } from "./Appearance";
import { DEFAULT_ROW_SHOW, ROW_PROPS } from "../../state/rowFacts";
import { rowShow } from "../../state/sidebar";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const row = () => must(root.querySelector<HTMLElement>('[data-setting="sidebar-rows"]'));
const boxes = () => [...row().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const box = (label: string) => must(must([...row().querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).querySelector("input"));
const reset = () => [...row().querySelectorAll("button")].find((b) => b.textContent === "Reset");
const tick = (el: HTMLInputElement, on: boolean) => act(() => { el.checked = on; el.dispatchEvent(new Event("change", { bubbles: true })); });

beforeEach(async () => {
  localStorage.clear();
  rowShow.value = DEFAULT_ROW_SHOW;
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({});
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(() => { render(h(Appearance as never, props as never), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  rowShow.value = DEFAULT_ROW_SHOW;
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("lists every row property, ticked as the defaults stand, with no Reset", () => {
  expect(boxes().map((b) => b.checked)).toEqual(ROW_PROPS.map((p) => p.default));
  for (const p of ROW_PROPS) expect(box(p.label).checked).toBe(DEFAULT_ROW_SHOW[p.id]);
  expect(row().textContent).toContain("A dot on rows with something new");
  expect(reset()).toBeUndefined();
});

it("a box changes the choice and saves it; Reset appears and puts the defaults back", () => {
  tick(box("Unread dot"), false);
  expect(rowShow.value.unread).toBe(false);
  expect(api.saveCoreSettings).toHaveBeenLastCalledWith({ "sidebar.rowShow": { ...DEFAULT_ROW_SHOW, unread: false } });
  tick(box("Detail"), true);
  expect(rowShow.value).toEqual({ ...DEFAULT_ROW_SHOW, unread: false, detail: true });
  act(() => must(reset()).click());
  expect(rowShow.value).toEqual(DEFAULT_ROW_SHOW);
  expect(box("Unread dot").checked).toBe(true);
  expect(box("Detail").checked).toBe(false);
  expect(reset()).toBeUndefined();
});

it("follows a choice made elsewhere", () => {
  act(() => { rowShow.value = { ...DEFAULT_ROW_SHOW, spark: false }; });
  expect(box("Live chart").checked).toBe(false);
  expect(reset()).toBeDefined();
});
