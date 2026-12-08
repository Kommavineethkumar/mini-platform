// @vitest-environment happy-dom
// The Library's catalogue grid with no mouse (NU7): Tab reaches it once, the arrows move through the cards in two
// dimensions as they are laid out, Enter or Space opens a card's details, and a card's own Get or Update button is the next
// Tab stop of that card only.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry, InstalledApp } from "@mini/types";
import { CatalogGrid, LibraryPage } from "../library";
import { api, HostError } from "../../api/client";
import { apps, catalogVersion } from "../../state";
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

  it("marks an installed copy of a blocked version Blocked, with Update still offered when a newer allowed version exists", () => {
    const blocked = { version: "1.0.0", blockedAt: 1_700_000_000_000 };
    mount([
      entry("Term", { installed: true, blocked } as Partial<RichEntry>),
      entry("Notes", { installed: true, updateAvailable: true, blocked } as Partial<RichEntry>),
      entry("Reader", { blocked } as Partial<RichEntry>),
    ]);
    const card = (name: string) => open(name).closest<HTMLElement>(".lib-card")!;
    const pills = (name: string) => [...card(name).querySelectorAll(".lib-top > span")].map((p) => p.textContent).filter(Boolean);
    expect(pills("Term")).toEqual(["Blocked"]);
    expect(card("Term").querySelector(".lib-top .btn")).toBeNull();
    expect(pills("Notes")).toEqual(["Blocked"]);
    expect(card("Notes").querySelector('[aria-label="Update Notes"]')).not.toBeNull();
    // not installed here: nothing of yours is blocked, so the card offers Get as usual
    expect(pills("Reader")).toEqual([]);
    expect(card("Reader").querySelector('[aria-label="Get Reader"]')).not.toBeNull();
    expect(root.textContent).not.toMatch(/blocked by/i);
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

describe("Library update accuracy", () => {
  const pending = { entries: [], uncheckedUpdates: [{ id: "com.acme.notes", name: "Private notes" }] };
  const verified = { entries: [], uncheckedUpdates: [] };
  const show = async () => { await act(async () => render(h(LibraryPage, { params: { tab: "updates" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root)); };
  const click = async (name: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };

  it("does not tell a person they are up to date when their installed app's Portal could not be checked", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce(pending).mockResolvedValue(verified);
    await show();
    expect(root.textContent).toContain("Couldn’t check updates for Private notes");
    expect(root.textContent).not.toContain("Everything is up to date");
    await click("Check again");
    expect(root.textContent).not.toContain("Couldn’t check updates");
    expect(root.textContent).toContain("Everything is up to date");
  });

  it("hides a cached update after a failed refresh and does not bring it back once withdrawn", async () => {
    const offer = entry("Calendar", { version:"1.1.0", installed:true, updateAvailable:true });
    const read = vi.spyOn(api, "catalogWithStatus")
      .mockResolvedValueOnce({ ...verified, entries:[offer] })
      .mockRejectedValueOnce(new HostError(503, { code:"internal", message:"The disposable catalogue is offline." }))
      .mockResolvedValueOnce(verified);
    const install = vi.spyOn(api, "updateApp");
    await show();
    expect(root.querySelector('[aria-label="Update Calendar"]')).not.toBeNull();
    await act(async () => { catalogVersion.value += 1; });
    expect(read).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t check for updates"));
    expect(root.querySelector('[aria-label="Update Calendar"]')).toBeNull();
    expect(root.textContent).not.toContain("Everything is up to date");
    await click("Try again");
    expect(read).toHaveBeenCalledTimes(3);
    expect(root.querySelector('[aria-label="Update Calendar"]')).toBeNull();
    expect(root.textContent).toContain("Everything is up to date");
    expect(install).not.toHaveBeenCalled();
  });

  it("keeps a confirmed update usable when another installed app cannot be checked", async () => {
    const checked = entry("Calendar", { installed: true, updateAvailable: true });
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...pending, entries: [checked] });
    await show();
    expect(root.textContent).toContain("Couldn’t check updates for Private notes");
    expect(root.querySelector('[aria-label="Update Calendar"]')).not.toBeNull();
    const search = root.querySelector<HTMLInputElement>('input[placeholder="Search library"]')!;
    await act(async () => { search.value = "Missing"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No updates match");
    expect(root.textContent).not.toContain("Everything is up to date");
  });

  it("sends only the version, origin and checksum of the update the card showed", async () => {
    const offer = entry("Calendar", { version: "1.1.0", source: "portal:exact", sha256: "a".repeat(64), installed: true, updateAvailable: true });
    const newer = { ...offer, version: "1.2.0", sha256: "b".repeat(64) };
    const update = vi.spyOn(api, "updateApp").mockRejectedValue(new HostError(409, { code: "conflict", message: "This update changed.",
      detail: { reason: "update_offer_changed" } } as never));
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ ...verified, entries: [offer] }).mockResolvedValue({ ...verified, entries: [newer] });
    await show();
    const button = root.querySelector<HTMLButtonElement>('button[data-app="dev.test.calendar"]')!;
    await act(async () => button.click());
    expect(update.mock.calls).toEqual([[offer.packageId, { version: "1.1.0", expectedSource: "portal:exact", expectedSha256: "a".repeat(64) }]]);
  });

  it("keeps the selected scoped update pinned when the Library action needs a retry", async () => {
    const offer = entry("Calendar", { version: "1.1.0", source: "portal:exact", sha256: "a".repeat(64), installed: true, updateAvailable: true });
    const scope = { kind: "workspace", id: "fixture-workspace" } as const;
    const oldApps = apps.peek();
    apps.value = [{ id: offer.packageId, source: offer.source, enabled: true, scope, version: "1.0.0",
      sha256: "c".repeat(64), installedAt: 1, dir: "/fixture", required: false, manifest: {
      id: offer.packageId, version: "1.0.0", entry: { ui: "index.html" },
      name: "Calendar", publisher: { id: "fixture", name: "Test" }, description: "Calendar does one thing", views: [], actions: [], capabilities: [], category: "productivity",
    } }];
    const update = vi.spyOn(api, "updateApp").mockRejectedValue(new HostError(409, { code: "conflict", message: "This update changed.",
      detail: { reason: "update_offer_changed" } } as never));
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [offer] });
    try {
      await show();
      await click("Update");
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      await click("Try again");
      const expected = { scope, version: offer.version, expectedSource: offer.source, expectedSha256: offer.sha256 };
      expect(update.mock.calls).toEqual([[offer.packageId, expected], [offer.packageId, expected]]);
    } finally {
      await act(async () => { render(null, root); apps.value = oldApps; });
    }
  });

  it("returns a withdrawn permission review to the Library without choosing its replacement", async () => {
    const offer = entry("Calendar", { version: "1.1.0", source: "portal:exact", installed: true, updateAvailable: true });
    const newer = { ...offer, version: "1.2.0" };
    const scope = { kind: "user" } as const;
    const oldApps = apps.peek();
    const calendar: InstalledApp = { id: offer.packageId, source: offer.source, enabled: true, scope, version: "1.0.0",
      sha256: "c".repeat(64), installedAt: 1, dir: "/fixture", required: false, manifest: {
      schema: "mini.app/v1", id: offer.packageId, version: "1.0.0", entry: { ui: "index.html" },
      name: "Calendar", publisher: { id: "fixture", name: "Test" }, description: "Calendar does one thing", views: [], actions: [], capabilities: [], category: "productivity",
    } };
    apps.value = [calendar];
    const capability = { id: "host.process" as const, autoGranted: false };
    const review = { reviewId: "r1", app: { id: offer.packageId, name: "Calendar", version: offer.version, publisher: "Test" }, capabilities: [capability], scope, update: { from: "1.0.0", added: [{ ...capability, change: "new" as const }] } };
    const update = vi.spyOn(api, "updateApp").mockResolvedValueOnce({ status: "review", review })
      .mockResolvedValueOnce({ status: "review", review: { ...review, reviewId: "r2", app: { ...review.app, version: newer.version } } });
    const confirm = vi.spyOn(api, "confirmInstall").mockRejectedValue(new HostError(409, { code: "conflict", message: "Offer changed.", detail: { reason: "update_review_offer_changed" } }));
    const catalog = vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ ...verified, entries: [offer] }).mockResolvedValue({ ...verified, entries: [newer] });
    vi.spyOn(api, "apps").mockResolvedValue([calendar]);
    try {
      await show();
      await click("Update");
      const permissions = () => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      expect(permissions().checked).toBe(true);
      await act(async () => permissions().click());
      expect(permissions().checked).toBe(false);
      await click("Update without new permission");
      expect(confirm).toHaveBeenCalledWith("r1", []);
      expect(root.textContent).toContain("This update offer changed");
      expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Update and allow")?.disabled).toBe(true);
      expect(catalog).toHaveBeenCalledTimes(1);
      await click("Check for updates");
      expect(root.textContent).not.toContain("Review update");
      expect(catalog).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledTimes(1);
      await click("Update");
      expect(update).toHaveBeenLastCalledWith(offer.packageId, { scope, version: newer.version, expectedSource: newer.source });
      expect(root.textContent).toContain(newer.version);
      expect(permissions().checked).toBe(true);
      expect(confirm).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { render(null, root); apps.value = oldApps; });
    }
  });

  it("uses a neutral empty state when an older host reports offers without check coverage", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [] });
    await show();
    expect(root.textContent).toContain("No confirmed updates to show");
    expect(root.textContent).not.toContain("Everything is up to date");
  });

  it.skipIf(!process.env.MINI_P48_LIBRARY_FIXTURE)("shows the real stopped-Portal response and recovers the offer after Portal restarts", async () => {
    const { offline, online } = JSON.parse(readFileSync(process.env.MINI_P48_LIBRARY_FIXTURE!, "utf8"));
    vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce(offline).mockResolvedValue(online);
    await show();
    expect(root.textContent).toContain("Couldn’t check updates for Private notes");
    await click("Check again");
    expect(root.textContent).not.toContain("Couldn’t check updates");
    expect(root.querySelector('[aria-label="Update Private notes"]')).not.toBeNull();
  });
});


it("keeps installed inventory visible independently of a failed catalogue read", async () => {
  const app: InstalledApp = { id:"dev.test.calendar", source:"local", enabled:true, scope:{kind:"user"},
    version:"1.0.0", sha256:"a".repeat(64), installedAt:1, dir:"/fixture", required:false,
    manifest:{ schema:"mini.app/v1", id:"dev.test.calendar", version:"1.0.0", entry:{ui:"index.html"},
      name:"Fixture Calendar", publisher:{id:"fixture",name:"Fixture"}, views:[], actions:[], capabilities:[] } };
  const root = document.createElement("div");
  document.body.append(root);
  const previous = apps.peek();
  vi.stubGlobal("fetch", async () => new Response("", { status:404 }));
  let failCatalogue!: (reason: Error) => void;
  const pendingCatalogue = new Promise<never>((_, reject) => { failCatalogue = reject; });
  const read = vi.spyOn(api, "catalogWithStatus").mockReturnValueOnce(pendingCatalogue)
    .mockResolvedValueOnce({ entries:[], uncheckedUpdates:[] });
  const navigate = vi.fn();
  apps.value = [app];
  try {
    await act(async () => render(h(LibraryPage, { params:{tab:"installed"}, navigate, openApp:vi.fn(), toast:vi.fn() }), root));
    expect(read).toHaveBeenCalled();
    expect(apps.peek()[0]?.manifest.name).toBe("Fixture Calendar");
    expect(root.textContent).toContain("Fixture Calendar");
    await act(async () => failCatalogue(new HostError(503, { code:"internal", message:"The disposable catalogue is offline." })));
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not check the catalogue"));
    expect(root.textContent).toContain("Fixture Calendar");
    const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check catalogue again")!;
    await act(async () => retry.click());
    expect(read).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("Mini could not check the catalogue");
    const installedApp = [...root.querySelectorAll("tr")].find(row => row.textContent?.includes("Fixture Calendar"))!;
    await act(() => installedApp.click());
    expect(navigate).toHaveBeenCalledWith("library", { appId: app.id });
  } finally {
    await act(async () => render(null, root));
    apps.value = previous;
    root.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
