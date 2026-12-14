// @vitest-environment happy-dom
// The page loading line in a hosted frame: it is a child of the frame's field and the field is its positioned box, so the line pins to
// the field's own bottom edge and not to some farther ancestor (the pane, which would draw it at the foot of the page).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseToolbarState } from "@mini/types/toolbar";
import type { ViewItem } from "../state/layout";
import type { BandView } from "../state/toolbar";

const bands = signal<ReadonlyMap<string, BandView>>(new Map());
vi.mock("../state/toolbar", async (orig) => {
  const m = await orig<typeof import("../state/toolbar")>();
  return { ...m, hostedBands: bands, wireToolbar: vi.fn() };
});
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return { ...m, frameById: () => null, callFrame: vi.fn(async () => ({ output: { ok: true } })) };
});

const { FrameField } = await import("./frames/FrameField");

const item: ViewItem = { id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" };
const view = (loading: boolean): BandView => {
  const state = parseToolbarState({
    v: 1, url: "https://github.com/mini", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading, tabs: 1,
    items: [], menu: [],
  });
  if (!state) throw new Error("state did not parse");
  return { itemId: "b1", appId: "dev.mini.browser", state, tier: "tight", solo: true, tabChip: true };
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); bands.value = new Map(); });

const css = readFileSync(join(process.cwd(), "src/frame/browserBand.css"), "utf8");

it("draws the loading line inside the hosted field, and only in the box that holds the address", () => {
  bands.value = new Map([["b1", view(true)]]);
  act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav" }), root));
  const field = root.querySelector("[data-testid=frame-field]");
  const nav = root.querySelector("[data-testid=frame-nav]");
  const line = root.querySelector("[data-testid=band-loadline]");
  expect(line?.parentElement).toBe(field);
  expect(nav?.querySelector(".bb-load")).toBeNull();
  expect(root.querySelectorAll(".bb-load")).toHaveLength(1);
});

it("without a nav box the line is still a direct child of the one field", () => {
  bands.value = new Map([["b1", view(false)]]);
  act(() => render(h(FrameField, { item, class: "x-field" }), root));
  expect(root.querySelector(".bb-load")?.parentElement).toBe(root.querySelector(".frame-field"));
});

it("the field is a positioned box, declared before the line's own rule, so the absolute line pins to the field's bottom edge", () => {
  // happy-dom lays nothing out (no offsetParent), so the stylesheet is what says which box the line pins to.
  const field = css.search(/(^|\n)\.frame-field \{[^}]*position: relative;/);
  const line = css.search(/(^|\n)\.bb-load \{[^}]*position: absolute;/);
  expect(field).toBeGreaterThanOrEqual(0);
  expect(line).toBeGreaterThan(field);
  expect(css).toMatch(/\.bb-load \{[^}]*bottom: 0;/);
  // Classic hosts the band in .topband (absolute) and never renders .frame-field, so every hosting box is positioned.
  expect(css).not.toMatch(/\.frame-field \{[^}]*position: (static|absolute|fixed)/);
});

// A frame's field is not the top band: its address keeps a fixed inline width and its frame's own CSS (wall.css and frames.css grow or
// uncap it), so the band's content-wide ("snug") address must not leak into it. Only TopBand asks for it.
it("a frame's field keeps a fixed width on its address and never gets the band's snug sizing", () => {
  bands.value = new Map([["b1", view(false)]]);
  // happy-dom has no layout: give the field's box room, or the fit folds the address to an icon (which draws no width at all).
  const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 36, width: 900, height: 36, toJSON: () => ({}) });
  try {
    for (const props of [{ item, class: "x-field" }, { item, class: "x-field", nav: "x-nav" }]) {
      act(() => render(h(FrameField, props), root));
      const pill = root.querySelector<HTMLElement>("[data-testid=band-pill]");
      expect(pill).not.toBeNull();
      expect(pill?.classList.contains("snug")).toBe(false);
      expect(pill?.style.width).toMatch(/^\d+px$/);
      expect(pill?.style.maxWidth).toBe("");
      act(() => render(null, root));
    }
  } finally { rect.mockRestore(); }
});
