// @vitest-environment happy-dom
// The Library's catalogue grid with no mouse (NU7): Tab reaches it once, the arrows move through the cards in two
// dimensions as they are laid out, Enter or Space opens a card's details, and a card's own Install or Update button is the next
// Tab stop of that card only.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry, ContextsTree, InstalledApp } from "@mini/types";
import { CatalogGrid, LibraryPage } from "../library";
import { api, HostError } from "../../api/client";
import { apps, catalogVersion, refreshApps } from "../../state";
import { contexts, loadContext } from "../../state/store";
import { recentUpdates, updateFailures, updateOffers } from "../../state/updates";
import { entryByline, type RichEntry } from "../library/logic";
import { contextKey, mergeSave, SAVED_KEY, writeSaved } from "../library/savedCatalog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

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
  root = document.createElement("div"); document.body.appendChild(root); calls.length = 0; recentUpdates.value = {};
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
  act(() => { must(document.activeElement).dispatchEvent(ev); });
  return ev;
};
const focused = () => (document.activeElement as HTMLElement).textContent;
const tabStops = () => [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label") ?? b.textContent);
const open = (name: string) => [...root.querySelectorAll<HTMLElement>(".lib-open")].find((b) => b.textContent === name)!;

describe("the Library's catalogue grid", () => {
  it("is a list of cards, each opened by a button that names the app and says it opens its details", () => {
    mount();
    const list = must(root.querySelector('[role="list"]'));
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
    expect(root.textContent).not.toMatch(/blocked by/i);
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
    const get = must(root.querySelector<HTMLButtonElement>('[aria-label="Install Docs"]'));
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
  const show = async (tab: "apps" | "updates" = "updates", toast = vi.fn()) => { await act(async () => render(h(LibraryPage, { params: { tab }, navigate: vi.fn(), openApp: vi.fn(), toast }), root)); };
  const click = async (name: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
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
    const control = () => must(root.querySelector<HTMLSelectElement>(".lib-bar select"));
    const choose = async (id: string) => { await act(async () => {
      control().value = `org:${id}`;
      control().dispatchEvent(new Event("change", { bubbles: true }));
    }); };
    const shown = (offer: RichEntry) => tab === "apps" ? !!open(offer.name)
      : !!root.querySelector(`[data-update-row="${offer.packageId}"]`);

    activate([orgA, orgB]);
    try {
      await show(tab);
      await vi.waitFor(() => expect(shown(first)).toBe(true));
      await choose(orgA.id);
      const query = root.querySelector<HTMLInputElement>('input[aria-label="Search library"]')!;
      await act(async () => { query.value = "plan"; query.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(control().selectedOptions[0]?.textContent).toBe("Scope: Alpha");
      expect(shown(first)).toBe(true);
      expect(shown(second)).toBe(false);
      const readCount = catalogue.mock.calls.length;

      await act(async () => activate([orgB]));
      expect(root.textContent).toContain("Selected organization is unavailable");
      expect(control().getAttribute("aria-label")).toBe("Library scope");
      expect(control().value).toBe(`org:${orgA.id}`);
      expect(control().selectedOptions[0]?.textContent).toBe("Organization unavailable");
      expect(root.textContent).not.toContain(tab === "apps" ? "Nothing matches" : "No updates match");
      expect(shown(first)).toBe(false);
      expect(shown(second)).toBe(false);
      expect(query.value).toBe("plan");

      await choose(orgB.id);
      expect(control().selectedOptions[0]?.textContent).toBe("Scope: Beta");
      expect([...control().options].some(o => o.value === `org:${orgA.id}`)).toBe(false);
      expect(root.textContent).not.toContain("Selected organization is unavailable");
      expect(shown(second)).toBe(true);
      expect(shown(filteredOut)).toBe(false);
      expect(query.value).toBe("plan");
      expect(catalogue).toHaveBeenCalledTimes(readCount);
      expect(install).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } finally {
      await act(async () => { render(null, root); contexts.value = prior; });
    }
  });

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
    expect(root.querySelector('[aria-label="Update Calendar"]')).not.toBeNull();
    await act(async () => { catalogVersion.value += 1; });
    expect(liveReads()).toBe(2);
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t check for updates"));
    expect(root.querySelector('[aria-label="Update Calendar"]')).toBeNull();
    expect(root.textContent).not.toContain("Everything is up to date");
    await click("Try again");
    expect(liveReads()).toBe(3);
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
    const search = must(root.querySelector<HTMLInputElement>('input[aria-label="Search library"]'));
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
    apps.value = [{ id: "dev.test.calendar", version: "1.0.0", enabled: true, source: "local", scope: { kind: "user" }, manifest: { id: "dev.test.calendar", name: "Calendar", version: "1.0.0", views: [], actions: [], capabilities: [] } }] as never;
    await show();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // the page has settled
    const button = must(root.querySelector<HTMLButtonElement>('[data-update-row] button[aria-label="Update Calendar"]'));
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
      await vi.waitFor(() => expect(root.textContent).toContain("Catalogue mirror only"));
      const card = must(root.querySelector('[data-grid-cell]'));
      expect(card.querySelector('[aria-label="Update Browser"]')).toBeNull();
      expect(card.querySelector('button[data-app="dev.mini.browser"]')).toBeNull();
      expect(send).not.toHaveBeenCalled();

      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      await click("Review updates");
      const row = must(root.querySelector('[data-update-row="dev.mini.browser"]'));
      expect(row.textContent).toContain("1.0.0 → 1.1.0");
      expect(row.textContent).toContain("Built-in release notes");
      expect(row.textContent).toContain("+ host.process");
      expect(row.textContent).not.toContain("Mirror notes");
      expect(root.textContent).not.toContain("2.0.0");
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
      expect(root.textContent).toContain("Update to 1.1.0");
      expect(root.textContent).not.toContain("Mirror notes");
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      updateOffers.value = previous;
      updateFailures.value = previousFailures;
    }
  });

  it.each([undefined, "bad checksum"])("does not confirm a built-in Browser offer with checksum %s", async sha256 => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ ...verified, entries: [{ ...builtInBrowser, sha256 }, browserMirror] });
    await show();
    expect(root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
    expect(root.textContent).toContain("Couldn’t verify the built-in Browser update");
    expect(root.textContent).not.toContain("Everything is up to date");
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
      const review = must(root.querySelector<HTMLButtonElement>('button[aria-label="Review Browser"]'));
      await act(async () => { activate("local:fixture-b"); review.click(); });
      await vi.waitFor(() => expect(reply).toBeTypeOf("function"));
      expect(root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
      await act(async () => { reply({ ...verified, entries: [browserMirror] }); });
      expect(root.querySelector('[data-update-row="dev.mini.browser"]')).toBeNull();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await act(async () => { render(null, root); contexts.value = prior; });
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
    const batchButton = () => root.querySelector<HTMLButtonElement>('[data-testid="updates-list"] button.btn.primary');
    const ready = async (e: RichEntry) => {
      await vi.waitFor(() => expect(root.querySelector(`[data-update-row="${e.packageId}"]`)).not.toBeNull());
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
        await act(async () => { finish(completed); await pending; render(null, root); contexts.value = prior; apps.value = priorApps; });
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
          expect(root.querySelector('[data-update-row="dev.test.calendar"]')).not.toBeNull();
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
        await act(async () => { reply(verified); render(null, root); contexts.value = prior; apps.value = priorApps; });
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
      const permissions = () => must(root.querySelector<HTMLInputElement>('input[type="checkbox"]'));
      expect(permissions().checked).toBe(true);
      await act(async () => permissions().click());
      expect(permissions().checked).toBe(false);
      await click("Update without new access");
      expect(confirm).toHaveBeenCalledWith("r1", []);
      expect(root.textContent).toContain("This update offer changed");
      expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Accept and update")?.disabled).toBe(true);
      expect(catalog).toHaveBeenCalledTimes(1);
      await click("Check for updates");
      expect(root.textContent).not.toContain("needs more");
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
    const retry = must([...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check catalogue again"));
    await act(async () => retry.click());
    expect(read).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("Mini could not check the catalogue");
    const installedApp = must([...root.querySelectorAll("tr")].find(row => row.textContent?.includes("Fixture Calendar")));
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
      render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root);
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
    await act(() => render(null, root));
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
      render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root);
    });
    await vi.waitFor(() => expect(root.textContent).toContain(mode === "empty" ? "No apps installed yet" : "Known fixture"));
    const catalogRequests = catalogue.mock.calls.length;
    await act(async () => { running = refreshApps().catch(() => {}); await Promise.resolve(); });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    const duringFailureRead = root.textContent;
    await act(async () => { fail(new HostError(503, { code: "internal", message: "Fixture inventory connection interrupted." })); await running; });

    expect(root.textContent).not.toContain("No apps installed yet");
    expect(root.textContent).toContain("Mini couldn’t check installed apps.");
    expect(duringFailureRead).toContain("Checking installed apps…");
    expect(duringFailureRead).not.toContain("No apps installed yet");
    expect(root.textContent).not.toContain("Mini could not check the catalogue");
    expect(catalogue).toHaveBeenCalledTimes(catalogRequests);
    if (mode === "known rows") expect(root.textContent).toContain("Known fixture");

    const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check installed apps again");
    if (!retry) throw new Error("Missing Installed retry");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    expect(root.textContent).toContain("Checking installed apps…");
    expect(root.textContent).not.toContain("No apps installed yet");
    if (mode === "known rows") expect(root.textContent).toContain("Known fixture");

    const next = mode === "empty" ? [recovered] : [];
    await act(async () => { finish(next); await retrying; });
    await vi.waitFor(() => expect(root.textContent).toContain(mode === "empty" ? "Recovered fixture" : "No apps installed yet"));
    expect(root.textContent).not.toContain("Checking installed apps…");
    expect(root.textContent).not.toContain("Mini couldn’t check installed apps.");
    expect(read.mock.calls.map(([params]) => Object.fromEntries(params!))).toEqual(Array(3).fill({
      workspace: "account-a/ws_fixture", account: "account-a", org: "org_fixture",
    }));
    expect(install).not.toHaveBeenCalled();
    expect(enable).not.toHaveBeenCalled();
  } finally {
    await act(async () => { fail(new Error("Fixture done")); finish([]); await running; await retrying; render(null, root); });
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
      render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root);
      running = refreshApps().catch(() => {});
    });
    await vi.waitFor(() => expect(root.textContent).toContain("Checking installed apps…"));
    const observed = root.querySelector('[role="status"]')?.textContent;
    expect(observed).toContain("Checking installed apps…");
    await act(async () => { await loadContext(true, false, b, pre([app])); });
    expect(root.textContent).toContain("Second account");
    expect(root.textContent).not.toContain("Checking installed apps…");

    await act(async () => { fail(new Error("Earlier account unavailable")); await running; });
    expect(root.textContent).toContain("Second account");
    expect(root.textContent).not.toContain("Mini couldn’t check installed apps.");
    await act(async () => { await loadContext(true, false, a, pre([])); });
    expect(root.textContent).toContain("No apps installed yet");
    expect(root.textContent).not.toContain("Mini couldn’t check installed apps.");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]?.get("account")).toBe("account-a");
  } finally {
    await act(async () => { fail(new Error("Fixture done")); await running; render(null, root); });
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
  const section = root.querySelector('[aria-label="Workspace recommendations"]');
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
      render(h(LibraryPage, { params:{ tab:"apps" }, openApp:vi.fn(), navigate:vi.fn(), toast:vi.fn() }), root);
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
  } finally { await act(() => { render(null, root); contexts.value = previous; }); }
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
      render(h(LibraryPage, { params:{ tab:"apps" }, openApp:vi.fn(), navigate:vi.fn(), toast:vi.fn() }), root);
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
    await act(() => { render(null, root); contexts.value = previous; });
  }
});
