// @vitest-environment happy-dom
// Flow SHL-22, Restore default layout with a confirm: in the palette the command first asks one line, "Put the panes back
// to the default? Undo stays in the toast.", with Restore and Back. Restore resets the panes and the toast's Undo brings
// them back; Back or Escape puts the line away and changes nothing; Undo layout change keeps running at once; with the
// panes already the default there is nothing to ask. Works with the bar's lab off (the plain palette) and on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, layoutHistory, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyHistory } from "../state/layoutHistory";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { Palette } from "./Palette";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn() } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./focusReturn", async (orig) => ({ ...(await orig<typeof import("./focusReturn")>()), focusFrontView: vi.fn() }));

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), "the palette's field");
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const step = () => root.querySelector<HTMLElement>(".pal-confirm");
const stepButton = (name: string) => must([...(step()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === name), `the step's ${name} button`);
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const keyOn = async (el: Element, key: string) => { act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await flush(); };
async function select(title: string) {
  for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) await keyOn(input(), "ArrowDown");
  expect(selected()?.querySelector(".a")?.textContent).toBe(title);
}
async function open(query: string, title: string) {
  act(() => render(h(Palette, {}), root)); await flush();
  await type(query);
  await select(title);
}

function twoPanes() {
  apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = "n1";
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); focusedId.value = null; layoutHistory.value = emptyHistory; toasts.value = [];
  winW.value = 1400; winH.value = 900;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labBar.value = false; paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

for (const bar of [false, true]) {
  describe(`Restore default layout asks first (SHL-22, bar lab ${bar ? "on" : "off"})`, () => {
    beforeEach(() => { labBar.value = bar; });

    it("Return asks one line with Restore and Back; Restore resets the panes and the toast's Undo brings them back", async () => {
      twoPanes();
      const before = layout.value;
      await open("restore default layout", "Restore default layout");
      await keyOn(input(), "Enter");
      expect(step()?.textContent).toContain("Put the panes back to the default? Undo stays in the toast.");
      expect(step()?.textContent).not.toContain("Run it?");
      expect(step()?.getAttribute("aria-label")).toBe("Confirm Restore default layout");
      expect(stepButton("Restore")).toBeTruthy();
      expect(stepButton("Back")).toBeTruthy();
      expect(document.activeElement).toBe(stepButton("Restore")); // the next Return is the press that runs it
      expect(layout.value).toBe(before); // nothing yet
      expect(paletteOpen.value).toBe(true);
      act(() => { stepButton("Restore").click(); }); await flush();
      expect(layout.value.mode).toBe(1);
      expect(paletteOpen.value).toBe(false);
      const t = must(toasts.value.find((x) => x.action === "Undo"), "the toast with Undo");
      expect(t.text).toMatch(/restored to default/i);
      t.onAction?.();
      expect(layout.value.mode).toBe(2);
    });

    it("Back puts the line away and changes nothing", async () => {
      twoPanes();
      const before = layout.value;
      await open("restore default layout", "Restore default layout");
      await keyOn(input(), "Enter");
      act(() => { stepButton("Back").click(); }); await flush();
      expect(step()).toBeNull();
      expect(layout.value).toBe(before);
      expect(paletteOpen.value).toBe(true);
      expect(toasts.value).toEqual([]);
    });

    it("Escape backs out of the line first, without closing the palette or changing anything", async () => {
      twoPanes();
      const before = layout.value;
      await open("restore default layout", "Restore default layout");
      await keyOn(input(), "Enter");
      await keyOn(stepButton("Restore"), "Escape");
      expect(step()).toBeNull();
      expect(paletteOpen.value).toBe(true);
      expect(layout.value).toBe(before);
    });

    it("Undo layout change still runs at once, with no line", async () => {
      twoPanes();
      const before = layout.value;
      await open("restore default layout", "Restore default layout");
      await keyOn(input(), "Enter");
      act(() => { stepButton("Restore").click(); }); await flush();
      expect(layout.value.mode).toBe(1);
      paletteOpen.value = true;
      act(() => render(null, root));
      await open("undo layout change", "Undo layout change");
      await keyOn(input(), "Enter");
      expect(step()).toBeNull();
      expect(layout.value.mode).toBe(before.mode);
    });

    it("with the panes already the default, there is nothing to ask", async () => {
      twoPanes();
      layout.value = { mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "pane" }] } as never;
      await open("restore default layout", "Restore default layout");
      await keyOn(input(), "Enter");
      expect(step()).toBeNull();
      expect(paletteOpen.value).toBe(false);
    });
  });
}
