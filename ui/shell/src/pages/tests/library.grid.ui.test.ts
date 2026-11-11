// @vitest-environment happy-dom
// The Library's catalogue grid with no mouse (NU7): Tab reaches it once, the arrows move through the cards in two
// dimensions as they are laid out, Enter or Space opens a card's details, and a card's own Get or Update button is the next
// Tab stop of that card only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry } from "@mini/types";
import { CatalogGrid } from "../library";
import { entryByline, type RichEntry } from "../library/logic";

const entry = (name: string, o: Partial<CatalogEntry> = {}): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
});
const ENTRIES = [entry("Agent"), entry("Browser", { installed: true }), entry("Calendar"), entry("Docs"), entry("Editor"), entry("Files"), entry("Grid")];

let root: HTMLElement;
const calls: string[] = [];
beforeEach(() => {
  // An installed app's icon is fetched from the host; none runs here.
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root); calls.length = 0;
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Lays the cards out three to a row, as `repeat(auto-fill, minmax(270px, 1fr))` does in a 900 px page. */
function mount(entries = ENTRIES, cols = 3) {
  act(() => render(h(CatalogGrid, {
    entries, tree: undefined,
    onOpen: (e: RichEntry) => calls.push(`open ${e.name}`), onGet: (e: RichEntry) => calls.push(`get ${e.name}`), onUpdate: (e: RichEntry) => calls.push(`update ${e.name}`),
  }), root));
  root.querySelectorAll<HTMLElement>("[data-grid-cell]").forEach((cell, i) => {
    const b = { left: (i % cols) * 282, top: Math.floor(i / cols) * 136, width: 270, height: 124 };
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top, toJSON: () => b } as DOMRect);
  });
}
const key = (k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { document.activeElement!.dispatchEvent(ev); });
  return ev;
};
const focused = () => (document.activeElement as HTMLElement).textContent;
const tabStops = () => [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label") ?? b.textContent);
const open = (name: string) => [...root.querySelectorAll<HTMLElement>(".lib-open")].find((b) => b.textContent === name)!;

describe("the Library's catalogue grid", () => {
  it("is a list of cards, each opened by a button that names the app and says it opens its details", () => {
    mount();
    const list = root.querySelector('[role="list"]')!;
    expect(list.getAttribute("aria-label")).toBe("Apps");
    expect(list.querySelectorAll('[role="listitem"]').length).toBe(7);
    const button = open("Agent");
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    const described = button.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual([entryByline(ENTRIES[0]!, undefined), "Agent does one thing"]);
  });

  it("takes one Tab stop: the first card and its own Get button", () => {
    mount();
    expect(tabStops()).toEqual(["Agent", "Get Agent"]);
  });

  it("moves in two dimensions with the arrows, Home and End, and the Tab stop follows", () => {
    mount();
    act(() => open("Agent").focus());
    key("ArrowRight");
    expect(focused()).toBe("Browser");
    key("ArrowDown");
    expect(focused()).toBe("Editor");
    key("ArrowDown");
    expect(focused()).toBe("Grid");
    key("ArrowUp");
    expect(focused()).toBe("Docs");
    key("End");
    expect(focused()).toBe("Files");
    key("Home", { ctrlKey: true });
    expect(focused()).toBe("Agent");
    key("End", { metaKey: true });
    expect(focused()).toBe("Grid");
    expect(tabStops()).toEqual(["Grid", "Get Grid"]);
  });

  it("opens the focused card with its own button, which Enter and Space press", () => {
    mount();
    act(() => open("Calendar").focus());
    expect(document.activeElement).toBeInstanceOf(HTMLButtonElement);
    act(() => (document.activeElement as HTMLButtonElement).click());
    expect(calls).toEqual(["open Calendar"]);
  });

  it("gets an app without opening its card, and arrows on from the Get button", () => {
    mount();
    const get = root.querySelector<HTMLButtonElement>('[aria-label="Get Docs"]')!;
    act(() => get.click());
    expect(calls).toEqual(["get Docs"]);
    act(() => get.focus());
    expect(tabStops()).toEqual(["Docs", "Get Docs"]);
    key("ArrowRight");
    expect(focused()).toBe("Editor");
  });

  it("reflows: with two columns, ArrowDown goes two cards on", () => {
    mount(ENTRIES, 2);
    act(() => open("Browser").focus());
    key("ArrowDown");
    expect(focused()).toBe("Docs");
  });

  it("keeps its Tab stop on a card that is still shown when a search narrows the list", () => {
    mount();
    act(() => open("Files").focus());
    mount(ENTRIES.slice(0, 2));
    expect(tabStops()).toEqual(["Browser"]); // Browser is installed: it shows its status, not a Get button
  });
});
