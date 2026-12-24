// BRW-19, mini://extensions: the v1 answer as a page. It says in one sentence that Mini runs no extensions, points at the
// extension-shaped hole (a Labs idea it never turns on), and lists what in Mini does the job of the common kinds, refused ones last.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<{ tabs: unknown[] }>({ tabs: [] });
const quietToast = vi.fn();
const openView = vi.fn();
vi.mock("../state", () => ({ settings, tabs }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../mini", () => ({ mini: { ui: { openView } } }));

const { ExtensionsPage } = await import("./ExtensionsPage");
const { insteadRows, KINDS } = await import("../core/extHole");
const { internalPage, pageTitle, parseInput } = await import("../core/url");

let root: HTMLDivElement;
const text = () => root.textContent ?? "";
const show = () => act(() => { render(h(ExtensionsPage, {}), root); });

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  settings.value = { ...DEFAULT_SETTINGS };
  openView.mockClear(); quietToast.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the address", () => {
  it("mini://extensions is one of the Browser's own pages, called Extensions", () => {
    expect(parseInput("mini://extensions")).toEqual({ kind: "internal", url: "mini://extensions", page: "extensions" });
    expect(internalPage("mini://extensions")).toBe("extensions");
    expect(pageTitle({ title: "", url: "mini://extensions" })).toBe("Extensions");
  });
});

describe("insteadRows", () => {
  it("lists every kind once: those Mini helps with first, then nothing yet, then the refused ones", () => {
    const rows = insteadRows();
    expect(rows).toHaveLength(KINDS.length);
    const firstNone = rows.findIndex((r) => r.none);
    expect(firstNone).toBeGreaterThan(0);
    expect(rows.slice(firstNone).every((r) => r.none && !r.offers.length)).toBe(true);
    expect(rows.find((r) => r.label === "Password manager")?.offers).toEqual([{ name: "Vault", via: "builtin" }]);
    expect(rows.slice(-2).map((r) => r.label)).toEqual(["Coupon or cashback finder", "Wallet or payment"]);
    expect(rows.at(-1)?.none).toContain("pays for you");
  });
});

describe("ExtensionsPage", () => {
  it("says Mini runs no extensions, and with the lab off offers Settings › Labs without turning anything on", () => {
    show();
    expect(root.querySelector('[data-testid="extensions-one"]')?.textContent).toBe("Mini doesn't run browser extensions.");
    expect(root.querySelector('[data-testid="extensions-lab"]')?.textContent).toBe("On an extension’s page in the Chrome or Firefox store, Mini can also show what it does instead. Turn this on in Labs.");
    const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open Settings › Labs");
    act(() => open?.click());
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-exthole" } });
    expect(settings.value.labsExtHole).not.toBe(true);
  });
  it("with the lab on says where the piece is, and has no Settings button", () => {
    settings.value = { ...DEFAULT_SETTINGS, labsExtHole: true };
    show();
    expect(root.querySelector('[data-testid="extensions-lab"]')?.textContent).toBe("On an extension’s page in the Chrome or Firefox store, choose Extension in the toolbar to see what Mini does instead.");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Open Settings › Labs")).toBe(false);
  });
  it("lists what Mini does instead, naming built-ins and Labs ideas, and says plainly when nothing does", () => {
    show();
    const rows = [...root.querySelectorAll('[data-testid="extensions-row"]')].map((r) => r.textContent ?? "");
    expect(rows).toHaveLength(KINDS.length);
    expect(rows.find((r) => r.startsWith("Password manager"))).toContain("Vault · Built in");
    expect(rows.find((r) => r.startsWith("Ad and tracker blocker"))).toContain("X-ray · Labs");
    expect(rows.find((r) => r.startsWith("Translator"))).toContain("no translator built in yet");
    expect(text()).toContain("planned but not ready yet");
  });
});

describe("search and filter chips", () => {
  const rowsShown = () => root.querySelectorAll('[data-testid="extensions-row"]').length;
  const chip = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.startsWith(label));
  const type = (value: string) => act(() => {
    const box = root.querySelector('input[aria-label="Search kinds of extension"]') as HTMLInputElement;
    box.value = value;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("offers chips with counts, All pressed first, and narrows the list by what in Mini does the job", () => {
    show();
    const total = insteadRows().length;
    expect(rowsShown()).toBe(total);
    expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("All")?.textContent).toContain(String(total));
    act(() => chip("Not in Mini")?.click());
    expect(chip("Not in Mini")?.getAttribute("aria-pressed")).toBe("true");
    expect(rowsShown()).toBe(insteadRows().filter((r) => !r.offers.length).length);
  });

  it("searches names and answers, says so when nothing matches, and Show all kinds clears it", () => {
    show();
    type("password");
    expect(text()).toContain("Password manager");
    expect(rowsShown()).toBeLessThan(insteadRows().length);
    type("zzz-nothing");
    expect(rowsShown()).toBe(0);
    expect(root.querySelector('[data-testid="extensions-empty"]')?.textContent).toContain("No kinds of extension match your search.");
    act(() => [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all kinds")?.click());
    expect(rowsShown()).toBe(insteadRows().length);
  });

  it.each([
    { label: "query has no match", query: "zzz-nothing", filtered: false },
    { label: "kind matches outside the selected chip", query: "password manager", filtered: true },
  ])("continues in the exact searchbox after keyboard Show all kinds when $label", ({ query, filtered }) => {
    show();
    const box = root.querySelector<HTMLInputElement>('input[role="searchbox"]');
    if (!box) throw new Error("Missing Extensions search");
    if (filtered) act(() => chip("Not in Mini")?.click());
    type(query);
    expect(rowsShown()).toBe(0);
    const reset = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all kinds");
    if (!reset) throw new Error("Missing Extensions reset");
    reset.focus();
    expect(document.activeElement).toBe(reset);
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      act(() => { reset.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
      expect(document.activeElement).toBe(box);
      expect(box.value).toBe("");
      expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
      expect(rowsShown()).toBe(insteadRows().length);
      type("translator");
      expect(rowsShown()).toBe(1);
      expect(root.querySelector('[data-testid="extensions-row"]')?.textContent).toContain("Translator");
      expect(openView).not.toHaveBeenCalled();
    } finally { foreground.mockRestore(); }
  });

  it.each(["pointer", "newer focus", "inactive page"] as const)("resets without taking search focus for %s", (mode) => {
    show();
    type("zzz-nothing");
    const box = root.querySelector<HTMLInputElement>('input[role="searchbox"]');
    const reset = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all kinds");
    if (!box || !reset) throw new Error("Missing Extensions search or reset");
    const other = document.createElement("button");
    root.after(other);
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(mode !== "inactive page");
    try {
      (mode === "newer focus" ? other : reset).focus();
      const focusSearch = vi.spyOn(box, "focus");
      try {
        act(() => { reset.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
        expect(rowsShown()).toBe(insteadRows().length);
        expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
        expect(focusSearch).not.toHaveBeenCalled();
        if (mode === "newer focus") expect(document.activeElement).toBe(other);
      } finally { focusSearch.mockRestore(); }
    } finally { foreground.mockRestore(); other.remove(); }
  });

  it("distinguishes a search with no known kind from one answered by Mini outside the current filter", () => {
    show();
    act(() => chip("Not in Mini")?.click());
    type("password manager");
    const hint = () => root.querySelector('[data-testid="extensions-empty"]')?.textContent;
    expect(hint()).toContain("Every matching kind has an answer in Mini.");
    type("zzz-unknown-kind");
    expect(hint()).toContain("No kinds of extension match your search.");
    expect(hint()).not.toContain("has an answer in Mini");
    type("translator");
    expect(hint()).toBeUndefined();
    expect(rowsShown()).toBe(1);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("leaves a composing Escape with the search input (%o)", (flags) => {
    show();
    const total = rowsShown();
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Search kinds of extension"]');
    if (!box) throw new Error("Missing Extensions search");
    box.focus();
    type("password");
    const filtered = rowsShown();
    expect(filtered).toBeLessThan(total);
    const imeEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...flags });
    act(() => { box.dispatchEvent(imeEscape); });
    expect(imeEscape.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("password");
    expect(rowsShown()).toBe(filtered);

    const normal = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { box.dispatchEvent(normal); });
    expect(normal.defaultPrevented).toBe(true);
    expect(box.value).toBe("");
    expect(rowsShown()).toBe(total);
  });

  it("the / key focuses the search, but not while typing elsewhere", () => {
    show();
    const box = root.querySelector('input[aria-label="Search kinds of extension"]') as HTMLInputElement;
    act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(box);
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    act(() => { other.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
