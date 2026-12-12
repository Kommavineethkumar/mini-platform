// @vitest-environment happy-dom
// FrameField (frames/FrameField.tsx): by default one box with the band's navigation, address and page items, as before; with `nav`,
// back, forward and reload draw in a box of their own before the field's box, both from the one hosted view, forward always shown;
// `items` draws the page items in a sibling box right after the field's box; `tabChip: false` drops the band's tab chip.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { parseToolbarState } from "@mini/types/toolbar";
import type { ViewItem } from "../../state/layout";
import type { BandView } from "../../state/toolbar";

const bands = signal<ReadonlyMap<string, BandView>>(new Map());
const wire = vi.fn();
vi.mock("../../state/toolbar", async (orig) => {
  const m = await orig<typeof import("../../state/toolbar")>();
  return { ...m, hostedBands: bands, wireToolbar: wire };
});
vi.mock("../bridge", async (orig) => {
  const m = await orig<typeof import("../bridge")>();
  return { ...m, frameById: () => null, callFrame: vi.fn(async () => ({ output: { ok: true } })) };
});

const { FrameField } = await import("./FrameField");

const item: ViewItem = { id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" };
const state = parseToolbarState({
  v: 1, url: "https://github.com/mini", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 3,
  items: [{ id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }], menu: [],
});
const view = (over: Partial<BandView> = {}): BandView => {
  if (!state) throw new Error("state did not parse");
  return { itemId: "b1", appId: "dev.mini.browser", state, tier: "tight", solo: true, tabChip: true, ...over };
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); bands.value = new Map(); });

const labels = (el: Element | null) => [...(el?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"));

it("draws one box with the navigation, the address and the page items by default", () => {
  bands.value = new Map([["b1", view()]]);
  act(() => render(h(FrameField, { item, class: "x-field" }), root));
  expect([...root.children].map((b) => b.getAttribute("data-testid"))).toEqual(["frame-field"]);
  const field = root.querySelector(".frame-field.x-field");
  expect(labels(field)).toContain("Back");
  expect(field?.querySelector(".bb-left")?.className).toBe("bb-left nodrag");
  expect(root.querySelector("[data-testid=frame-nav]")).toBeNull();
});

it("with `nav`, draws back, forward and reload in their own box before the field, which keeps the address and the page items", () => {
  bands.value = new Map([["b1", view()]]);
  act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav" }), root));
  const nav = root.querySelector("[data-testid=frame-nav]");
  const field = root.querySelector("[data-testid=frame-field]");
  expect(nav?.className).toBe("x-nav");
  expect(nav?.nextElementSibling).toBe(field);
  // The tight tier drops forward from the band; the frame's own box always has it.
  expect(labels(nav)).toEqual(["Back", "Forward", "Reload"]);
  expect(nav?.querySelector("[data-testid=band-pill]")).toBeNull();
  expect(field?.querySelector("[data-testid=band-pill]")).not.toBeNull();
  expect(labels(field)).not.toContain("Back");
  expect(root.querySelectorAll("[data-testid=band-pill]")).toHaveLength(1);
});

it("keeps the band's tab chip by default and drops it with `tabChip: false`", () => {
  bands.value = new Map([["b1", view({ tier: "full" })]]);
  act(() => render(h(FrameField, { item }), root));
  expect(root.querySelector(".bb-chip, [data-testid=band-tabs]")).not.toBeNull();
  act(() => render(h(FrameField, { item, tabChip: false }), root));
  expect(root.querySelector(".bb-chip, [data-testid=band-tabs]")).toBeNull();
});

it("renders the fallback when the pane has no hosted band", () => {
  act(() => render(h(FrameField, { item, fallback: h("span", { class: "fb" }, "Notes") }), root));
  expect(root.querySelector(".fb")?.textContent).toBe("Notes");
  expect(root.querySelector("[data-testid=frame-field]")).toBeNull();
});

it("with `items`, draws the page items (and `itemsEnd`) in a box of their own right after the field's box, and leaves the default output alone", () => {
  bands.value = new Map([["b1", view()]]);
  act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav" }), root));
  const before = root.innerHTML;
  expect([...root.children].map((b) => b.getAttribute("data-testid"))).toEqual(["frame-nav", "frame-field"]);
  expect(root.querySelector("[data-testid=frame-field] [data-testid=band-items]")).not.toBeNull();
  act(() => render(null, root));
  act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav", items: "x-items", itemsEnd: h("button", { type: "button", "aria-label": "Mine" }) }), root));
  expect([...root.children].map((b) => b.getAttribute("data-testid"))).toEqual(["frame-nav", "frame-field", "frame-items"]);
  const field = root.querySelector("[data-testid=frame-field]");
  const box = root.querySelector("[data-testid=frame-items]");
  expect(box?.className).toBe("frame-items x-items");
  expect(field?.nextElementSibling).toBe(box);
  expect(field?.querySelector("[data-testid=band-items]")).toBeNull();
  expect(field?.querySelector("[data-testid=band-pill]")).not.toBeNull();
  expect(box?.firstElementChild?.getAttribute("data-testid")).toBe("band-items");
  expect(labels(box)).toEqual(["3 tabs. Show tabs", "More", "Mine"]);
  expect(box?.lastElementChild?.getAttribute("aria-label")).toBe("Mine");
  // Without `items` the output is what it was.
  act(() => render(null, root));
  act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav" }), root));
  expect(root.innerHTML).toBe(before);
  expect(root.querySelector("[data-testid=frame-items]")).toBeNull();
});

it("with `keepItems`, shows the page items the field's box has room for at a narrow window, where the band folds them into More (BRW-04)", () => {
  // happy-dom lays nothing out: give the field's box a width so there is room to fit against.
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600, height: 44, left: 0, top: 0, right: 600, bottom: 44, x: 0, y: 0, toJSON: () => ({}) });
  try {
    for (const tier of ["tight", "compact"] as const) {
      bands.value = new Map([["b1", view({ tier })]]);
      act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav", tabChip: false }), root));
      expect(labels(root.querySelector("[data-testid=band-items]")), `${tier}: the band's own fit`).toEqual(["More"]);
      act(() => render(null, root));
      act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav", tabChip: false, keepItems: true }), root));
      expect(labels(root.querySelector("[data-testid=band-items]")), `${tier}: keepItems`).toEqual(["Bookmark this page", "More"]);
      act(() => render(null, root));
    }
  } finally { rect.mockRestore(); }
});

it("wires the toolbar's messages itself: a window that starts in a theme frame never mounts Classic's TopBand", () => {
  wire.mockClear();
  act(() => render(h(FrameField, { item, fallback: h("span", { class: "fb" }) }), root));
  expect(wire).toHaveBeenCalled();
});
