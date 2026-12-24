// @vitest-environment happy-dom
// The same plain capability summary on every Library surface that lists permissions: the catalogue card ("Access: …"),
// the app's detail sheet and its settings page. The install review's package fingerprint comes from the host's review.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import type { CapabilityRequest } from "@mini/types";
import { act } from "preact/test-utils";
import { CatalogGrid } from "../library";
import { AppDetail } from "../library/AppDetail";
import { AppSettings } from "../library/AppSettings";
import { askedCapabilities, canSummary, homepageOf, type RichEntry } from "../library/logic";
import { api, normalizeReview } from "../../api/client";
import { apps } from "../../state";

const CAPS = [{ id: "storage.kv" }, { id: "notify" }, { id: "host.pty", reason: "Run your build" }, { id: "net.fetch" }, { id: "vault" }] as CapabilityRequest[];

const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: "dev.test.term", version: "1.3.0", name: "Terminal Buddy", publisher: "Lantern Tools", description: "A terminal helper", category: "developer",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "portal").mockImplementation((async () => []) as typeof api.portal);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const q = (s: string) => document.body.querySelector<HTMLElement>(s);

describe("canSummary", () => {
  it("names the first three things it asks for, the ones that reach beyond the app first", () => {
    expect(canSummary({ capabilities: CAPS })).toBe("Access: terminal, network, vault and\u00a02\u00a0more");
  });
  it("lists everything when three or fewer, without a count", () => {
    expect(canSummary({ capabilities: [{ id: "storage.kv" }, { id: "host.pty" }] })).toBe("Access: terminal and its own storage");
  });
  it("reads the host's catalogue shape, where the asks sit inside the manifest", () => {
    expect(canSummary({ manifest: { capabilities: [{ id: "host.pty" }, { id: 7 }, null] } })).toBe("Access: terminal");
    expect(askedCapabilities({ manifest: { capabilities: "nope" } })).toBeUndefined();
  });
  it("keeps names' capitals and cuts a title at its comma, so the list and its count stay readable", () => {
    expect(canSummary({ capabilities: [{ id: "storage.person" }, { id: "portal.api" }, { id: "model" }] })).toBe("Access: your own data, Portal and AI models");
  });
  it("says nothing when the entry lists no permissions, rather than claiming there are none", () => {
    expect(canSummary({})).toBeUndefined();
    expect(canSummary({ capabilities: [] })).toBeUndefined();
  });
});

describe("the catalogue card", () => {
  it("shows the line under the summary only for an entry that lists permissions", () => {
    act(() => render(h(CatalogGrid, { entries: [entry({ capabilities: CAPS }), entry({ packageId: "dev.test.bare", name: "Bare" })], tree: undefined, onOpen() {}, onGet() {}, onUpdate() {} }), root));
    const lines = [...document.body.querySelectorAll('[data-testid="lib-can"]')];
    expect(lines.map((l) => l.textContent)).toEqual(["Access: terminal, network, vault and\u00a02\u00a0more"]);
  });
});

describe("the detail sheet", () => {
  it("puts the summary above the permission list, from a manifest's asks too", async () => {
    act(() => render(h(AppDetail, { entry: entry({ manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }] } } as never), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), root));
    await tick();
    expect(q('[data-testid="capability-summary"]')?.textContent).toBe("Asks to use its own storage, terminal.");
  });
});

describe("where the app comes from", () => {
  it("is said in words on the detail sheet, for a bundled and a portal listing", async () => {
    for (const [source, text] of [["local", "Mini's built-in catalogue"], ["portal:acct_1", "your organisation's portal"]] as const) {
      act(() => render(h(AppDetail, { entry: entry({ source }), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), root));
      await tick();
      expect(document.body.textContent).toContain(`From${text}`);
    }
  });
});

describe("the settings page", () => {
  it("summarises what the app declares", async () => {
    const app = {
      id: "dev.fixture.term", version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "x", installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
      manifest: { id: "dev.fixture.term", name: "Fixture", version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [{ id: "storage.kv" }, { id: "notify" }] },
    } as unknown as Awaited<ReturnType<typeof api.app>>;
    vi.spyOn(api, "app").mockResolvedValue(app);
    await act(async () => { render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), root); });
    await vi.waitFor(() => expect(q('[data-testid="capability-summary"]')).not.toBeNull());
    expect(q('[data-testid="capability-summary"]')?.textContent).toBe("Asks to use its own storage, notifications. It does not ask for network access, a terminal or programs.");
    expect(document.body.textContent).toContain("Comes from" + "Mini's built-in catalogue");
  });
});

describe("the settings page's order", () => {
  it("starts with what a person can change and what the app can reach; its widgets and what it is made of come last", async () => {
    const app = {
      id: "dev.fixture.order", version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "x", installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
      manifest: { id: "dev.fixture.order", name: "Fixture", version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [{ id: "main", title: "Main", slots: ["main"] }], capabilities: [{ id: "notify" }],
        widgets: [{ id: "recent", title: "Recent" }], settings: [{ key: "sort", title: "Sort", type: "boolean", default: false }] },
    } as unknown as Awaited<ReturnType<typeof api.app>>;
    vi.spyOn(api, "app").mockResolvedValue(app);
    await act(async () => { render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), root); });
    await vi.waitFor(() => expect(q('[data-app-section="settings"]')).not.toBeNull());
    const order = [...document.body.querySelectorAll('[data-app-section], [data-testid="inside-app"], [data-more="actions"]')].map((e) => e.getAttribute("data-app-section") ?? e.getAttribute("data-testid") ?? "technical");
    expect(order.filter((x) => x !== "surfaces")).toEqual(["settings", "granted", "updates", "widgets", "inside-app", "technical", "data"]);
  });
});

describe("normalizeReview", () => {
  it("keeps the host's package fingerprint, and drops anything that is not a SHA-256", () => {
    const sha = "AB".repeat(32);
    expect(normalizeReview({ id: "r1", appId: "a", sha256: sha }).sha256).toBe(sha.toLowerCase());
    expect(normalizeReview({ id: "r1", appId: "a", sha256: "short" }).sha256).toBeUndefined();
    expect(normalizeReview({ id: "r1", appId: "a" }).sha256).toBeUndefined();
  });
});

describe("the publisher's website", () => {
  it("is an ordinary web address or nothing", () => {
    expect(homepageOf({ listing: { homepage: "https://lantern.example/term" } })).toBe("https://lantern.example/term");
    expect(homepageOf({ listing: { homepage: "javascript:alert(1)" } })).toBeUndefined();
    expect(homepageOf({ listing: { homepage: "file:///etc/passwd" } })).toBeUndefined();
    expect(homepageOf({ listing: { homepage: "not a url" } })).toBeUndefined();
    expect(homepageOf({ listing: null })).toBeUndefined();
  });
  it("is a link on the detail sheet only when the listing has a safe one", async () => {
    const open = async (homepage: string) => {
      act(() => render(null, root));
      act(() => render(h(AppDetail, { entry: entry({ listing: { homepage } }), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), root));
      await tick();
    };
    await open("https://lantern.example/term");
    const link = q('[data-testid="listing-homepage"]') as HTMLAnchorElement | null;
    expect(link?.getAttribute("href")).toBe("https://lantern.example/term");
    expect(link?.rel).toContain("noopener");
    expect(link?.textContent).toBe("lantern.example");
    await open("javascript:alert(1)");
    expect(q('[data-testid="listing-homepage"]')).toBeNull();
  });
});
