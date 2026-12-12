// @vitest-environment happy-dom
// FrameField inside a `.pane`: with `collapseBelow: NAV_COLLAPSE_BELOW` a pane under it drops Forward and Reload from the navigation box and the More menu lists each once;
// at that width and wider the box keeps them and More does not repeat them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { parseToolbarState } from "@mini/types/toolbar";
import type { ViewItem } from "../../state/layout";
import type { BandView } from "../../state/toolbar";
import { must } from "../../testSupport";

const bands = signal<ReadonlyMap<string, BandView>>(new Map());
vi.mock("../../state/toolbar", async (orig) => {
  const m = await orig<typeof import("../../state/toolbar")>();
  return { ...m, hostedBands: bands, wireToolbar: vi.fn() };
});
vi.mock("../bridge", async (orig) => {
  const m = await orig<typeof import("../bridge")>();
  return { ...m, frameById: () => null, callFrame: vi.fn(async () => ({ output: { ok: true } })) };
});

const { FrameField, NAV_COLLAPSE_BELOW } = await import("./FrameField");

const item: ViewItem = { id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" };
const state = must(parseToolbarState({
  v: 1, url: "https://github.com/mini", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 1,
  items: [], menu: [],
}));

let root: HTMLElement;
let paneWidth = 0;
const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const w = this.classList.contains("pane") ? paneWidth : Math.max(120, paneWidth - 120);
    return { x: 0, y: 0, top: 0, left: 0, right: w, bottom: 36, width: w, height: 36, toJSON: () => ({}) } as DOMRect;
  };
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  act(() => render(null, root)); root.remove(); bands.value = new Map();
  document.querySelectorAll("#mini-overlay-root").forEach((n) => { n.remove(); });
});

async function mount(width: number, collapseBelow: number | null = NAV_COLLAPSE_BELOW) {
  paneWidth = width;
  bands.value = new Map([["b1", { itemId: "b1", appId: "dev.mini.browser", state, tier: "compact", solo: false, tabChip: false } as BandView]]);
  const pane = document.createElement("div");
  pane.className = "pane";
  root.appendChild(pane);
  await act(() => render(h(FrameField, { item, class: "x-field", nav: "x-nav", tabChip: false, collapseBelow: collapseBelow ?? undefined }), pane));
  const nav = [...pane.querySelectorAll('[data-testid="frame-nav"] button')].map((b) => b.getAttribute("aria-label"));
  await act(() => { must(pane.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });
  const more = [...document.querySelectorAll('[role="menu"][aria-label="More"] [role="menuitem"]')].map((e) => must(e.textContent).trim().replace(/\s.*/, ""));
  return { nav, more };
}

it("a pane under the collapse width keeps Forward and Reload in More only", async () => {
  const { nav, more } = await mount(NAV_COLLAPSE_BELOW - 30);
  expect(nav).not.toContain("Forward");
  expect(nav).not.toContain("Reload");
  expect(more.filter((l) => l === "Forward")).toHaveLength(1);
  expect(more.filter((l) => l === "Reload")).toHaveLength(1);
});

it("a pane at the collapse width and wider keeps them in the strip and does not list them twice", async () => {
  for (const w of [NAV_COLLAPSE_BELOW, 700]) {
    const { nav, more } = await mount(w);
    expect(nav).toContain("Forward");
    expect(nav).toContain("Reload");
    expect(more).not.toContain("Forward");
    expect(more).not.toContain("Reload");
    act(() => render(null, must(root.querySelector(".pane"))));
    root.innerHTML = "";
    document.querySelectorAll("#mini-overlay-root").forEach((n) => { n.remove(); });
  }
});

it("a frame that does not opt in keeps both in the strip at any width", async () => {
  const { nav, more } = await mount(300, null);
  expect(nav).toContain("Forward");
  expect(nav).toContain("Reload");
  expect(more).not.toContain("Forward");
});
