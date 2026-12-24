// @vitest-environment happy-dom
// Consolidated Library UI suite (calm, grid, polish, shop, street, street hardening) using libraryHarness.
import { HostError, api } from "../../api/client";
import { catalogVersion, refreshApps } from "../../state";
import { labStreet } from "../../state/labs";
import { apps, contexts, loadContext } from "../../state/store";
import { installedPacks, setInstalledPacks, themePackPref } from "../../state/themePack";
import { recentUpdates, updateFailures, updateOffers } from "../../state/updates";
import { usageInfo } from "../../state/usage";
import type { GalleryWidget } from "../../state/widgetsModel";
import { CatalogGrid, LibraryPage } from "../library";
import { AppDetail } from "../library/AppDetail";
import { optionLabel } from "../library/AppSettings";
import { InstalledUseLine } from "../library/InstalledUseLine";
import { StreetView } from "../library/Street";
import { ThemeShelf, entryPack, themeOffer } from "../library/ThemeShelf";
import { countLine } from "../library/catalogSort";
import { forWhom } from "../library/installSteps";
import { KIND_CHIPS, appHue, entryByline, filterCatalog, kindCounts, type RichEntry } from "../library/logic";
import { SAVED_KEY, contextKey, mergeSave, writeSaved } from "../library/savedCatalog";
import { STREET_VIEW_KEY, buildStreet, clip, step } from "../library/streetModel";
import { GalleryGrid } from "../widgets/Gallery";
import { DontSuggest } from "../widgets/Suggested";
import type { CatalogEntry, ContextsTree, InstalledApp } from "@mini/types";
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryEnv, must } from "./library.fixture";

const env = useLibraryEnv({ clearStorage: false });
describe("Library · calm", () => {
  const entry = (name: string, o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  } as RichEntry);
  const installed = (name: string, o: Partial<InstalledApp> = {}): InstalledApp => ({ id: `dev.test.${name.toLowerCase()}`, source: "local", enabled: true, scope: { kind: "user" },
    version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
    manifest: { schema: "mini.app/v1", id: `dev.test.${name.toLowerCase()}`, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Test" },
      views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] }, ...o } as unknown as InstalledApp);

  let previous: typeof apps.value;
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    localStorage.clear(); previous = apps.peek();
  });
  afterEach(() => { apps.value = previous; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  const show = async (tab: string) => {
    await act(async () => render(h(LibraryPage, { params: { tab }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  /** The value, or a failed test naming what was missing. */
  function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const heads = () => [...env.root.querySelectorAll("th")].map((t) => t.textContent);

  describe("Library › Installed", () => {
    it("has no Status column while no app has a status, and says where an app is installed without a pill", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
      apps.value = [installed("Notes"), installed("Timer", { enabled: false })] as never;
      await show("installed");
      expect(heads()).toEqual(["App", "Installed for", "Enabled", "Open or remove"]);
      const notes = must([...env.root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes("Notes")));
      expect(notes.textContent).toContain(" · 1.0.0");
      expect(notes.querySelector(".pill")).toBeNull();
    });

    it("shows the column as soon as one app has a status", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
      apps.value = [installed("Notes"), installed("Timer", { required: true })] as never;
      await show("installed");
      expect(heads()).toEqual(["App", "Installed for", "Status", "Enabled", "Open or remove"]);
      expect(env.root.querySelector("tbody")?.textContent).toContain("Required");
    });
  });

  describe("Library › Updates with nothing new", () => {
    it("offers Check for updates, which asks the catalogue again", async () => {
      const read = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("Notes")], uncheckedUpdates: [] } as never);
      await show("updates");
      const check = must([...env.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Check for updates"));
      const before = read.mock.calls.length;
      await act(async () => { check.click(); await new Promise((r) => setTimeout(r, 0)); });
      expect(read.mock.calls.length).toBe(before + 1);
    });

    it("names two apps and counts the rest on the Apps tab's line", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ["Canvas", "Notes", "Timer"].map((n) => entry(n, { installed: true, updateAvailable: true, version: "2.0.0" })), uncheckedUpdates: [] } as never);
      await show("apps");
      expect(env.root.textContent).toContain("3 updates ready: Canvas, Notes and 1 more");
    });
  });

  describe("the first load", () => {
    it("waits in the shape of the cards, and says so to a screen reader", async () => {
      vi.spyOn(api, "catalogWithStatus").mockReturnValue(new Promise(() => {}) as never);
      await show("apps");
      const wait = must(env.root.querySelector(".lib-grid-wait"));
      expect(wait.getAttribute("aria-hidden")).toBe("true");
      expect(wait.closest('[role="status"]')?.textContent).toBe("Loading…");
      expect(env.root.querySelector(".lib-open")).toBeNull();
    });
  });

  describe("the details sheet", () => {
    it("keeps the App ID under Technical details, closed", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("Notes"), entry("Timer")], uncheckedUpdates: [] } as never);
      await show("apps");
      act(() => { must(env.root.querySelector<HTMLButtonElement>(".lib-open")).click(); });
      const id = must(document.body.querySelector(".lib-id-t"));
      expect(id.closest("details")?.open).toBe(false);
      expect(id.closest("details")?.querySelector("summary")?.textContent).toBe("Technical details");
      expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Available toEveryone");
    });
  });

  describe("small words", () => {
    it("shows a setting's plain choices as words, and leaves codes and names as written", () => {
      expect(["recent", "most-used", "2 seconds", "GPT-4o", "en-US", "a"].map(optionLabel)).toEqual(["Recent", "Most used", "2 seconds", "GPT-4o", "en-US", "a"]);
    });
    it("counts themes on the Themes shelf, not apps", () => {
      expect(countLine(1, 27, true, true)).toBe("1 theme");
      expect(countLine(3, 27, true, true)).toBe("3 themes");
    });
    it("says who an install is for inside a sentence", () => {
      expect(forWhom("Just me")).toBe("just me");
      expect(forWhom("Acme")).toBe("Acme");
    });
  });
});

describe("Library · grid", () => {
  const entry = (name: string, o: Partial<CatalogEntry> = {}): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  });
  const ENTRIES = [entry("Agent"), entry("Browser", { installed: true }), entry("Calendar"), entry("Docs"), entry("Editor"), entry("Files"), entry("Grid")];

  const calls: string[] = [];
  beforeEach(() => {
    // An installed app's icon is fetched from the host; none runs here.
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    calls.length = 0; recentUpdates.value = {};
  });

  /** Lays the cards out three to a row, as `repeat(auto-fill, minmax(270px, 1fr))` does in a 900 px page. */
  function mount(entries = ENTRIES, cols = 3) {
    act(() => render(h(CatalogGrid, {
      entries, tree: undefined,
      onOpen: (e: RichEntry) => calls.push(`open ${e.name}`), onGet: (e: RichEntry) => calls.push(`get ${e.name}`), onUpdate: (e: RichEntry) => calls.push(`update ${e.name}`),
    }), env.root));
    env.root.querySelectorAll<HTMLElement>("[data-grid-cell]").forEach((cell, i) => {
      const b = { left: (i % cols) * 282, top: Math.floor(i / cols) * 136, width: 270, height: 124 };
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top, toJSON: () => b } as DOMRect);
    });
  }
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
    act(() => { must(document.activeElement).dispatchEvent(ev); });
    return ev;
  };
  const focused = () => (document.activeElement as HTMLElement).textContent;
  const tabStops = () => [...env.root.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const open = (name: string) => [...env.root.querySelectorAll<HTMLElement>(".lib-open")].find((b) => b.textContent === name)!;

  describe("the Library's catalogue grid", () => {
    it("is a list of cards, each opened by a button that names the app and says it opens its details", () => {
      mount();
      const list = must(env.root.querySelector('[role="list"]'));
      expect(list.getAttribute("aria-label")).toBe("Apps");
      expect(list.querySelectorAll('[role="listitem"]').length).toBe(7);
      const button = open("Agent");
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("aria-haspopup")).toBe("dialog");
      const described = must(button.getAttribute("aria-describedby")).split(" ").map((id) => document.getElementById(id)?.textContent);
      expect(described).toEqual([entryByline(must(ENTRIES[0]), undefined), "Agent does one thing"]);
    });

    it("marks an installed copy of a blocked version Blocked, with Update still offered when a newer allowed version exists", () => {
      const blocked = { version: "1.0.0", blockedAt: 1_700_000_000_000 };
      mount([
        entry("Term", { installed: true, blocked } as Partial<RichEntry>),
        entry("Notes", { installed: true, updateAvailable: true, blocked } as Partial<RichEntry>),
        entry("Reader", { blocked } as Partial<RichEntry>),
      ]);
      const card = (name: string) => must(open(name).closest<HTMLElement>(".lib-card"));
      const pills = (name: string) => [...card(name).querySelectorAll(".lib-top > span")].map((p) => p.textContent).filter(Boolean);
      expect(pills("Term")).toEqual(["Blocked"]);
      expect(card("Term").querySelector(".lib-top .btn")).toBeNull();
      expect(pills("Notes")).toEqual(["Blocked"]);
      expect(card("Notes").querySelector('[aria-label="Update Notes"]')).not.toBeNull();
      // not installed here: nothing of yours is blocked, so the card offers Install as usual
      expect(pills("Reader")).toEqual([]);
      expect(card("Reader").querySelector('[aria-label="Install Reader"]')).not.toBeNull();
      expect(env.root.textContent).not.toMatch(/blocked by/i);
    });

    it("takes one Tab stop: the first card and its own Install button", () => {
      mount();
      expect(tabStops()).toEqual(["Agent", "Install Agent"]);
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
      expect(tabStops()).toEqual(["Grid", "Install Grid"]);
    });

    it("opens the focused card with its own button, which Enter and Space press", () => {
      mount();
      act(() => open("Calendar").focus());
      expect(document.activeElement).toBeInstanceOf(HTMLButtonElement);
      act(() => (document.activeElement as HTMLButtonElement).click());
      expect(calls).toEqual(["open Calendar"]);
    });

    it("gets an app without opening its card, and arrows on from the Install button", () => {
      mount();
      const get = must(env.root.querySelector<HTMLButtonElement>('[aria-label="Install Docs"]'));
      act(() => get.click());
      expect(calls).toEqual(["get Docs"]);
      act(() => get.focus());
      expect(tabStops()).toEqual(["Docs", "Install Docs"]);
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
      expect(tabStops()).toEqual(["Browser"]); // Browser is installed: it shows its status, not an Install button
    });
  });

  describe("Library update accuracy", () => {
    const pending = { entries: [], uncheckedUpdates: [{ id: "com.acme.notes", name: "Private notes" }] };
    const verified = { entries: [], uncheckedUpdates: [] };
    const show = async (tab: "apps" | "updates" = "updates", toast = vi.fn()) => { await act(async () => render(h(LibraryPage, { params: { tab }, navigate: vi.fn(), openApp: vi.fn(), toast }), env.root)); };
    const click = async (name: string) => {
      const button = [...env.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
      expect(button).toBeDefined();
      await act(async () => button!.click());
    };

    it.each(["apps", "updates"] as const)("keeps an unavailable organization selected in Library %s until another scope is chosen", async (tab) => {
      const prior = contexts.peek();
      const orgA = { id: "fixture-alpha", name: "Alpha", role: "member", workspaces: [] };
      const orgB = { id: "fixture-beta", name: "Beta", role: "member", workspaces: [] };
      const workspace = "local:fixture-library-scope";
      const activate = (orgs: (typeof orgA)[]) => {
        contexts.value = {
          local: [{ id: workspace, name: "Local" }], active: { workspace },
          accounts: [{ id: "fixture", portalUrl: "https://portal.example.invalid",
            user: { id: "fixture", email: "member@example.invalid", name: "Member" }, orgs }],
        };
      };
      const listed = (name: string, scopeId: string) => entry(name, {
        source: "portal:fixture", scopeKind: "org", scopeId, installed: tab === "updates", updateAvailable: tab === "updates",
      });
      const first = listed("Planning", orgA.id), second = listed("Planner", orgB.id), filteredOut = listed("Metrics", orgB.id);
      const catalogue = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [first, second, filteredOut] });
      const install = vi.spyOn(api, "install").mockRejectedValue(new Error("No installation expected"));
      const update = vi.spyOn(api, "updateApp").mockRejectedValue(new Error("No update expected"));
      const control = () => must(env.root.querySelector<HTMLSelectElement>(".lib-bar select"));
      const choose = async (id: string) => { await act(async () => {
        control().value = `org:${id}`;
        control().dispatchEvent(new Event("change", { bubbles: true }));
      }); };
      const shown = (offer: RichEntry) => tab === "apps" ? !!open(offer.name)
        : !!env.root.querySelector(`[data-update-row="${offer.packageId}"]`);

      activate([orgA, orgB]);
      try {
        await show(tab);
        await vi.waitFor(() => expect(shown(first)).toBe(true));
        await choose(orgA.id);
        const query = env.root.querySelector<HTMLInputElement>('input[aria-label="Search library"]')!;
        await act(async () => { query.value = "plan"; query.dispatchEvent(new Event("input", { bubbles: true })); });
        expect(control().selectedOptions[0]?.textContent).toBe("Scope: Alpha");
        expect(shown(first)).toBe(true);
        expect(shown(second)).toBe(false);
        const readCount = catalogue.mock.calls.length;

        await act(async () => activate([orgB]));
        expect(env.root.textContent).toContain("Selected organization is unavailable");
        expect(control().getAttribute("aria-label")).toBe("Library scope");
        expect(control().value).toBe(`org:${orgA.id}`);
        expect(control().selectedOptions[0]?.textContent).toBe("Organization unavailable");
        expect(env.root.textContent).not.toContain(tab === "apps" ? "Nothing matches" : "No updates match");
        expect(shown(first)).toBe(false);
        expect(shown(second)).toBe(false);
        expect(query.value).toBe("plan");

        await choose(orgB.id);
        expect(control().selectedOptions[0]?.textContent).toBe("Scope: Beta");
        expect([...control().options].some(o => o.value === `org:${orgA.id}`)).toBe(false);
        expect(env.root.textContent).not.toContain("Selected organization is unavailable");
        expect(shown(second)).toBe(true);
        expect(shown(filteredOut)).toBe(false);
        expect(query.value).toBe("plan");
        expect(catalogue).toHaveBeenCalledTimes(readCount);
        expect(install).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      } finally {
        await act(async () => { render(null, env.root); contexts.value = prior; });
      }
    });

    it("does not tell a person they are up to date when their installed app's Portal could not be checked", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce(pending).mockResolvedValue(verified);
      await show();
      expect(env.root.textContent).toContain("Couldn’t check updates for Private notes");
      expect(env.root.textContent).not.toContain("Everything is up to date");
      await click("Check again");
      expect(env.root.textContent).not.toContain("Couldn’t check updates");
      expect(env.root.textContent).toContain("Everything is up to date");
    });

    it("hides a cached update after a failed refresh and does not bring it back once withdrawn", async () => {
      const offer = entry("Calendar", { version:"1.1.0", installed:true, updateAvailable:true });
      // The cold-start local preview (localOnly) is a separate, deliberate read; script and count only the live reads.
      const live = [
        () => Promise.resolve({ ...verified, entries:[offer] }),
        () => Promise.reject(new HostError(503, { code:"internal", message:"The disposable catalogue is offline." })),
        () => Promise.resolve(verified),
      ];
      const spy = vi.spyOn(api, "catalogWithStatus").mockImplementation((options) => {
        if (options?.localOnly) return Promise.resolve({ ...verified, entries:[] });
        const next = live.shift();
        return next ? next() : Promise.reject(new Error("Unexpected extra live catalogue read"));
      });
      const liveReads = () => spy.mock.calls.filter(([options]) => !options?.localOnly).length;
      const install = vi.spyOn(api, "updateApp");
      await show();
      expect(env.root.querySelector('[aria-label="Update Calendar"]')).not.toBeNull();
      await act(async () => { catalogVersion.value += 1; });
      expect(liveReads()).toBe(2);
      await vi.waitFor(() => expect(env.root.textContent).toContain("Mini couldn’t check for updates"));
      expect(env.root.querySelector('[aria-label="Update Calendar"]')).toBeNull();
      expect(env.root.textContent).not.toContain("Everything is up to date");
      await click("Try again");
      expect(liveReads()).toBe(3);
      expect(env.root.querySelector('[aria-label="Update Calendar"]')).toBeNull();
      expect(env.root.textContent).toContain("Everything is up to date");
      expect(install).not.toHaveBeenCalled();
    });

    it("keeps a confirmed update usable when another installed app cannot be checked", async () => {
      const checked = entry("Calendar", { installed: true, updateAvailable: true });
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...pending, entries: [checked] });
      await show();
      expect(env.root.textContent).toContain("Couldn’t check updates for Private notes");
      expect(env.root.querySelector('[aria-label="Update Calendar"]')).not.toBeNull();
      const search = must(env.root.querySelector<HTMLInputElement>('input[aria-label="Search library"]'));
      await act(async () => { search.value = "Missing"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(env.root.textContent).toContain("No updates match");
      expect(env.root.textContent).not.toContain("Everything is up to date");
    });

    it("sends only the version, origin and checksum of the update the card showed", async () => {
      const offer = entry("Calendar", { version: "1.1.0", source: "portal:exact", sha256: "a".repeat(64), installed: true, updateAvailable: true });
      const newer = { ...offer, version: "1.2.0", sha256: "b".repeat(64) };
      const update = vi.spyOn(api, "updateApp").mockRejectedValue(new HostError(409, { code: "conflict", message: "This update changed.",
        detail: { reason: "update_offer_changed" } } as never));
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ ...verified, entries: [offer] }).mockResolvedValue({ ...verified, entries: [newer] });
      apps.value = [{ id: "dev.test.calendar", version: "1.0.0", enabled: true, source: "local", scope: { kind: "user" }, manifest: { id: "dev.test.calendar", name: "Calendar", version: "1.0.0", views: [], actions: [], capabilities: [] } }] as never;
      await show();
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the page has settled
      const button = must(env.root.querySelector<HTMLButtonElement>('[data-update-row] button[aria-label="Update Calendar"]'));
      await act(async () => { button.click(); await new Promise((r) => setTimeout(r, 0)); });
      expect(update.mock.calls).toEqual([[offer.packageId, { scope: { kind: "user" }, version: "1.1.0", expectedSource: "portal:exact", expectedSha256: "a".repeat(64) }]]);
    });

    const builtInBrowser = {
      ...entry("Browser", { packageId: "dev.mini.browser", version: "1.1.0", sha256: "a".repeat(64), installed: true, updateAvailable: true }),
      installedVersion: "1.0.0", whatsNew: "Built-in release notes", permissionsAdded: [{ id: "host.process", change: "new" as const }],
    };
    const browserMirror = {
      ...builtInBrowser, source: "portal:fixture-other", scopeKind: "org" as const, version: "2.0.0", sha256: "b".repeat(64),
      updateAvailable: false, description: "Catalogue mirror only", whatsNew: "Mirror notes", permissionsAdded: [],
    };

    it("shows and submits the built-in Browser offer without borrowing the newer mirror", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [builtInBrowser, browserMirror] });
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const send = vi.spyOn(api, "updateApp").mockRejectedValue(new Error("Fixture stopped before install"));
      const previous = updateOffers.peek();
      const previousFailures = updateFailures.peek();
      updateOffers.value = { [builtInBrowser.packageId]: {
        appId: builtInBrowser.packageId, name: "Browser", from: "1.0.0", to: browserMirror.version,
        source: browserMirror.source, sha256: browserMirror.sha256, added: [], policy: "click", locked: false,
      } };
      try {
        apps.value = [{ id: "dev.mini.browser", version: "1.0.0", enabled: true, source: "local", scope: { kind: "user" }, manifest: { id: "dev.mini.browser", name: "Browser", version: "1.0.0", views: [], actions: [], capabilities: [] } }] as never;
        await show("apps");
        await vi.waitFor(() => expect(env.root.textContent).toContain("Catalogue mirror only"));
        const card = must(env.root.querySelector('[data-grid-cell]'));
        expect(card.querySelector('[aria-label="Update Browser"]')).toBeNull();
        expect(card.querySelector('button[data-app="dev.mini.browser"]')).toBeNull();
        expect(send).not.toHaveBeenCalled();

        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        await click("Review updates");
        const row = must(env.root.querySelector('[data-update-row="dev.mini.browser"]'));
        expect(row.textContent).toContain("1.0.0 → 1.1.0");
        expect(row.textContent).toContain("Built-in release notes");
        expect(row.textContent).toContain("+ Run programs");
        expect(row.textContent).not.toContain("Mirror notes");
        expect(env.root.textContent).not.toContain("2.0.0");
        // One control on the row: the review, which carries the exact offer the row shows.
        expect(row.querySelector(".upd-btn")).toBeNull();
        const review = must(row.querySelector<HTMLButtonElement>('button[aria-label="Review Browser"]'));
        await act(async () => { review.click(); await new Promise((r) => setTimeout(r, 0)); });
        expect(send.mock.calls).toEqual([["dev.mini.browser", {
          scope: { kind: "user" }, version: "1.1.0", expectedSource: "local", expectedSha256: "a".repeat(64),
        }]]);
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Cancel")).click(); });
        await click("Browser");
        expect(env.root.textContent).toContain("Update to 1.1.0");
        expect(env.root.textContent).not.toContain("Mirror notes");
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        updateOffers.value = previous;
        updateFailures.value = previousFailures;
      }
    });

    it.each([undefined, "bad checksum"])("does not confirm a built-in Browser offer with checksum %s", async sha256 => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [{ ...builtInBrowser, sha256 }, browserMirror] });
      await show();
      expect(env.root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
      expect(env.root.textContent).toContain("Couldn’t verify the built-in Browser update");
      expect(env.root.textContent).not.toContain("Everything is up to date");
    });

    it("uses the same exact Browser offer in Update all", async () => {
      const builtInSafe = { ...builtInBrowser, permissionsAdded: [] };
      const waits: RichEntry = { ...entry("Calendar", { version: "1.1.0", installed: true, updateAvailable: true }), permissionsAdded: [{ id: "net.fetch", change: "new" }] };
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [builtInSafe, browserMirror, waits] });
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const send = vi.spyOn(api, "updateApp").mockRejectedValue(new Error("Fixture stopped before install"));
      const previousFailures = updateFailures.peek();
      try {
        await show();
        await click("Update all");
        expect(send.mock.calls).toEqual([["dev.mini.browser", {
          version: "1.1.0", expectedSource: "local", expectedSha256: "a".repeat(64),
        }]]);
      } finally {
        updateFailures.value = previousFailures;
      }
    });

    it("retires old Browser update controls while checking the new Library context", async () => {
      const prior = contexts.peek();
      const tree = { local: [{ id: "local:fixture-a", name: "A" }, { id: "local:fixture-b", name: "B" }], accounts: [] };
      const activate = (workspace: string) => { contexts.value = { ...tree, active: { workspace } }; };
      activate("local:fixture-a");
      let reply!: (value: Awaited<ReturnType<typeof api.catalogWithStatus>>) => void;
      vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ ...verified, entries: [builtInBrowser] })
        .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
        .mockResolvedValue({ ...verified, entries: [browserMirror] });
      const send = vi.spyOn(api, "updateApp").mockRejectedValue(new Error("Fixture stopped before install"));
      try {
        await show();
        const review = must(env.root.querySelector<HTMLButtonElement>('button[aria-label="Review Browser"]'));
        await act(async () => { activate("local:fixture-b"); review.click(); });
        await vi.waitFor(() => expect(reply).toBeTypeOf("function"));
        expect(env.root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
        await act(async () => { reply({ ...verified, entries: [browserMirror] }); });
        expect(env.root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
        expect(send).not.toHaveBeenCalled();
      } finally {
        await act(async () => { render(null, env.root); contexts.value = prior; });
      }
    });

    describe("Library Update all visit", () => {
      const a = "local:fixture-a", b = "local:fixture-b";
      const tree = { local: [{ id: a, name: "A" }, { id: b, name: "B" }], accounts: [] };
      const activate = (workspace: string) => { contexts.value = { ...tree, active: { workspace } }; };
      const offer = (name: string, digit: string): RichEntry => ({
        ...entry(name, { installed: true, updateAvailable: true, version: "1.1.0", sha256: digit.repeat(64) }),
        installedVersion: "1.0.0",
      });
      const fromA = [offer("Calendar", "a"), offer("Notes", "b")];
      const fromB = [offer("Files", "c"), offer("Focus", "d")];
      const completed = { status: "updated" as const, app: {} as InstalledApp };
      const request = (e: RichEntry) => [e.packageId, { version: e.version, expectedSource: e.source, expectedSha256: e.sha256 }];
      const batchButton = () => env.root.querySelector<HTMLButtonElement>('[data-testid="updates-list"] button.btn.primary');
      const ready = async (e: RichEntry) => {
        await vi.waitFor(() => expect(env.root.querySelector(`[data-update-row="${e.packageId}"]`)).not.toBeNull());
      };

      it.each(["away", "away and back"])("stops a held Update all when changing workspace %s", async (journey) => {
        const prior = contexts.peek(), priorApps = apps.peek();
        activate(a);
        vi.spyOn(api, "catalogWithStatus").mockImplementation(async (options) => ({
          ...verified, entries: options?.localOnly ? [] : contexts.peek()?.active.workspace === a ? fromA : fromB,
        }));
        vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
        const rereadApps = vi.spyOn(api, "apps").mockResolvedValue([]);
        let finish!: (result: Awaited<ReturnType<typeof api.updateApp>>) => void;
        const pending = new Promise<Awaited<ReturnType<typeof api.updateApp>>>(resolve => { finish = resolve; });
        const send = vi.spyOn(api, "updateApp").mockReturnValueOnce(pending).mockResolvedValue(completed);
        const toast = vi.fn();
        try {
          await show("updates", toast);
          await ready(must(fromA[0]));
          await click("Update all");
          expect(send.mock.calls).toEqual([request(must(fromA[0]))]);
          await act(async () => { activate(b); });
          await ready(must(fromB[0]));
          if (journey === "away and back") {
            await act(async () => { activate(a); });
            await ready(must(fromA[0]));
          }
          await act(async () => { finish(completed); await pending; });
          expect(send.mock.calls).toEqual([request(must(fromA[0]))]);
          expect(toast).not.toHaveBeenCalled();
          expect(rereadApps).not.toHaveBeenCalled();
          if (journey === "away") {
            await click("Update all");
            expect(send.mock.calls).toEqual([request(must(fromA[0])), ...fromB.map(request)]);
            await vi.waitFor(() => expect(toast).toHaveBeenCalledExactlyOnceWith("Updated Files and Focus."));
          }
        } finally {
          await act(async () => { finish(completed); await pending; render(null, env.root); contexts.value = prior; apps.value = priorApps; });
        }
      });

      it.each(["before repaint", "while checking offers"])("rejects a previous workspace's Update all %s", async (clickWhen) => {
        const prior = contexts.peek(), priorApps = apps.peek();
        activate(a);
        let reply!: (value: Awaited<ReturnType<typeof api.catalogWithStatus>>) => void;
        const calledInB = new Promise<Awaited<ReturnType<typeof api.catalogWithStatus>>>(resolve => { reply = resolve; });
        vi.spyOn(api, "catalogWithStatus").mockImplementation(async (options) =>
          options?.localOnly ? verified : contexts.peek()?.active.workspace === a ? { ...verified, entries: fromA } : calledInB);
        vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
        vi.spyOn(api, "apps").mockResolvedValue([]);
        const send = vi.spyOn(api, "updateApp").mockResolvedValue(completed);
        const toast = vi.fn();
        try {
          await show("updates", toast);
          await ready(must(fromA[0]));
          const drawnInA = batchButton()!;
          expect(drawnInA.textContent).toBe("Update all");
          if (clickWhen === "before repaint") {
            await act(async () => { activate(b); drawnInA.click(); });
          } else {
            await act(async () => { activate(b); });
            expect(env.root.querySelector('[data-update-row="dev.test.calendar"]')).not.toBeNull();
            await act(async () => { batchButton()?.click(); });
          }
          expect(send).not.toHaveBeenCalled();
          expect(toast).not.toHaveBeenCalled();
          await act(async () => { reply({ ...verified, entries: fromB }); });
          await ready(must(fromB[0]));
          await click("Update all");
          expect(send.mock.calls).toEqual(fromB.map(request));
          await vi.waitFor(() => expect(toast).toHaveBeenCalledExactlyOnceWith("Updated Files and Focus."));
        } finally {
          await act(async () => { reply(verified); render(null, env.root); contexts.value = prior; apps.value = priorApps; });
        }
      });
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
        await act(async () => { render(null, env.root); apps.value = oldApps; });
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
        const permissions = () => must(env.root.querySelector<HTMLInputElement>('input[type="checkbox"]'));
        expect(permissions().checked).toBe(true);
        await act(async () => permissions().click());
        expect(permissions().checked).toBe(false);
        await click("Update without new access");
        expect(confirm).toHaveBeenCalledWith("r1", []);
        expect(env.root.textContent).toContain("This update offer changed");
        expect([...env.root.querySelectorAll("button")].find((b) => b.textContent === "Accept and update")?.disabled).toBe(true);
        expect(catalog).toHaveBeenCalledTimes(1);
        await click("Check for updates");
        expect(env.root.textContent).not.toContain("needs more");
        expect(catalog).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledTimes(1);
        await click("Update");
        expect(update).toHaveBeenLastCalledWith(offer.packageId, { scope, version: newer.version, expectedSource: newer.source });
        expect(env.root.textContent).toContain(newer.version);
        expect(permissions().checked).toBe(true);
        expect(confirm).toHaveBeenCalledTimes(1);
      } finally {
        await act(async () => { render(null, env.root); apps.value = oldApps; });
      }
    });

    it("uses a neutral empty state when an older host reports offers without check coverage", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [] });
      await show();
      expect(env.root.textContent).toContain("No confirmed updates to show");
      expect(env.root.textContent).not.toContain("Everything is up to date");
    });

    it.skipIf(!process.env.MINI_P48_LIBRARY_FIXTURE)("shows the real stopped-Portal response and recovers the offer after Portal restarts", async () => {
      const { offline, online } = JSON.parse(readFileSync(process.env.MINI_P48_LIBRARY_FIXTURE!, "utf8"));
      vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce(offline).mockResolvedValue(online);
      await show();
      expect(env.root.textContent).toContain("Couldn’t check updates for Private notes");
      await click("Check again");
      expect(env.root.textContent).not.toContain("Couldn’t check updates");
      expect(env.root.querySelector('[aria-label="Update Private notes"]')).not.toBeNull();
    });
  });

  it("keeps installed inventory visible independently of a failed catalogue read", async () => {
    const app: InstalledApp = { id:"dev.test.calendar", source:"local", enabled:true, scope:{kind:"user"},
      version:"1.0.0", sha256:"a".repeat(64), installedAt:1, dir:"/fixture", required:false,
      manifest:{ schema:"mini.app/v1", id:"dev.test.calendar", version:"1.0.0", entry:{ui:"index.html"},
        name:"Fixture Calendar", publisher:{id:"fixture",name:"Fixture"}, views:[], actions:[], capabilities:[] } };
    const previous = apps.peek();
    vi.stubGlobal("fetch", async () => new Response("", { status:404 }));
    let failCatalogue!: (reason: Error) => void;
    const pendingCatalogue = new Promise<never>((_, reject) => { failCatalogue = reject; });
    const read = vi.spyOn(api, "catalogWithStatus").mockReturnValueOnce(pendingCatalogue)
      .mockResolvedValueOnce({ entries:[], uncheckedUpdates:[] });
    const navigate = vi.fn();
    apps.value = [app];
    try {
      await act(async () => render(h(LibraryPage, { params:{tab:"installed"}, navigate, openApp:vi.fn(), toast:vi.fn() }), env.root));
      expect(read).toHaveBeenCalled();
      expect(apps.peek()[0]?.manifest.name).toBe("Fixture Calendar");
      expect(env.root.textContent).toContain("Fixture Calendar");
      await act(async () => failCatalogue(new HostError(503, { code:"internal", message:"The disposable catalogue is offline." })));
      await vi.waitFor(() => expect(env.root.textContent).toContain("Mini could not check the catalogue"));
      expect(env.root.textContent).toContain("Fixture Calendar");
      const retry = must([...env.root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check catalogue again"));
      await act(async () => retry.click());
      expect(read).toHaveBeenCalledTimes(2);
      expect(env.root.textContent).not.toContain("Mini could not check the catalogue");
      const installedApp = must([...env.root.querySelectorAll("tr")].find(row => row.textContent?.includes("Fixture Calendar")));
      await act(() => installedApp.click());
      expect(navigate).toHaveBeenCalledWith("library", { appId: app.id });
    } finally {
      await act(async () => render(null, env.root));
      apps.value = previous;
      env.root.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  const inventoryTree = (account: string): ContextsTree => {
    const org = "org_fixture", workspace = `${account}/ws_fixture`;
    return {
      active: { account, org, workspace }, local: [],
      accounts: [{ id: account, portalUrl: "https://portal.fixture.invalid",
        user: { id: "member", email: "member@fixture.invalid", name: "Fixture member" },
        orgs: [{ id: org, name: "Fixture org", role: "member",
          workspaces: [{ id: workspace, name: "Fixture workspace", role: "member", projects: [] }] }] }],
    };
  };
  const inventoryApp = (name: string): InstalledApp => {
    const id = `dev.test.inventory-${name.toLowerCase().replaceAll(" ", "-")}`;
    return { id, source: "local", enabled: true, scope: { kind: "user" }, version: "1.0.0", sha256: "a".repeat(64),
      installedAt: 1, dir: "/fixture", required: false,
      manifest: { schema: "mini.app/v1", id, version: "1.0.0", entry: { ui: "index.html" }, name,
        publisher: { id: "fixture", name: "Fixture" }, views: [], actions: [], capabilities: [] },
    };
  };

  it.each(["same source", "different source"] as const)("does not confuse a saved catalogue version with the installed copy (%s)", async mode => {
    const originalTree = contexts.peek(), originalApps = apps.peek(), savedBefore = localStorage.getItem(SAVED_KEY);
    const tree = inventoryTree("version-fixture");
    const source = "portal:version-fixture";
    const installed = { ...inventoryApp("Fixture Notes"), source: mode === "same source" ? source : "portal:another-fixture" };
    const listed = entry("Fixture Notes", { packageId: installed.id, source, version: "2.0.0", scopeKind: "org", scopeId: tree.active!.org });
    const catalog = vi.spyOn(api, "catalogWithStatus").mockRejectedValue(new Error("Fixture catalogue offline"));
    const history = vi.spyOn(api, "portal").mockRejectedValue(new Error("Fixture history offline"));
    const appRead = vi.spyOn(api, "shellApps").mockRejectedValue(new Error("Unexpected inventory read"));
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("Unexpected install"));
    const update = vi.spyOn(api, "updateApp").mockRejectedValue(new Error("Unexpected update"));
    try {
      writeSaved(contextKey(tree.active), mergeSave(undefined, [listed], 1720000000000), 1720000000000);
      await act(async () => {
        await loadContext(true, false, tree, { apps: [installed], reqs: Promise.resolve([]), sess: Promise.resolve([]) });
        render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root);
      });
      await vi.waitFor(() => expect(open("Fixture Notes")).toBeDefined());
      await act(async () => { open("Fixture Notes").click(); });
      const dialog = [...document.body.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.includes("Fixture Notes"));
      expect(dialog?.textContent).toContain(mode === "same source" ? "Installed version 1.0.0" : "Installed version not confirmed");
      expect(dialog?.textContent).toContain("Listed version 2.0.0");
      expect(dialog?.textContent).not.toContain("Installed version 2.0.0");
      if (mode === "different source") expect(dialog?.textContent).not.toContain("Installed version 1.0.0");
      const buttons = [...(dialog?.querySelectorAll("button") ?? [])].map(button => button.textContent?.trim());
      expect(buttons).toContain("Settings");
      expect(buttons).not.toContain("Update to 2.0.0");
      expect(buttons).not.toContain("Install");
      expect(catalog).toHaveBeenCalledTimes(1);
      expect(history.mock.calls).toEqual([["version-fixture", "GET", `/packages/${installed.id}/versions`]]);
      expect(appRead).not.toHaveBeenCalled();
      expect(install).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, env.root));
      contexts.value = originalTree;
      apps.value = originalApps;
      if (savedBefore === null) localStorage.removeItem(SAVED_KEY); else localStorage.setItem(SAVED_KEY, savedBefore);
    }
  });

  it.each(["empty", "known rows"] as const)("recovers Installed from a failed Host inventory refresh (%s)", async mode => {
    const originalTree = contexts.peek(), originalApps = apps.peek();
    const tree = inventoryTree("account-a");
    const known = inventoryApp("Known fixture"), recovered = inventoryApp("Recovered fixture");
    const catalogue = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: false, proactive: false, windowDays: 7, apps: [] });
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("Unexpected install"));
    const enable = vi.spyOn(api, "enable").mockRejectedValue(new Error("Unexpected enable"));
    let fail!: (reason: Error) => void, finish!: (rows: InstalledApp[]) => void;
    const checking = new Promise<InstalledApp[]>((_, reject) => { fail = reject; });
    void checking.catch(() => {});
    const retrying = new Promise<InstalledApp[]>(resolve => { finish = resolve; });
    const read = vi.spyOn(api, "shellApps")
      .mockResolvedValueOnce(mode === "empty" ? [] : [known])
      .mockReturnValueOnce(checking)
      .mockReturnValueOnce(retrying);
    let running: Promise<unknown> | undefined;

    try {
      await act(async () => {
        contexts.value = tree;
        await refreshApps();
        render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root);
      });
      await vi.waitFor(() => expect(env.root.textContent).toContain(mode === "empty" ? "No apps installed yet" : "Known fixture"));
      const catalogRequests = catalogue.mock.calls.length;
      await act(async () => { running = refreshApps().catch(() => {}); await Promise.resolve(); });
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      const duringFailureRead = env.root.textContent;
      await act(async () => { fail(new HostError(503, { code: "internal", message: "Fixture inventory connection interrupted." })); await running; });

      expect(env.root.textContent).not.toContain("No apps installed yet");
      expect(env.root.textContent).toContain("Mini couldn’t check installed apps.");
      expect(duringFailureRead).toContain("Checking installed apps…");
      expect(duringFailureRead).not.toContain("No apps installed yet");
      expect(env.root.textContent).not.toContain("Mini could not check the catalogue");
      expect(catalogue).toHaveBeenCalledTimes(catalogRequests);
      if (mode === "known rows") expect(env.root.textContent).toContain("Known fixture");

      const retry = [...env.root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check installed apps again");
      if (!retry) throw new Error("Missing Installed retry");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      expect(env.root.textContent).toContain("Checking installed apps…");
      expect(env.root.textContent).not.toContain("No apps installed yet");
      if (mode === "known rows") expect(env.root.textContent).toContain("Known fixture");

      const next = mode === "empty" ? [recovered] : [];
      await act(async () => { finish(next); await retrying; });
      await vi.waitFor(() => expect(env.root.textContent).toContain(mode === "empty" ? "Recovered fixture" : "No apps installed yet"));
      expect(env.root.textContent).not.toContain("Checking installed apps…");
      expect(env.root.textContent).not.toContain("Mini couldn’t check installed apps.");
      expect(read.mock.calls.map(([params]) => Object.fromEntries(params!))).toEqual(Array(3).fill({
        workspace: "account-a/ws_fixture", account: "account-a", org: "org_fixture",
      }));
      expect(install).not.toHaveBeenCalled();
      expect(enable).not.toHaveBeenCalled();
    } finally {
      await act(async () => { fail(new Error("Fixture done")); finish([]); await running; await retrying; render(null, env.root); });
      contexts.value = originalTree;
      apps.value = originalApps;
      read.mockReset().mockResolvedValue(originalApps);
      await act(async () => { await refreshApps(); });
    }
  });

  it("ignores an Installed refresh failure from the account the Shell left", async () => {
    const originalTree = contexts.peek(), originalApps = apps.peek();
    const a = inventoryTree("account-a"), b = inventoryTree("account-b");
    const app = inventoryApp("Second account");
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: false, proactive: false, windowDays: 7, apps: [] });
    let fail!: (reason: Error) => void;
    const held = new Promise<InstalledApp[]>((_, reject) => { fail = reject; });
    void held.catch(() => {});
    const read = vi.spyOn(api, "shellApps").mockReturnValueOnce(held);
    const pre = (rows: InstalledApp[]) => ({ apps: rows, reqs: Promise.resolve([]), sess: Promise.resolve([]) });
    let running: Promise<unknown> | undefined;

    try {
      await act(async () => {
        await loadContext(true, false, a, pre([]));
        render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root);
        running = refreshApps().catch(() => {});
      });
      await vi.waitFor(() => expect(env.root.textContent).toContain("Checking installed apps…"));
      const observed = env.root.querySelector('[role="status"]')?.textContent;
      expect(observed).toContain("Checking installed apps…");
      await act(async () => { await loadContext(true, false, b, pre([app])); });
      expect(env.root.textContent).toContain("Second account");
      expect(env.root.textContent).not.toContain("Checking installed apps…");

      await act(async () => { fail(new Error("Earlier account unavailable")); await running; });
      expect(env.root.textContent).toContain("Second account");
      expect(env.root.textContent).not.toContain("Mini couldn’t check installed apps.");
      await act(async () => { await loadContext(true, false, a, pre([])); });
      expect(env.root.textContent).toContain("No apps installed yet");
      expect(env.root.textContent).not.toContain("Mini couldn’t check installed apps.");
      expect(read).toHaveBeenCalledTimes(1);
      expect(read.mock.calls[0]?.[0]?.get("account")).toBe("account-a");
    } finally {
      await act(async () => { fail(new Error("Fixture done")); await running; render(null, env.root); });
      contexts.value = originalTree;
      apps.value = originalApps;
      read.mockReset().mockResolvedValue(originalApps);
      await act(async () => { await refreshApps(); });
    }
  });

  const recommendationsTree = (workspace = "workspace-one", member = "member-one"): ContextsTree => ({
    active:{ account:"portal-fixture", org:"org-one", workspace:`portal-fixture/${workspace}` },
    local:[],
    accounts:[{ id:"portal-fixture", status:"online", portalUrl:"https://fixture.invalid",
      user:{ id:member, name:"Fixture teammate", email:"fixture@example.invalid" },
      orgs:[{ id:"org-one", name:"Fixture team", role:"member",
        workspaces:[{ id:`portal-fixture/${workspace}`, portalId:workspace, name:"Fixture workspace", role:"member", projects:[] }] }] }],
  });
  const reviewRecommendations = () => {
    const section = env.root.querySelector('[aria-label="Workspace recommendations"]');
    const button = section?.querySelector("button");
    if (!button) throw new Error("Missing workspace recommendations action");
    return { section, button };
  };

  it("uses only an explicit scoped read for workspace recommendations, never a catalogue offer or action", async () => {
    const previous = contexts.peek();
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("Unexpected install"));
    const catalog = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries:[
      { ...entry("Decoy", { packageId:"dev.test.decoy", source:"portal:other-fixture" }), suggested:true } as CatalogEntry,
    ] });
    const read = vi.spyOn(api, "portal").mockResolvedValueOnce({ orgId:"org-one", workspaceId:"different", items:[
      { packageId:"dev.test.wrong", required:false },
    ] }).mockResolvedValueOnce({ orgId:"org-one", workspaceId:"workspace-one", items:[
      { packageId:"dev.test.recommended", required:false, available:true }, { packageId:"dev.test.required", required:true },
    ] }).mockRejectedValueOnce(new Error("Template read refused"))
      .mockResolvedValueOnce({ orgId:"org-one", workspaceId:"workspace-one", items:[] });
    try {
      await act(() => {
        contexts.value = recommendationsTree();
        render(h(LibraryPage, { params:{ tab:"apps" }, openApp:vi.fn(), navigate:vi.fn(), toast:vi.fn() }), env.root);
      });
      const { section, button } = reviewRecommendations();
      const catalogReads = catalog.mock.calls.length;
      expect(read).not.toHaveBeenCalled();
      await act(() => { button.click(); button.click(); });
      await vi.waitFor(() => expect(section?.textContent).toContain("Could not verify workspace recommendations."));
      expect(read.mock.calls).toEqual([["portal-fixture","GET","orgs/org-one/templates/effective?workspace=workspace-one",undefined,{ cache:"no-store" }]]);
      expect(section?.textContent).not.toContain("dev.test.wrong");
      await act(() => reviewRecommendations().button.click());
      await vi.waitFor(() => expect(section?.textContent).toContain("dev.test.recommended"));
      expect(section?.textContent).not.toMatch(/dev.test.required|dev.test.decoy|offered|available to install/i);
      expect([...section!.querySelectorAll("button")].map(el => el.textContent)).toEqual(["Check recommendations again"]);
      await act(() => reviewRecommendations().button.click());
      await vi.waitFor(() => expect(section?.textContent).toContain("Could not verify workspace recommendations."));
      expect(section?.textContent).not.toContain("dev.test.recommended");
      await act(() => reviewRecommendations().button.click());
      await vi.waitFor(() => expect(section?.textContent).toContain("No apps recommended for this workspace."));
      expect(read.mock.calls).toHaveLength(4);
      expect(catalog).toHaveBeenCalledTimes(catalogReads);
      expect(install).not.toHaveBeenCalled();
    } finally { await act(() => { render(null, env.root); contexts.value = previous; }); }
  });

  it("retires workspace recommendations and stale controls immediately across workspace or member changes", async () => {
    const previous = contexts.peek();
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries:[] });
    let finish!: (value:unknown) => void;
    const held = new Promise(resolve => { finish=resolve; });
    const aOld = { orgId:"org-one", workspaceId:"workspace-one", items:[{ packageId:"dev.test.private-old", required:false }] };
    const bNew = { orgId:"org-one", workspaceId:"workspace-two", items:[{ packageId:"dev.test.current", required:false }] };
    const read = vi.spyOn(api, "portal").mockReturnValueOnce(held).mockResolvedValueOnce(bNew);
    try {
      await act(() => {
        contexts.value = recommendationsTree();
        render(h(LibraryPage, { params:{ tab:"apps" }, openApp:vi.fn(), navigate:vi.fn(), toast:vi.fn() }), env.root);
      });
      const old = reviewRecommendations().button;
      await act(() => old.click());
      expect(read).toHaveBeenCalledTimes(1);
      await act(() => { contexts.value = recommendationsTree("workspace-two"); old.click(); });
      expect(read).toHaveBeenCalledTimes(1);
      await act(() => reviewRecommendations().button.click());
      await vi.waitFor(() => expect(reviewRecommendations().section?.textContent).toContain("dev.test.current"));
      await act(() => { contexts.value = recommendationsTree("workspace-two","other-member"); });
      expect(reviewRecommendations().section?.textContent).not.toContain("dev.test.current");
      await act(() => { contexts.value = recommendationsTree(); finish(aOld); });
      expect(reviewRecommendations().section?.textContent).not.toContain("dev.test.private-old");
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      finish(aOld);
      await act(() => { render(null, env.root); contexts.value = previous; });
    }
  });
});

describe("Library · polish", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    apps.value = []; usageInfo.value = null; themePackPref.value = null; installedPacks.value = [];
  });

  const entry = (name: string, o: Partial<RichEntry> & { manifest?: unknown } = {}): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  } as RichEntry);
  /** The value, or the test fails here: what the next line reads must be on the page. */
  const buttons = (scope: ParentNode = document.body) => [...scope.querySelectorAll("button")];
  const press = (label: string, scope: ParentNode = document.body) => { const b = buttons(scope).find((x) => x.textContent === label); act(() => { must(b, label).click(); }); };

  // ---------------------------------------------------------------- LIB-11

  describe("Installed: how often each app was opened (LIB-11)", () => {
    const DAY = 86_400_000;
    const NOW = Date.now();
    const app = (id: string, o: Record<string, unknown> = {}) => ({ id, installedAt: NOW - 30 * DAY, required: false, manifest: { name: id.toUpperCase(), views: [{}] }, ...o });
    const mount = (a: ReturnType<typeof app>, onRemove = vi.fn()) => { act(() => render(h(InstalledUseLine, { app: a as never, onRemove }), env.root)); return onRemove; };
    beforeEach(() => { usageInfo.value = { enabled: true, proactive: true, windowDays: 7, apps: [{ app: "term", opens: 30, actions: [] }, { app: "focus", opens: 15, actions: [] }] }; });

    it("says how many times in the counters' window, with a bar against the most-opened app", () => {
      mount(app("focus"));
      const line = must(env.root.querySelector('[data-testid="installed-use"]'));
      expect(line.textContent).toBe("Opened 15× in the last 7 days");
      expect((line.querySelector(".lib-use-fill") as HTMLElement).style.width).toBe("50%");
      expect(line.getAttribute("data-nudge")).toBeNull();
    });
    it("offers Uninstall… for an app not opened at all, which only asks for the usual confirmation", () => {
      const onRemove = mount(app("quick"));
      expect(env.root.textContent).toContain("Not opened in the last 7 days");
      const rm = must(env.root.querySelector<HTMLButtonElement>('[aria-label="Uninstall QUICK…"]'));
      const outer = vi.fn();
      env.root.addEventListener("click", outer);
      act(() => { rm.click(); });
      expect(onRemove).toHaveBeenCalledWith("quick");
      expect(outer).not.toHaveBeenCalled(); // the row's own click (open settings) is not run too
    });
    it("says nothing with counting off, for an app with no screen, or one too new to say 'not opened'", () => {
      mount(app("quick", { installedAt: NOW - DAY }));
      expect(env.root.querySelector('[data-testid="installed-use"]')).toBeNull();
      mount(app("term", { manifest: { name: "T", views: [] } }));
      expect(env.root.querySelector('[data-testid="installed-use"]')).toBeNull();
      usageInfo.value = { ...must(usageInfo.value), enabled: false };
      mount(app("term"));
      expect(env.root.querySelector('[data-testid="installed-use"]')).toBeNull();
    });
    it("puts the words under the bar in a narrow pane, not one or two words to a line beside it", () => {
      const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
      expect(css).toMatch(/^\.lib-use \{[^}]*flex-wrap: wrap;/m);
    });
    it("never nudges to remove an app the organisation requires", () => {
      mount(app("quick", { required: true }));
      expect(env.root.textContent).toContain("Not opened");
      expect(env.root.querySelector('[aria-label="Uninstall QUICK…"]')).toBeNull();
    });
  });

  // ---------------------------------------------------------------- LIB-14

  const EDITOR = entry("Editor", { packageId: "dev.test.editor", installed: true, manifest: { extensionPoints: [
    { id: "editor.panel", ui: { slot: "panel" } }, { id: "editor.toolbar", ui: { slot: "toolbar-item" } }, { id: "editor.render", ui: { slot: "renderer" } },
  ] } } as never);
  const GITLENS = entry("GitLens Lite", { kind: "plugin", extends: [{ app: "dev.test.editor", point: "editor.panel", range: "^1.0.0" }, { app: "dev.test.editor", point: "editor.toolbar", range: "^1.0.0" }, { app: "dev.test.editor", point: "editor.render", range: "^1.0.0" }],
    manifest: { extends: [{ app: "dev.test.editor", point: "editor.panel", range: "^1.0.0" }, { app: "dev.test.editor", point: "editor.toolbar", range: "^1.0.0" }, { app: "dev.test.editor", point: "editor.render", range: "^1.0.0" }],
      contributes: { "editor.panel": [{ id: "blame", title: "Blame", ui: { mode: "data" } }], "editor.toolbar": [{ id: "history", title: "History" }], "editor.render": [{ id: "diff", title: ".diff files" }] } } } as never);

  describe("Add-ons: what they add to (LIB-14)", () => {
    it("an add-on's card ends with 'Adds to <host app>'; other cards have no such foot", () => {
      act(() => render(h(CatalogGrid, { entries: [GITLENS, EDITOR], all: [GITLENS, EDITOR], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), env.root));
      const feet = [...env.root.querySelectorAll('[data-testid="adds-to"]')].map((f) => f.textContent);
      expect(feet).toEqual(["Adds to Editor"]);
    });
    it("names the host from the catalogue even when a filter hides it, and by id when nothing knows it", () => {
      const orphan = entry("Orphan", { kind: "plugin", extends: [{ app: "dev.gone.host", point: "x.y", range: "^1.0.0" }] } as never);
      act(() => render(h(CatalogGrid, { entries: [GITLENS, orphan], all: [GITLENS, EDITOR, orphan], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), env.root));
      expect([...env.root.querySelectorAll('[data-testid="adds-to"]')].map((f) => f.textContent)).toEqual(["Adds to Editor", "Adds to dev.gone.host"]);
    });
    it("the details draw the host app with the parts the add-on fills, named by the host's own slots", () => {
      act(() => render(h(AppDetail, { entry: GITLENS, all: [GITLENS, EDITOR], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root));
      const d = must(document.body.querySelector('[data-testid="addon-diagram"]'));
      expect(d.querySelector("figure")?.getAttribute("aria-label")).toBe("GitLens Lite adds to Editor");
      expect([...d.querySelectorAll(".lib-slot")].map((s) => s.textContent)).toEqual(["Panel · Blame", "Toolbar item · History", "Renderer · .diff files"]);
      expect(d.textContent).not.toContain("not installed");
    });
    it("an app's details draw no diagram", () => {
      act(() => render(h(AppDetail, { entry: EDITOR, all: [GITLENS, EDITOR], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root));
      expect(document.body.querySelector('[data-testid="addon-diagram"]')).toBeNull();
    });
  });

  // ---------------------------------------------------------------- LIB-16

  const theme = (id: string, name: string, accent: string) => ({
    pack: { type: "theme", theme: { id, name, material: "solid", radius: 1, layout: { sidebar: "rail" }, tokens: {
      light: { ground: "#f5eff4", raised: "#fcf9fb", side: "#ebe0ea", ink: "#2a1d2c", muted: "#5b4a5d", faint: "#6e5d70", accent, "on-accent": "#ffffff" },
      dark: { ground: "#251a28", raised: "#302333", side: "#1c131e", ink: "#f1e8f2", muted: "#c6b6c8", faint: "#a291a5", accent: "#6fd3c3", "on-accent": "#06231f" },
    } } },
  });
  const DUSK = entry("Dusk", { packageId: "dev.test.dusk", kind: "pack", manifest: theme("dusk-test", "Dusk", "#0d6b63") } as never);
  const HARBOR = entry("Harbor", { packageId: "dev.test.harbor", kind: "pack", manifest: theme("harbor-test", "Harbor", "#1d5fa8") } as never);
  const ENGINE = entry("Engine", { packageId: "dev.test.engine", kind: "pack", manifest: { pack: { type: "engine" } } } as never);

  describe("Themes in the Library (LIB-16)", () => {
    it("a Themes chip after Packs counts and filters the theme packs only", () => {
      expect(KIND_CHIPS.map((c) => c.label)).toContain("Themes");
      expect(KIND_CHIPS.findIndex((c) => c.value === "theme")).toBe(KIND_CHIPS.findIndex((c) => c.value === "pack") + 1);
      const all = [DUSK, HARBOR, ENGINE, EDITOR];
      expect(kindCounts(all)).toMatchObject({ pack: 3, theme: 2 });
      expect(filterCatalog(all, { tab: "apps", scope: "all", query: "", kind: "theme" }).map((e) => e.name)).toEqual(["Dusk", "Harbor"]);
    });
    it("draws each pack's preview in its own colours, with Install for one not installed", () => {
      const onGet = vi.fn();
      act(() => render(h(ThemeShelf, { entries: [DUSK, HARBOR, ENGINE], onGet, onDetails: () => {}, toast: () => {} }), env.root));
      const cards = [...env.root.querySelectorAll("[data-theme-pack]")];
      expect(cards.map((c) => c.getAttribute("data-theme-pack"))).toEqual(["dusk-test", "harbor-test"]);
      const [dusk, harbor] = [must(cards[0]), must(cards[1])];
      const win = must(dusk.querySelector<HTMLElement>('[data-testid="theme-preview"]'));
      expect(win.style.getPropertyValue("--tp-accent")).toBe("#0d6b63");
      expect(win.classList.contains("rail")).toBe(true);
      expect(dusk.textContent).toContain("Sidebar as a rail");
      act(() => { must(harbor.querySelector<HTMLButtonElement>('[aria-label="Install Harbor"]')).click(); });
      expect(onGet).toHaveBeenCalledWith(HARBOR);
    });
    it("'Use this theme' chooses an installed pack through Appearance's own path; the chosen one says In use", () => {
      setInstalledPacks([{ id: "dev.test.dusk", manifest: (DUSK as RichEntry & { manifest: never }).manifest }]);
      const toast = vi.fn();
      const dusk = { ...DUSK, installed: true };
      act(() => render(h(ThemeShelf, { entries: [dusk], onGet: () => {}, onDetails: () => {}, toast }), env.root));
      press("Use this theme", env.root);
      expect(themePackPref.value).toBe("dusk-test");
      expect(toast).toHaveBeenCalledWith("Dusk is your theme. Change it in Settings › Appearance.");
      themePackPref.value = "dusk-test";
      act(() => render(h(ThemeShelf, { entries: [dusk], onGet: () => {}, onDetails: () => {}, toast }), env.root));
      expect(env.root.textContent).toContain("In use");
      expect(buttons(env.root).some((b) => b.textContent === "Use this theme")).toBe(false);
    });
    it("says why when a pack can't be used: unreadable colours, or installed but switched off", () => {
      const bad = entry("Broken", { kind: "pack", installed: true, manifest: { pack: { type: "theme", theme: { id: "x" } } } } as never);
      expect(entryPack(bad)).toBeNull();
      expect(themeOffer(bad, null, null, () => true)).toEqual({ kind: "none", why: "Mini can't read this pack's colours." });
      const pack = must(entryPack(DUSK));
      expect(themeOffer({ ...DUSK, installed: true }, pack, null, () => false).kind).toBe("none");
      expect(themeOffer({ ...DUSK, installed: true }, pack, null, () => true).kind).toBe("use");
    });
    it("a theme pack's details show its preview in light and in dark", () => {
      act(() => render(h(AppDetail, { entry: DUSK, all: [DUSK], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root));
      const modes = [...document.body.querySelectorAll('[data-testid="theme-detail"] [data-testid="theme-preview"]')].map((p) => p.getAttribute("data-mode"));
      expect(modes).toEqual(["light", "dark"]);
    });
  });

  // ---------------------------------------------------------------- LIB-20

  describe("Widget preview in Glass or Flat (LIB-20)", () => {
    const W = {
      key: "dev.test.notes/recent", appId: "dev.test.notes", appName: "Notes", icon: "", widget: "recent", title: "Recent notes", description: "", sizes: ["s", "m"], defaultSize: "s",
      placements: ["dashboard"], preview: { kind: "metric", value: "12", caption: "notes" }, availability: "installed",
    } as unknown as GalleryWidget;
    it("the card's menu switches the preview between the glass and the flat look; Glass first", () => {
      act(() => render(h(GalleryGrid, { widgets: [W], tree: undefined, toast: () => {} }), env.root));
      const pressFlat = () => {
        act(() => must(env.root.querySelector<HTMLButtonElement>('[aria-label="More for Recent notes"]')).click());
        const row = must([...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find((x) => x.textContent?.includes("Preview without glass")));
        act(() => row.click());
      };
      expect(env.root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("glass");
      pressFlat();
      expect(env.root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("flat");
      expect(env.root.querySelector(".wg-stage")?.getAttribute("aria-label")).toBe("Preview of Recent notes with sample content, Small, flat");
      pressFlat();
      expect(env.root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("glass");
    });
  });

  // ---------------------------------------------------------------- LIB-21

  describe("One 'Don't suggest' with a menu (LIB-21)", () => {
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    it("a usage card asks: this one, or from my usage", async () => {
      const onPick = vi.fn();
      act(() => render(h(DontSuggest, { card: { source: "usage", appName: "Terminal" }, onPick }), env.root));
      expect(buttons(env.root).map((b) => b.textContent)).toEqual(["Don't suggest"]);
      await act(async () => { must(buttons(env.root)[0]).click(); });
      expect(rows().map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["This one", "From my usage"]);
      expect(onPick).not.toHaveBeenCalled();
      await act(async () => { must(rows()[1]).click(); });
      expect(onPick).toHaveBeenCalledWith("neverUsage");
      expect(rows()).toHaveLength(0);
    });
    it("an app's card asks: this one, or from that app", async () => {
      const onPick = vi.fn();
      act(() => render(h(DontSuggest, { card: { source: "app", appName: "Notes" }, onPick }), env.root));
      await act(async () => { must(buttons(env.root)[0]).click(); });
      expect(rows().map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["This one", "From Notes"]);
      await act(async () => { must(rows()[0]).click(); });
      expect(onPick).toHaveBeenCalledWith("neverThis");
    });
  });
});

describe("Library · shop", () => {
  const entry = (name: string): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local",
  });

  beforeEach(() => { vi.stubGlobal("fetch", async () => new Response("", { status: 404 })); });

  describe("the Library card's awning", () => {
    it("gives every card an awning in its own hue, hidden from assistive tech", () => {
      act(() => render(h(CatalogGrid, { entries: [entry("Agent"), entry("Browser")], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), env.root));
      const cards = [...env.root.querySelectorAll<HTMLElement>(".lib-card")];
      expect(cards).toHaveLength(2);
      for (const [i, c] of cards.entries()) {
        expect(c.querySelector(".lib-aw")?.getAttribute("aria-hidden")).toBe("true");
        expect(c.style.getPropertyValue("--h")).toBe(String(appHue(["dev.test.agent", "dev.test.browser"][i]!)));
      }
    });

    it("keeps an app's hue stable and inside the colour wheel", () => {
      expect(appHue("dev.test.agent")).toBe(appHue("dev.test.agent"));
      for (const id of ["a", "dev.mini.notes", "com.halcyon.focus", ""]) expect(appHue(id)).toBeGreaterThanOrEqual(0), expect(appHue(id)).toBeLessThan(360);
    });

    it("shapes the card and its awning from named properties", () => {
      const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
      expect(css).toMatch(/\.lib-grid \.lib-card\s*\{[^}]*padding:\s*var\(--lb-pad-top\) var\(--lb-pad-x\) var\(--sp-25\)/);
      expect(css).toMatch(/border-radius:\s*var\(--c-card-r, var\(--r-md\) var\(--r-md\) var\(--r-lg\) var\(--r-lg\)\)/);
      expect(css).toMatch(/--lb-aw-height:\s*16px/);
      // Whole stripes only, an odd number of them, so both corners end in the same colour.
      expect(css).toMatch(/--lb-aw-stripe:\s*calc\(100% \/ \d*[13579]\)/);
      expect(css).toMatch(/repeating-linear-gradient\(90deg/);
    });
  });

  describe("the Library card name", () => {
    it("gets a card wide enough for the icon, the name and the Install button, and wraps to two lines before it is cut", () => {
      const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
      const min = Number(/--lb-card-min:\s*(\d+)px/.exec(css)?.[1]);
      expect(min).toBeGreaterThanOrEqual(200);
      expect(css).toMatch(/\.lib-grid\[role="list"\]\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, var\(--lb-card-min\)\), 1fr\)\)/);
      expect(css).toMatch(/\.lib-grid \.lib-open\s*\{[^}]*white-space:\s*normal/);
      // WebKit ignores a clamp on a <button>, so it sits on the span inside it.
      expect(css).toMatch(/\.lib-grid \.lib-open-t\s*\{[^}]*-webkit-line-clamp:\s*2/);
    });
  });

  describe("the Library section tabs", () => {
    it("underline the selected tab in the accent colour at weight 600, as the vision's .lb-t does, only inside the Library bar", () => {
      const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
      expect(css).toMatch(/\.lib-bar \.mini-tabs \.bar\s*\{\s*background:\s*var\(--accent\)/);
      expect(css).toMatch(/\.lib-bar \.mini-tabs > button\[aria-selected="true"\]\s*\{\s*font-weight:\s*var\(--fw-semibold\)/);
      const src = readFileSync(`${process.cwd()}/src/pages/library/index.tsx`, "utf8");
      expect(src).toMatch(/<div class="lib-bar"[^>]*>\s*<Tabs<LibTab>/);
    });
  });

  describe("the Installed tab notes", () => {
    it("wrap the rolled-back and turned-off lines inside the App column instead of cutting them off at the kit table's nowrap cell", () => {
      const src = readFileSync(`${process.cwd()}/src/pages/library/index.tsx`, "utf8");
      expect(src).toMatch(/data-installed-note style=\{\{[^}]*whiteSpace: "normal"/);
      expect(src).toMatch(/data-installed-off style=\{\{[^}]*whiteSpace: "normal"/);
    });
  });
});

describe("Library · street", () => {
  beforeEach(() => localStorage.clear());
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

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    labStreet.value = false;
  });

  /** The value, or a failed test naming what was missing. */
  function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const button = (label: string, within: ParentNode = document.body) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  const shops = () => [...env.root.querySelectorAll<HTMLButtonElement>(".st-shop")];
  const shop = (name: string) => must(shops().find((b) => b.querySelector(".st-name")?.textContent === name), name);
  const nth = (i: number) => must(shops()[i], `shop ${i}`);
  const door = () => must(env.root.querySelector<HTMLElement>(".st-door"), "door");
  const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

  describe("the street on its own", () => {
    const mount = (props: Partial<Parameters<typeof StreetView>[0]> = {}) => {
      const calls = { get: vi.fn(), update: vi.fn(), details: vi.fn(), settings: vi.fn() };
      act(() => render(h(StreetView, { entries: ENTRIES, tree: TREE, onGet: calls.get, onUpdate: calls.update, onDetails: calls.details, onSettings: calls.settings, ...props }), env.root));
      return calls;
    };

    it("puts the approved apps on the high street with plaques, and the rest in their makers' lanes", () => {
      mount();
      expect(env.root.querySelector(".st-title")?.textContent).toBe("Halcyon Works high street");
      const high = [...env.root.querySelectorAll(".st-high .st-name")].map((n) => n.textContent);
      expect(high).toEqual(["Focus", "Team board"]);
      expect([...env.root.querySelectorAll(".st-high .st-plaque")].map((p) => p.textContent)).toEqual(["Approved by Halcyon Works", "Approved by Halcyon Works"]);
      expect([...env.root.querySelectorAll(".st-lane-name")].map((n) => n.textContent)).toEqual(["Gradient Co", "Lumen Labs"]);
      expect(env.root.querySelectorAll(".st-lane .st-plaque")).toHaveLength(0);
      // Each lane is named by its maker's sign, for a screen reader too.
      for (const lane of env.root.querySelectorAll(".st-lane")) expect(document.getElementById(lane.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(lane.querySelector(".st-lane-name")?.textContent);
      expect(shop("Focus").querySelector(".st-lamp")?.textContent).toBe("You have this");
      for (const aw of env.root.querySelectorAll(".st-aw, .st-road")) expect(aw.getAttribute("aria-hidden")).toBe("true");
    });

    it("boards up a blocked shop, and its door says why and offers no Install", () => {
      const calls = mount();
      const pie = shop("Pie-O-Matic");
      expect(pie.dataset.state).toBe("boarded");
      expect(pie.querySelector(".st-maker")?.textContent).toBe("Boarded up");
      act(() => pie.click());
      const d = door();
      expect(d.querySelector("[role=status]")?.textContent).toContain("Version 1.0.0 was blocked by your portal’s operator");
      expect(d.querySelector("[role=status]")?.textContent).toContain("ask your admin");
      expect(button("Install…", d)).toBeUndefined();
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
      expect(env.root.querySelector(".st-door")).toBeNull();
      expect(shop("Team board").getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(shop("Team board"));
    });

    it("keeps the walked-to shop as the tab stop across a catalogue refresh", async () => {
      const fakeListing = (name: string) => entry({ name, source: "local", publisher: "Fictional maker", scopeKind: "public", scopeId: undefined });
      const before = [fakeListing("Braid"), fakeListing("Dune"), fakeListing("Forge")];
      const callbacks = { onGet: vi.fn(), onUpdate: vi.fn(), onDetails: vi.fn(), onSettings: vi.fn() };
      const fetchGuard = vi.spyOn(globalThis, "fetch");
      const showStreet = (entries: RichEntry[]) => act(() => render(h(StreetView, { entries, tree: undefined, ...callbacks }), env.root));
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
        expect(env.root.querySelector(".st-door")).toBeNull();
        expect(document.activeElement).toBe(shop("Dune"));
        expect(stopNames()).toEqual(["Dune"]);
        for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
        expect(fetchGuard).not.toHaveBeenCalled();
      } finally {
        fetchGuard.mockRestore();
      }
    });

    it("adds only through the Library's own Install", () => {
      const calls = mount();
      act(() => shop("Team board").click());
      act(() => must(button("Install…", door())).click());
      expect(calls.get).toHaveBeenCalledWith(ENTRIES[0]);
      expect(calls.get).toHaveBeenCalledTimes(1);
    });

    it("says plainly when a listing doesn't say what it can touch", () => {
      mount();
      act(() => shop("Terminal Buddy").click());
      expect(env.root.querySelector(".st-door")?.textContent).toContain("The listing doesn’t say. Its permissions are listed in the install review before anything is allowed.");
    });
  });

  describe("Library › Apps with the street", () => {
    const show = async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ENTRIES, uncheckedUpdates: [] } as never);
      vi.spyOn(api, "contexts").mockResolvedValue(TREE as never);
      const install = vi.spyOn(api, "install");
      await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      return install;
    };

    it("is the usual grid with the lab off", async () => {
      await show();
      expect(env.root.querySelector(".lib-grid")).not.toBeNull();
      expect(env.root.querySelector(".street")).toBeNull();
      expect(button("Walk the street")).toBeUndefined();
    });

    it("with the lab on, walks the street first, and Plain list is one press away and remembered", async () => {
      labStreet.value = true;
      await show();
      expect(env.root.querySelector(".street")).not.toBeNull();
      expect(button("Walk the street")?.getAttribute("aria-pressed")).toBe("true");
      act(() => must(button("Plain list")).click());
      expect(env.root.querySelector(".street")).toBeNull();
      expect(env.root.querySelector(".lib-grid")).not.toBeNull();
      expect(localStorage.getItem(STREET_VIEW_KEY)).toBe("list");
      act(() => render(null, env.root));
      await show();
      expect(env.root.querySelector(".lib-grid")).not.toBeNull();
      expect(button("Plain list")?.getAttribute("aria-pressed")).toBe("true");
    });

    it("Install opens the usual install review and installs nothing by itself", async () => {
      labStreet.value = true;
      const install = await show();
      act(() => shop("Team board").click());
      act(() => must(button("Install…", door())).click());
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
});

describe("Library · street hardening", () => {
  let n = 0;
  const entry = (o: Partial<RichEntry> & { name: string }): RichEntry => ({
    packageId: `dev.test.app${n++}`, version: "1.0.0", publisher: "Acme", description: "d", category: "productivity",
    scopeKind: "public", scopeId: undefined, availability: "available", installed: false, updateAvailable: false, source: "portal:p", ...o,
  } as RichEntry);

  beforeEach(() => { vi.stubGlobal("fetch", async () => new Response("", { status: 404 })); });

  const mount = (entries: RichEntry[]) => act(() => render(h(StreetView, { entries, tree: undefined, onGet: () => {}, onUpdate: () => {}, onDetails: () => {}, onSettings: () => {} }), env.root));

  describe("untrusted names on the street", () => {
    it("clip keeps short text and ends long text with an ellipsis, by whole characters", () => {
      expect(clip("Focus")).toBe("Focus");
      expect(clip("x".repeat(200))).toHaveLength(60);
      expect(clip("😀".repeat(100)).endsWith("…")).toBe(true);
      expect([...clip("😀".repeat(100))]).toHaveLength(60);
    });

    it("shows markup in a name, maker or version as text, capped, and no element is made from it", () => {
      const evil = `<img src=x onerror=alert(1)>${"A".repeat(300)}`;
      mount([entry({ name: evil, publisher: evil, installed: true, blocked: { version: evil, blockedAt: 1 } })]);
      expect(env.root.querySelector("img")).toBeNull();
      const name = env.root.querySelector(".st-name")?.textContent ?? "";
      expect(name.startsWith("<img src=x")).toBe(true);
      expect([...name].length).toBeLessThanOrEqual(60);
      act(() => (env.root.querySelector(".st-shop") as HTMLButtonElement).click());
      expect(env.root.querySelector(".st-door img")).toBeNull();
      expect((env.root.querySelector(".st-door-name")?.textContent ?? "").length).toBeLessThan(200);
      expect((env.root.querySelector("[role=status]")?.textContent ?? "").length).toBeLessThan(400);
    });

    it("caps an organisation name in a plaque, and gives no plaque to an app that is not from a portal", () => {
      const tree = { local: [], active: { kind: "workspace", id: "local" }, accounts: [{ id: "p", portalUrl: "https://p", user: { id: "u", email: "e", name: "n" }, orgs: [{ id: "o", name: "O".repeat(300), role: "member", workspaces: [] }] }] } as never;
      const s = buildStreet([entry({ name: "A", scopeKind: "org", scopeId: "o" }), entry({ name: "B", source: "local", scopeKind: "org", scopeId: "o" })], tree);
      expect(s.high.map((x) => x.name)).toEqual(["A"]);
      expect([...(s.high[0].plaque ?? "")].length).toBeLessThan(90);
      expect(s.lanes.flatMap((l) => l.shops).find((x) => x.name === "B")?.plaque).toBeUndefined();
    });
  });

  describe("walking the street right to left", () => {
    it("step flips Left and Right only when asked, and never Up and Down", () => {
      expect(step(1, 4, "ArrowLeft", true)).toBe(2);
      expect(step(1, 4, "ArrowRight", true)).toBe(0);
      expect(step(1, 4, "ArrowRight")).toBe(2);
      expect(step(1, 4, "ArrowDown", true)).toBe(2);
    });

    it("ArrowLeft walks to the next shop in a dir=rtl page", () => {
      env.root.setAttribute("dir", "rtl");
      mount([entry({ name: "One" }), entry({ name: "Two" })]);
      const shops = [...env.root.querySelectorAll<HTMLButtonElement>(".st-shop")];
      shops[0].focus();
      act(() => { shops[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(shops[1]);
    });
  });
});
