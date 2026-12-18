// @vitest-environment happy-dom
// A street, not a store (labs.street) in Library › Apps. With the lab off the catalogue is the usual grid. With it on, the apps are a
// street: the organisation's approved apps on the high street with plaques, makers' lanes, a boarded-up shop that says why and has
// no Add. Arrow keys walk the shops in order, Enter walks up to a door, Esc steps back. Add opens the Library's usual install review
// (who is it for, then what it may reach), so nothing is approved, requested or installed from the street. Plain list is one press
// away and remembered on this device.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { LibraryPage } from "../library";
import { StreetView } from "../library/Street";
import { STREET_VIEW_KEY } from "../library/streetModel";
import type { RichEntry } from "../library/logic";
import { api } from "../../api/client";
import { labStreet } from "../../state/labs";

const TREE: ContextsTree = {
  local: [], active: { kind: "workspace", id: "local" } as never,
  accounts: [{ id: "prt_1", portalUrl: "https://portal.test", user: { id: "u1", email: "me@test", name: "Me" }, orgs: [
    { id: "org_h", name: "Halcyon Works", role: "member", workspaces: [] },
  ] }],
};
const entry = (o: Partial<RichEntry> & { name: string }): RichEntry => ({
  packageId: `dev.test.${o.name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", publisher: "Halcyon Works", description: `${o.name} does one thing`,
  category: "productivity", scopeKind: "org", scopeId: "org_h", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as RichEntry);
const ENTRIES = [
  entry({ name: "Team board", capabilities: [{ id: "storage.kv", reason: "Keep the board" }] as never }),
  entry({ name: "Focus", installed: true }),
  entry({ name: "Terminal Buddy", publisher: "Lumen Labs", scopeKind: "public", scopeId: undefined }),
  entry({ name: "Pie-O-Matic", publisher: "Gradient Co", scopeKind: "public", scopeId: undefined, installed: true, blocked: { version: "1.0.0", blockedAt: Date.UTC(2026, 10, 3, 12) } }),
];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear();
  labStreet.value = false;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labStreet.value = false;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const button = (label: string, within: ParentNode = document.body) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const shops = () => [...root.querySelectorAll<HTMLButtonElement>(".st-shop")];
const shop = (name: string) => must(shops().find((b) => b.querySelector(".st-name")?.textContent === name), name);
const nth = (i: number) => must(shops()[i], `shop ${i}`);
const door = () => must(root.querySelector<HTMLElement>(".st-door"), "door");
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("the street on its own", () => {
  const mount = (props: Partial<Parameters<typeof StreetView>[0]> = {}) => {
    const calls = { get: vi.fn(), update: vi.fn(), details: vi.fn(), settings: vi.fn() };
    act(() => render(h(StreetView, { entries: ENTRIES, tree: TREE, onGet: calls.get, onUpdate: calls.update, onDetails: calls.details, onSettings: calls.settings, ...props }), root));
    return calls;
  };

  it("puts the approved apps on the high street with plaques, and the rest in their makers' lanes", () => {
    mount();
    expect(root.querySelector(".st-title")?.textContent).toBe("Halcyon Works high street");
    const high = [...root.querySelectorAll(".st-high .st-name")].map((n) => n.textContent);
    expect(high).toEqual(["Focus", "Team board"]);
    expect([...root.querySelectorAll(".st-high .st-plaque")].map((p) => p.textContent)).toEqual(["Approved by Halcyon Works", "Approved by Halcyon Works"]);
    expect([...root.querySelectorAll(".st-lane-name")].map((n) => n.textContent)).toEqual(["Gradient Co", "Lumen Labs"]);
    expect(root.querySelectorAll(".st-lane .st-plaque")).toHaveLength(0);
    // Each lane is named by its maker's sign, for a screen reader too.
    for (const lane of root.querySelectorAll(".st-lane")) expect(document.getElementById(lane.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(lane.querySelector(".st-lane-name")?.textContent);
    expect(shop("Focus").querySelector(".st-lamp")?.textContent).toBe("You have this");
    for (const aw of root.querySelectorAll(".st-aw, .st-road")) expect(aw.getAttribute("aria-hidden")).toBe("true");
  });

  it("boards up a blocked shop, and its door says why and offers no Add", () => {
    const calls = mount();
    const pie = shop("Pie-O-Matic");
    expect(pie.dataset.state).toBe("boarded");
    expect(pie.querySelector(".st-maker")?.textContent).toBe("Boarded up");
    act(() => pie.click());
    const d = door();
    expect(d.querySelector("[role=status]")?.textContent).toContain("Version 1.0.0 was blocked by your portal’s operator");
    expect(d.querySelector("[role=status]")?.textContent).toContain("ask your admin");
    expect(button("Add…", d)).toBeUndefined();
    expect(button("Settings", d)).toBeDefined();
    expect(calls.get).not.toHaveBeenCalled();
  });

  it("walks the shops in order with the arrow keys, one tab stop at a time", () => {
    mount();
    const order = shops().map((b) => b.querySelector(".st-name")?.textContent);
    expect(order).toEqual(["Focus", "Team board", "Pie-O-Matic", "Terminal Buddy"]);
    expect(shops().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    nth(0).focus();
    key(nth(0), "ArrowRight");
    expect(document.activeElement).toBe(shops()[1]);
    key(nth(1), "ArrowDown");
    expect(document.activeElement).toBe(shops()[2]);
    key(nth(2), "End");
    expect(document.activeElement).toBe(shops()[3]);
    key(nth(3), "ArrowRight");
    expect(document.activeElement).toBe(shops()[3]);
    key(nth(3), "Home");
    expect(document.activeElement).toBe(shops()[0]);
    expect(nth(0).tabIndex).toBe(0);
    expect(nth(3).tabIndex).toBe(-1);
  });

  it("walks up to a door on Enter, shows what it can touch, and Esc steps back to the same shop", async () => {
    const calls = mount();
    const board = shop("Team board");
    board.focus();
    key(board, "Enter");
    const d = door();
    expect(board.getAttribute("aria-expanded")).toBe("true");
    expect(d.querySelector(".st-door-name")?.textContent).toContain("Team board");
    expect(document.activeElement).toBe(d.querySelector(".st-door-name"));
    expect(d.querySelector(".st-touch")?.textContent).toContain("Its own storage");
    expect(d.textContent).toContain("On your high street: approved by Halcyon Works.");
    act(() => must(button("More about it", d)).click());
    expect(calls.details).toHaveBeenCalledWith(ENTRIES[0]);
    await act(async () => { must(d.querySelector(".st-door-name")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await Promise.resolve(); });
    expect(root.querySelector(".st-door")).toBeNull();
    expect(shop("Team board").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(shop("Team board"));
  });

  it("returns focus to an already open door when the same shop is activated again", () => {
    const calls = mount({ entries: [entry({ name: "Dune", source: "local", scopeKind: "public", scopeId: undefined })], tree: undefined });
    const dune = shop("Dune");
    dune.focus();
    key(dune, "Enter");
    const heading = must(door().querySelector(".st-door-name"));
    expect(document.activeElement).toBe(heading);
    // Shift+Tab from the door returns to the street's one tab stop.
    for (const k of ["Enter", " "]) {
      dune.focus();
      key(dune, k);
      expect(document.activeElement === heading).toBe(true);
      expect(dune.getAttribute("aria-expanded")).toBe("true");
    }
    for (const callback of Object.values(calls)) expect(callback).not.toHaveBeenCalled();
  });

  it("keeps the walked-to shop as the tab stop across a catalogue refresh", async () => {
    const fakeListing = (name: string) => entry({ name, source: "local", publisher: "Fictional maker", scopeKind: "public", scopeId: undefined });
    const before = [fakeListing("Braid"), fakeListing("Dune"), fakeListing("Forge")];
    const callbacks = { onGet: vi.fn(), onUpdate: vi.fn(), onDetails: vi.fn(), onSettings: vi.fn() };
    const fetchGuard = vi.spyOn(globalThis, "fetch");
    const showStreet = (entries: RichEntry[]) => act(() => render(h(StreetView, { entries, tree: undefined, ...callbacks }), root));
    const stopNames = () => shops().filter((b) => b.tabIndex === 0).map((b) => b.querySelector(".st-name")?.textContent);
    const heading = () => must(door().querySelector<HTMLElement>(".st-door-name"), "shop heading");
    try {
      showStreet(before);
      act(() => shop("Braid").focus());
      key(shop("Braid"), "ArrowRight");
      expect(document.activeElement).toBe(shop("Dune"));
      expect(stopNames()).toEqual(["Dune"]);
      key(shop("Dune"), "Enter");
      expect(document.activeElement).toBe(heading());
      expect(heading().textContent).toContain("Dune");

      showStreet([fakeListing("Acorn"), ...before]);
      expect(shops().map((b) => b.querySelector(".st-name")?.textContent)).toEqual(["Acorn", "Braid", "Dune", "Forge"]);
      expect(heading().textContent).toContain("Dune");
      expect(document.activeElement).toBe(heading());
      expect(shop("Dune").getAttribute("aria-expanded")).toBe("true");
      expect.soft(stopNames()).toEqual(["Dune"]);

      await act(async () => { key(heading(), "Escape"); await Promise.resolve(); });
      expect(root.querySelector(".st-door")).toBeNull();
      expect(document.activeElement).toBe(shop("Dune"));
      expect(stopNames()).toEqual(["Dune"]);
      for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
      expect(fetchGuard).not.toHaveBeenCalled();
    } finally {
      fetchGuard.mockRestore();
    }
  });

  it("adds only through the Library's own Get", () => {
    const calls = mount();
    act(() => shop("Team board").click());
    act(() => must(button("Add…", door())).click());
    expect(calls.get).toHaveBeenCalledWith(ENTRIES[0]);
    expect(calls.get).toHaveBeenCalledTimes(1);
  });

  it("says plainly when a listing doesn't say what it can touch", () => {
    mount();
    act(() => shop("Terminal Buddy").click());
    expect(root.querySelector(".st-door")?.textContent).toContain("The listing doesn’t say. Its permissions are listed in the install review before anything is allowed.");
  });
});

describe("Library › Apps with the street", () => {
  const show = async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ENTRIES, uncheckedUpdates: [] } as never);
    vi.spyOn(api, "contexts").mockResolvedValue(TREE as never);
    const install = vi.spyOn(api, "install");
    await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return install;
  };

  it("does not move focus to a queued shop heading after the keyboard moved to a different pane", async () => {
    labStreet.value = true;
    const install = await show();
    const outside = document.createElement("button");
    outside.textContent = "Other pane";
    document.body.append(outside);
    const before = options.requestAnimationFrame;
    const pending: (() => void)[] = [];
    options.requestAnimationFrame = (task) => { pending.push(task); };
    try {
      const board = shop("Team board");
      board.focus();
      board.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await Promise.resolve();
      const heading = must(door().querySelector(".st-door-name"));
      expect(heading.textContent).toContain("Team board");
      expect(document.activeElement === board).toBe(true);
      expect(pending.length).toBeGreaterThan(0);

      outside.focus();
      for (const task of pending.splice(0)) task();
      expect(document.activeElement?.textContent).toBe("Other pane");
      expect(board.getAttribute("aria-expanded")).toBe("true");
      expect(install).not.toHaveBeenCalled();

      board.focus();
      key(board, "Enter");
      expect(document.activeElement === heading).toBe(true);
    } finally {
      options.requestAnimationFrame = before;
      outside.remove();
    }
  });

  it("does not reopen a queued door after Plain list and a fresh Walk the street", async () => {
    labStreet.value = true;
    const install = await show();
    const before = options.requestAnimationFrame;
    const pending: (() => void)[] = [];
    options.requestAnimationFrame = (task) => { pending.push(task); };
    try {
      const board = shop("Team board");
      board.focus();
      board.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await Promise.resolve();
      const oldHeading = must(door().querySelector(".st-door-name"));
      expect(pending.length).toBeGreaterThan(0);

      const list = must(button("Plain list"));
      list.focus();
      list.click();
      await Promise.resolve();
      expect(oldHeading.isConnected).toBe(false);
      const street = must(button("Walk the street"));
      street.focus();
      street.click();
      await Promise.resolve();
      for (const task of pending.splice(0)) task();
      expect(root.querySelector(".st-door")).toBeNull();
      expect(document.activeElement === street).toBe(true);
      expect(shop("Team board").getAttribute("aria-expanded")).toBe("false");

      const fresh = shop("Terminal Buddy");
      fresh.focus();
      key(fresh, "Enter");
      expect(document.activeElement === door().querySelector(".st-door-name")).toBe(true);
      expect(document.activeElement?.textContent).toContain("Terminal Buddy");
      expect(install).not.toHaveBeenCalled();
    } finally {
      options.requestAnimationFrame = before;
    }
  });

  it("is the usual grid with the lab off", async () => {
    await show();
    expect(root.querySelector(".lib-grid")).not.toBeNull();
    expect(root.querySelector(".street")).toBeNull();
    expect(button("Walk the street")).toBeUndefined();
  });

  it("with the lab on, walks the street first, and Plain list is one press away and remembered", async () => {
    labStreet.value = true;
    await show();
    expect(root.querySelector(".street")).not.toBeNull();
    expect(button("Walk the street")?.getAttribute("aria-pressed")).toBe("true");
    act(() => must(button("Plain list")).click());
    expect(root.querySelector(".street")).toBeNull();
    expect(root.querySelector(".lib-grid")).not.toBeNull();
    expect(localStorage.getItem(STREET_VIEW_KEY)).toBe("list");
    act(() => render(null, root));
    await show();
    expect(root.querySelector(".lib-grid")).not.toBeNull();
    expect(button("Plain list")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("Add opens the usual install review and installs nothing by itself", async () => {
    labStreet.value = true;
    const install = await show();
    act(() => shop("Team board").click());
    act(() => must(button("Add…", door())).click());
    expect(document.body.textContent).toContain("Who is this for?");
    expect(install).not.toHaveBeenCalled();
  });
});

describe("the street's look", () => {
  const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
  it("folds to one column in a half-width pane", () => {
    expect(css).toMatch(/\.street \{[^}]*container-type:\s*inline-size/);
    expect(css).toMatch(/@container \(max-width: 560px\) \{\s*\.st-row, \.st-lanes \{ grid-template-columns: 1fr;/);
  });
  it("does not walk up to a door with reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.st-door \{ animation: none; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.st-door \{ animation: none; \}/);
  });
});
