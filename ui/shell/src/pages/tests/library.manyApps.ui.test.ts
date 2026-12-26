// @vitest-environment happy-dom
// Library with a long catalogue: browse by what an app is for, with the kinds one press away; what you do not have
// yet comes first, with what is new marked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { LibraryPage } from "../library";
import type { RichEntry } from "../library/logic";
import { sortInstalled } from "../library/catalogSort";
import { apps } from "../../state";
import { api } from "../../api/client";

const entry = (id: string, name: string, o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: id, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);
const own = (id: string, name: string, o: Partial<RichEntry> = {}) => entry(`dev.mini.${id}`, name, o);
const MANY: RichEntry[] = [
  own("notes", "Notes"), own("files", "Files"), own("bills", "Bills"), own("spending", "Spending"), own("trips", "Trips"), own("habits", "Habits"),
  own("terminal", "Terminal"), own("editor", "Editor"), own("agent", "Agent"), own("voice", "Voice"),
  own("theme-dusk", "Dusk", { kind: "pack", manifest: { pack: { type: "theme" } } } as never), entry("com.acme.sync", "Sync", { kind: "service" }),
];

let root: HTMLElement;
let previous: typeof apps.value;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear(); previous = apps.peek();
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = previous; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const show = async (entries: RichEntry[], tab = "apps", navigate = vi.fn()) => {
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries, uncheckedUpdates: [] } as never);
  await act(async () => render(h(LibraryPage, { params: { tab }, navigate, openApp: vi.fn(), toast: vi.fn() }), root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const names = () => [...root.querySelectorAll(".lib-open-t")].map((n) => n.textContent);
const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".kind-chip")];
const press = (text: string) => act(() => { must(chips().find((b) => b.textContent?.startsWith(text)), text).click(); });
const pressed = () => chips().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);

describe("browse by what an app is for", () => {
  it("offers home, money, work and building, each with its count, and shows only those apps", async () => {
    await show(MANY);
    expect(chips().map((c) => c.textContent)).toEqual(["All 12", "Home and life 5", "Money 2", "Work 3", "Building 2", "Agent and Mini 2", "More kinds"]);
    press("Money");
    expect(names()).toEqual(["Bills", "Spending"]);
    expect(pressed()).toEqual(["Money 2"]);
    expect(root.querySelector('[data-testid="lib-count"]')?.textContent).toBe("2 of 12 apps");
    press("All");
    expect(names()).toHaveLength(12);
  });

  it("keeps the kinds one press away, and holds one choice at a time", async () => {
    await show(MANY);
    press("Building");
    press("More kinds");
    expect(chips().map((c) => c.textContent).slice(6)).toEqual(["Services 1", "Packs 1", "Themes 1", "Fewer kinds"]);
    press("Services");
    expect(names()).toEqual(["Sync"]);
    expect(pressed()).toEqual(["Services 1"]);
    press("Money");
    expect(pressed()).toEqual(["Money 2"]);
  });

  it("Clear filters lets go of it when a search finds nothing there", async () => {
    await show(MANY);
    press("Money");
    const input = must(root.querySelector<HTMLInputElement>(".lib-search input"));
    act(() => { input.value = "zebra"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Clear filters")).click(); });
    expect(pressed()).toEqual(["All 12"]);
    expect(names()).toHaveLength(12);
  });

  it("a short catalogue is not divided", async () => {
    await show(MANY.slice(0, 5));
    expect(chips()).toHaveLength(0);
  });
});

describe("what you do not have yet", () => {
  const heads = () => [...root.querySelectorAll(".lib-shared > h3")].map((h3) => h3.textContent);
  const have = [own("notes", "Notes", { installed: true }), own("bills", "Bills"), own("agent", "Agent", { installed: true }), own("trips", "Trips")];

  it("comes first, and the apps you have follow, each under its heading", async () => {
    await show(have);
    expect(heads()).toEqual(["Apps you can add", "Apps you have"]);
    expect(names()).toEqual(["Bills", "Trips", "Notes", "Agent"]);
  });

  it("is one list in another order, in a search, and when there is only one kind of the two", async () => {
    localStorage.setItem("mini.library.sort", "name");
    await show(have);
    expect(heads()).toEqual([]);
    expect(names()).toEqual(["Agent", "Bills", "Notes", "Trips"]);
    act(() => render(null, root));
    localStorage.clear();
    await show(have.filter((e) => !e.installed));
    expect(heads()).toEqual([]);
  });

  it("marks what came since the last look, on top, until it is added", async () => {
    await show(have);
    expect(root.querySelector(".lib-new")).toBeNull();
    act(() => render(null, root));
    await show([...have, own("chores", "Chores")]);
    expect(names().slice(0, 3)).toEqual(["Chores", "Bills", "Trips"]);
    expect([...root.querySelectorAll(".lib-new")].map((n) => n.closest(".lib-card")?.querySelector(".lib-open-t")?.textContent)).toEqual(["Chores"]);
    act(() => render(null, root));
    await show([...have, own("chores", "Chores", { installed: true })]);
    expect(root.querySelector(".lib-new")).toBeNull();
  });
});

describe("a search by need", () => {
  const search = (v: string) => { const i = must(root.querySelector<HTMLInputElement>(".lib-search input")); act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

  it("finds an app by what it helps with, best first, and the card says why", async () => {
    await show([entry("com.acme.log", "Log", { manifest: { actions: [{ title: "See the rent" }] } } as never), ...MANY]);
    search("rent");
    expect(names()).toEqual(["Bills", "Log"]);
    expect([...root.querySelectorAll(".lib-why")].map((w) => w.textContent)).toEqual(["Helps with rent. ", "Can do: See the rent. "]);
    expect(root.querySelector(".lib-why mark")?.textContent).toBe("rent");
    search("bills");
    expect(root.querySelector(".lib-why")).toBeNull();
  });
});

describe("Installed with many apps", () => {
  const app = (name: string, o: Partial<InstalledApp> = {}) => ({ id: `dev.test.${name.toLowerCase()}`, source: "local", enabled: true, scope: { kind: "user" }, version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/x", required: false,
    manifest: { schema: "mini.app/v1", id: `dev.test.${name.toLowerCase()}`, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "t", name: "Test" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] }, ...o }) as unknown as InstalledApp;
  const rows = () => [...root.querySelectorAll("tbody [data-app-row] b")].map((b) => b.textContent);
  const button = (label: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  it("lists by name, or by what was opened last, and remembers it", async () => {
    apps.value = ["Timer", "Notes", "Bills"].map((n) => app(n)) as never;
    await show([], "installed");
    expect(rows()).toEqual(["Bills", "Notes", "Timer"]);
    const sel = must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort installed apps"]'));
    act(() => { sel.value = "recent"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(localStorage.getItem("mini.library.installedSort")).toBe("recent");
    const of = (...names: string[]) => names.map((n) => ({ app: app(n) }));
    expect(sortInstalled(of("Timer", "Notes", "Bills", "Atlas"), "recent", ["dev.test.notes"], new Map([["dev.test.timer", 4]])).map((r) => r.app.manifest.name)).toEqual(["Notes", "Timer", "Atlas", "Bills"]);
  });

  it("opens an app from its row, not one that is off, and Uninstall… asks first", async () => {
    apps.value = [app("Notes"), app("Bills", { enabled: false }), app("Timer", { required: true })] as never;
    const navigate = vi.fn();
    await show([], "installed", navigate);
    expect(button("Open Notes")).not.toBeNull();
    expect(button("Open Bills")).toBeNull();
    act(() => { must(button("Open Notes")).click(); });
    expect(navigate).not.toHaveBeenCalled(); // the row's own press, its settings, did not follow
    act(() => { must(button("More for Bills")).click(); });
    const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items().map((i) => i.textContent)).toEqual(["Settings", "Add to a collection…", "Uninstall…"]);
    act(() => { must(items()[2]).click(); });
    expect(navigate).toHaveBeenCalledWith("library", expect.objectContaining({ appId: "dev.test.bills", ask: "uninstall" }));
    act(() => { must(button("More for Timer")).click(); });
    expect(items().map((i) => i.textContent)).toEqual(["Settings", "Add to a collection…"]);
  });
});

describe("the details sheet", () => {
  it("starts with what the app does, and keeps counts under Technical details", async () => {
    await show([own("bills", "Bills", { manifest: { views: [{ id: "a", title: "Bills" }], actions: [{ id: "x", title: "Add a bill" }, { id: "y", title: "See one bill" }], capabilities: [] } } as never), own("notes", "Notes")]);
    act(() => { must(root.querySelector<HTMLButtonElement>(".lib-open")).click(); });
    const sheet = must(document.body.querySelector('[role="dialog"]'));
    expect(must(sheet.querySelector(".lib-lead")).textContent).toBe("Bills does one thingHelps with rent, subscriptions, electricity, insurance");
    const inside = must(sheet.querySelector('[data-testid="inside-app"]'));
    expect(inside.closest("details")?.querySelector("summary")?.textContent).toBe("Technical details");
    expect(inside.closest("details")?.open).toBe(false);
    expect(inside.textContent).toContain("2 things it can do when you or an agent ask");
  });
});
