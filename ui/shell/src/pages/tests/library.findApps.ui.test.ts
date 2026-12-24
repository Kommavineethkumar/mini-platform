// @vitest-environment happy-dom
// Finding an app in Library › Apps: "/" jumps to the pill search from anywhere on the page, the × or Esc clears it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LibraryPage } from "../library";
import type { RichEntry } from "../library/logic";
import { api } from "../../api/client";

const entry = (name: string, o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);
const ENTRIES = [entry("Notes"), entry("Calendar"), entry("Timer"), entry("Weather")];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = async () => {
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ENTRIES, uncheckedUpdates: [] } as never);
  await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const search = () => root.querySelector<HTMLInputElement>(".lib-search input")!;
const type = (v: string) => act(() => { const i = search(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const names = () => [...root.querySelectorAll(".lib-open-t")].map((n) => n.textContent);
const key = (el: EventTarget, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("the pill search", () => {
  it("jumps to the search box on /, but not while typing elsewhere", async () => {
    await show();
    expect(root.querySelector(".lib-search-key")?.textContent).toBe("/");
    key(document.body, "/");
    expect(document.activeElement).toBe(search());
    const other = document.createElement("input"); document.body.append(other); other.focus();
    key(other, "/");
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("clears with the × and with Esc, keeping focus in the box", async () => {
    await show();
    type("tim");
    expect(names()).toEqual(["Timer"]);
    const x = root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!;
    expect(x).not.toBeNull();
    act(() => { x.click(); });
    expect(search().value).toBe("");
    expect(names()).toHaveLength(4);
    expect(document.activeElement).toBe(search());
    type("wea");
    expect(names()).toEqual(["Weather"]);
    key(search(), "Escape");
    expect(search().value).toBe("");
    expect(root.querySelector('button[aria-label="Clear search"]')).toBeNull();
  });
});

describe("how many, and in what order", () => {
  it("says how many apps show, and out of how many while searching", async () => {
    await show();
    const count = () => root.querySelector('[data-testid="lib-count"]')?.textContent;
    expect(count()).toBe("4 apps");
    type("tim");
    expect(count()).toBe("1 of 4 apps");
  });

  it("sorts by name when asked, and remembers it on this device", async () => {
    await show();
    expect(names()).toEqual(["Notes", "Calendar", "Timer", "Weather"]);
    const sel = root.querySelector<HTMLSelectElement>('select[aria-label="Sort apps"]')!;
    act(() => { sel.value = "name"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(names()).toEqual(["Calendar", "Notes", "Timer", "Weather"]);
    expect(localStorage.getItem("mini.library.sort")).toBe("name");
  });

  it("shows one app to a line when asked, keeps the same apps and keys, and goes back to cards", async () => {
    await show();
    const before = names();
    const press = (label: string) => act(() => { root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click(); });
    press("Show as a list");
    expect(root.querySelector('.lib-grid[role="list"]')?.classList.contains("is-list")).toBe(true);
    expect(names()).toEqual(before);
    expect(root.querySelectorAll('.lib-open[tabindex="0"]')).toHaveLength(1);
    expect(localStorage.getItem("mini.library.view")).toBe("list");
    press("Show as cards");
    expect(root.querySelector(".is-list")).toBeNull();
  });
});

describe("nothing found", () => {
  it("names the search and offers one step: clear it", async () => {
    await show();
    type("zzz");
    expect(root.textContent).toContain("No apps match “zzz”");
    const clear = [...root.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!;
    expect(clear).toBeDefined();
    act(() => { clear.click(); });
    expect(names()).toHaveLength(4);
    expect(document.activeElement).toBe(search());
  });
});

describe("recently viewed", () => {
  it("keeps the apps whose details were opened, newest first, until cleared", async () => {
    await show();
    expect(root.querySelector(".lib-recent")).toBeNull();
    const open = (name: string) => act(() => { [...root.querySelectorAll<HTMLButtonElement>(".lib-open")].find((b) => b.textContent === name)!.click(); });
    open("Timer");
    open("Notes");
    const recent = () => [...root.querySelectorAll(".lib-recent-chip")].map((b) => b.textContent);
    expect(recent()).toEqual(["Notes", "Timer"]);
    expect(JSON.parse(localStorage.getItem("mini.library.recentViewed") ?? "[]")).toHaveLength(2);
    // A search hides the row; clearing it brings the row back.
    type("wea");
    expect(root.querySelector(".lib-recent")).toBeNull();
    type("");
    act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Clear recently viewed"]')!.click(); });
    expect(root.querySelector(".lib-recent")).toBeNull();
    expect(localStorage.getItem("mini.library.recentViewed")).toBeNull();
  });
});

describe("the details sheet", () => {
  it("shows the app's ID with a Copy button", async () => {
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    await show();
    act(() => { [...root.querySelectorAll<HTMLButtonElement>(".lib-open")].find((b) => b.textContent === "Timer")!.click(); });
    expect(document.body.querySelector(".lib-id-t")?.textContent).toBe("dev.test.timer");
    const copy = document.body.querySelector<HTMLButtonElement>('button[aria-label="Copy the ID dev.test.timer"]')!;
    await act(async () => { copy.click(); await Promise.resolve(); });
    expect(write).toHaveBeenCalledWith("dev.test.timer");
    expect(copy.textContent).toBe("Copied");
  });
});

describe("search hits", () => {
  it("marks the part of each name the search matched", async () => {
    await show();
    type("TIM");
    const marks = [...root.querySelectorAll(".lib-open-t mark.lib-hit")].map((m) => m.textContent);
    expect(marks).toEqual(["Tim"]);
    expect(names()).toEqual(["Timer"]);
    type("");
    expect(root.querySelector("mark.lib-hit")).toBeNull();
  });
});

describe("kind chips", () => {
  it("move with the arrow keys, Home and End", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [...ENTRIES, entry("Dusk", { kind: "plugin" } as never), entry("Clock", { kind: "service" } as never)], uncheckedUpdates: [] } as never);
    await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".kind-chip")];
    expect(chips.length).toBeGreaterThanOrEqual(3);
    chips[0].focus();
    key(chips[0], "ArrowRight");
    expect(document.activeElement).toBe(chips[1]);
    key(chips[1], "End");
    expect(document.activeElement).toBe(chips[chips.length - 1]);
    key(chips[chips.length - 1], "Home");
    expect(document.activeElement).toBe(chips[0]);
    key(chips[0], "ArrowLeft");
    expect(document.activeElement).toBe(chips[0]);
  });
});
