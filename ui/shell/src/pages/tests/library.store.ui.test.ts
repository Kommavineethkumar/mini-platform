// @vitest-environment happy-dom
// Consolidated Library UI suite (find apps, grow, incoming review, libhealth, libreview, libstore, local build, publish, publish choose, review cells) using libraryHarness.
import { HostError, api, type InstallReview, type ShellApp } from "../../api/client";
import { UpdateButton } from "../../frame/UpdateButton";
import type { AppEntry } from "../../state/appList";
import { GROW_KEY, type GrowTile } from "../../state/grow";
import { __resetGrowForTests, wireGrow } from "../../state/growStore";
import { labGrow, labLibRollBack, labTouch, resetLabsForTest } from "../../state/labs";
import { probation, resetProbationForTest } from "../../state/probation";
import { emptyLayout } from "../../state/layout";
import { activeContext, apps, contexts, layout, toasts } from "../../state/store";
import { noteUpdated, recentUpdates, updateFailures, updateOffers, updateReview, updatingApps } from "../../state/updates";
import { UPDATED_FOR_MS, offerFromEntry, updateStatus, type UpdateOffer } from "../../state/updatesModel";
import { usageInfo } from "../../state/usage";
import { CatalogGrid, LibraryPage } from "../library";
import { AppDetail } from "../library/AppDetail";
import { AppSettings } from "../library/AppSettings";
import { CatalogSources, CatalogSourcesDialog } from "../library/CatalogSources";
import { Garden, gardenOrder } from "../library/Garden";
import { INSTALLING_AFTER_MS, InstallFlow, LOCAL_BUILD, LocalDoneDialog, ReviewDialog, touchLines } from "../library/InstallFlow";
import { LIBRARY_MENU, LibraryMenu } from "../library/LibraryMenu";
import { MyListings } from "../library/MyListings";
import { ProbationNotes } from "../library/ProbationNotes";
import { PublishDialog } from "../library/PublishDialog";
import { UpdateStatus } from "../library/UpdateStatus";
import { UpdatesList } from "../library/UpdatesList";
import { elsewhereHeading } from "../library/incomingWords";
import { reviewLines, type RichEntry } from "../library/logic";
import { listingCounts, myListingRows } from "../library/publish";
import { MAX_RECENT_PACKAGES, RECENT_PACKAGES_KEY, recentPackages, rememberPackage } from "../library/recentPackages";
import { reviewCells } from "../library/reviewCells";
import { contextKey, sourceRows, type SourceRow, type WithSaved } from "../library/savedCatalog";
import { closeAllPopups } from "@mini/kit";
import type { CatalogEntry, InstalledApp } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryEnv, must, flush } from "./library.fixture";

const env = useLibraryEnv();
describe("Library · find apps", () => {
  const entry = (name: string, o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  } as RichEntry);
  const ENTRIES = [entry("Notes"), entry("Calendar"), entry("Timer"), entry("Weather")];

  beforeEach(() => {
    layout.value = emptyLayout();
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  });

  const show = async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ENTRIES, uncheckedUpdates: [] } as never);
    await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const search = () => env.root.querySelector<HTMLInputElement>(".lib-search input")!;
  const type = (v: string) => act(() => { const i = search(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
  const names = () => [...env.root.querySelectorAll(".lib-open-t")].map((n) => n.textContent);
  const key = (el: EventTarget, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

  describe("the pill search", () => {
    it("jumps to the search box on /, but not while typing elsewhere", async () => {
      await show();
      expect(env.root.querySelector(".lib-search-key")?.textContent).toBe("/");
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
      const x = env.root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!;
      expect(x).not.toBeNull();
      act(() => { x.click(); });
      expect(search().value).toBe("");
      expect(names()).toHaveLength(4);
      expect(document.activeElement).toBe(search());
      type("wea");
      expect(names()).toEqual(["Weather"]);
      key(search(), "Escape");
      expect(search().value).toBe("");
      expect(env.root.querySelector('button[aria-label="Clear search"]')).toBeNull();
    });
  });

  describe("from the search box to an app, by keyboard", () => {
    it("goes to the first result with the down arrow, and opens it with Enter", async () => {
      await show();
      type("tim");
      key(search(), "ArrowDown");
      expect(document.activeElement?.textContent).toBe("Timer");
      search().focus();
      key(search(), "Enter");
      await flush();
      expect(env.root.textContent + document.body.textContent!).toContain("Timer does one thing");
      expect(JSON.parse(localStorage.getItem("mini.library.recentViewed") ?? "[]")).toHaveLength(1);
    });
    it("opens nothing with Enter in an empty box", async () => {
      await show();
      search().focus();
      key(search(), "Enter");
      expect(localStorage.getItem("mini.library.recentViewed")).toBeNull();
      expect(document.activeElement).toBe(search());
    });
  });

  describe("back after opening an app", () => {
    const leave = () => act(() => render(null, env.root));
    const again = async (params: Record<string, unknown> = {}) => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ENTRIES, uncheckedUpdates: [] } as never);
      await act(async () => render(h(LibraryPage, { params, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
      await flush();
    };
    it("shows the same search again, and starts afresh for a link that names a place", async () => {
      await again();
      type("tim");
      leave();
      await again();
      expect(search().value).toBe("tim");
      expect(names()).toEqual(["Timer"]);
      leave();
      await again({ tab: "apps" });
      expect(search().value).toBe("");
      expect(names()).toHaveLength(4);
    });
    it("searches for the words it was opened with", async () => {
      await again({ q: "weather" });
      expect(names()).toEqual(["Weather"]);
    });
  });

  describe("how many, and in what order", () => {
    it("says how many apps show, and out of how many while searching", async () => {
      await show();
      const count = () => env.root.querySelector('[data-testid="lib-count"]')?.textContent;
      expect(count()).toBe("4 apps");
      type("tim");
      expect(count()).toBe("1 of 4 apps");
    });

    it("sorts by name when asked, and remembers it on this device", async () => {
      await show();
      expect(names()).toEqual(["Notes", "Calendar", "Timer", "Weather"]);
      const sel = env.root.querySelector<HTMLSelectElement>('select[aria-label="Sort apps"]')!;
      act(() => { sel.value = "name"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(names()).toEqual(["Calendar", "Notes", "Timer", "Weather"]);
      expect(localStorage.getItem("mini.library.sort")).toBe("name");
    });

    it("shows one app to a line when asked, keeps the same apps and keys, and goes back to cards", async () => {
      await show();
      const before = names();
      const press = (label: string) => act(() => { env.root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click(); });
      press("Show as a list");
      expect(env.root.querySelector('.lib-grid[role="list"]')?.classList.contains("is-list")).toBe(true);
      expect(names()).toEqual(before);
      expect(env.root.querySelectorAll('.lib-open[tabindex="0"]')).toHaveLength(1);
      expect(localStorage.getItem("mini.library.view")).toBe("list");
      press("Show as cards");
      expect(env.root.querySelector(".is-list")).toBeNull();
    });
  });

  describe("nothing found", () => {
    it("names the search and offers one step: clear it", async () => {
      await show();
      type("zzz");
      expect(env.root.textContent).toContain("No apps match “zzz”");
      const clear = [...env.root.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!;
      expect(clear).toBeDefined();
      act(() => { clear.click(); });
      expect(names()).toHaveLength(4);
      expect(document.activeElement).toBe(search());
    });
  });

  describe("nothing found, with the Builder here", () => {
    it("offers to make the app, and hands the Builder the words that were typed", async () => {
      apps.value = [{ id: "dev.mini.builder", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.mini.builder", name: "Builder", version: "1.0.0", capabilities: [], actions: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"], default: "pane" }] } } as never];
      await show();
      type("translate menu");
      const make = [...env.root.querySelectorAll("button")].find((b) => b.textContent === "Make an app for this")!;
      expect(make).toBeDefined();
      act(() => { make.click(); });
      const opened = layout.value.items.find((i) => i.appId === "dev.mini.builder");
      expect(opened?.params).toMatchObject({ prefill: "translate menu" });
      type("tim");
      expect(env.root.textContent).not.toContain("Make an app for this");
    });
  });

  describe("recently viewed", () => {
    it("keeps the apps whose details were opened, newest first, until cleared", async () => {
      await show();
      expect(env.root.querySelector(".lib-recent")).toBeNull();
      const open = (name: string) => act(() => { [...env.root.querySelectorAll<HTMLButtonElement>(".lib-open")].find((b) => b.textContent === name)!.click(); });
      open("Timer");
      open("Notes");
      const recent = () => [...env.root.querySelectorAll(".lib-recent-chip")].map((b) => b.textContent);
      expect(recent()).toEqual(["Notes", "Timer"]);
      expect(JSON.parse(localStorage.getItem("mini.library.recentViewed") ?? "[]")).toHaveLength(2);
      // A search hides the row; clearing it brings the row back.
      type("wea");
      expect(env.root.querySelector(".lib-recent")).toBeNull();
      type("");
      act(() => { env.root.querySelector<HTMLButtonElement>('button[aria-label="Clear recently viewed"]')!.click(); });
      expect(env.root.querySelector(".lib-recent")).toBeNull();
      expect(localStorage.getItem("mini.library.recentViewed")).toBeNull();
    });
  });

  describe("the details sheet", () => {
    it("shows the app's ID with a Copy button", async () => {
      const write = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
      await show();
      act(() => { [...env.root.querySelectorAll<HTMLButtonElement>(".lib-open")].find((b) => b.textContent === "Timer")!.click(); });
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
      const marks = [...env.root.querySelectorAll(".lib-open-t mark.lib-hit")].map((m) => m.textContent);
      expect(marks).toEqual(["Tim"]);
      expect(names()).toEqual(["Timer"]);
      type("");
      expect(env.root.querySelector("mark.lib-hit")).toBeNull();
    });
  });

  describe("kind chips", () => {
    it("move with the arrow keys, Home and End", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [...ENTRIES, entry("Dusk", { kind: "plugin" } as never), entry("Clock", { kind: "service" } as never)], uncheckedUpdates: [] } as never);
      await act(async () => render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      const chips = [...env.root.querySelectorAll<HTMLButtonElement>(".kind-chip")];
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
});

describe("Library · grow", () => {
  const DAY = 86_400_000;
  const NOW = new Date(2026, 11, 9, 10, 0).getTime();
  const installed = (id: string, name: string): InstalledApp => ({ id, source: "local", enabled: true, scope: { kind: "user" },
    version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
    manifest: { schema: "mini.app/v1", id, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Fixture" },
      views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } } as unknown as InstalledApp);
  const NOTES = installed("dev.test.notes", "Notes");
  const PAINT = installed("dev.test.paint", "Paint");

  let previous: typeof apps.value;
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    previous = apps.peek();
    labGrow.value = false;
    usageInfo.value = null;
    __resetGrowForTests();
  });
  afterEach(() => {
    apps.value = previous; labGrow.value = false; __resetGrowForTests();
    vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  const button = (label: string, within: ParentNode = env.root) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

  describe("Library › Installed with Apps that grow", () => {
    const show = async (navigate = vi.fn()) => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
      vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 7, apps: [] });
      vi.spyOn(api, "usageRecord").mockResolvedValue({ recorded: true });
      apps.value = [NOTES, PAINT] as never;
      await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate, openApp: vi.fn(), toast: vi.fn() }), env.root));
      return navigate;
    };

    it("is the usual table with the lab off", async () => {
      await show();
      expect(env.root.querySelector("table")).not.toBeNull();
      expect(env.root.querySelector(".grow-garden")).toBeNull();
      expect(button("Garden")).toBeUndefined();
      expect(localStorage.getItem(GROW_KEY)).toBeNull();
    });

    it("with the lab on, shows a garden whose tiles say why, and Uninstall… only asks through the app's Uninstall", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      labGrow.value = true;
      apps.value = [NOTES, PAINT] as never;
      wireGrow();
      // Six weeks later Paint has never been opened; Notes was opened yesterday.
      const rec = JSON.parse(localStorage.getItem(GROW_KEY) ?? "{}");
      rec.apps["dev.test.notes"] = { days: [[new Date(2026, 11, 9 + 49).setHours(0, 0, 0, 0), 5, 1200]], last: NOW + 49 * DAY, seen: NOW };
      localStorage.setItem(GROW_KEY, JSON.stringify(rec));
      vi.setSystemTime(NOW + 50 * DAY);
      __resetGrowForTests();
      wireGrow();
      const navigate = await show();
      const tiles = [...env.root.querySelectorAll<HTMLElement>(".grow-tile")];
      expect(tiles.map((t) => t.querySelector(".grow-name")?.textContent)).toEqual(["Notes", "Paint"]);
      expect(tiles[0]?.dataset.size).toBe("2");
      expect(tiles[0]?.textContent).toContain("Medium because you opened it 5 times and used it for about 20 minutes in the last 30 days.");
      expect(tiles[1]?.dataset.stage).toBe("wilted");
      expect(tiles[1]?.textContent).toContain("Small and wilted because Mini hasn't seen you open it in the 7 weeks since Mini started watching.");
      expect(tiles[1]?.textContent).toContain("You haven't opened this in 7 weeks. Uninstall it?");
      expect(tiles[0]?.querySelector(".grow-nudge")).toBeNull();
      // The sentence is the tile's description, so it is read with the name.
      const open = tiles[1]?.querySelector(".grow-open");
      expect(document.getElementById(open?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("wilted");
      const uninstall = vi.spyOn(api, "uninstallReviewed");
      const remove = tiles[1]?.querySelector<HTMLButtonElement>('[aria-label="Uninstall Paint…"]');
      await act(async () => remove?.click());
      expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.test.paint", ask: "uninstall", at: NOW + 50 * DAY });
      expect(uninstall).not.toHaveBeenCalled();
      // List brings the usual table back, and is remembered.
      await act(async () => button("List")?.click());
      expect(env.root.querySelector("table")).not.toBeNull();
      expect(localStorage.getItem("mini.grow.view")).toBe("list");
    });

    it("Not now quiets the nudge without touching the app", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      labGrow.value = true;
      apps.value = [PAINT] as never;
      wireGrow();
      vi.setSystemTime(NOW + 43 * DAY);
      __resetGrowForTests();
      wireGrow();
      const enable = vi.spyOn(api, "enable");
      await show();
      expect(env.root.textContent).toContain("Uninstall it?");
      await act(async () => env.root.querySelector<HTMLButtonElement>('[aria-label="Not now for Paint"]')?.click());
      expect(env.root.textContent).not.toContain("Uninstall it?");
      expect(env.root.textContent).toContain("Paint");
      expect(enable).not.toHaveBeenCalled();
    });
  });

  describe("the garden", () => {
    const entry = (a: InstalledApp): AppEntry => ({ id: a.id, app: a as never, installs: [] });
    const tile = (appId: string, size: GrowTile["size"], stage: GrowTile["stage"] = "growing", nudge = false): GrowTile => ({ appId, size, stage, weeks: stage === "wilted" ? 6 : 0, sentence: `${appId} sentence`, nudge });

    it("puts the biggest first and wilted last, and draws each size", () => {
      const a = installed("a", "Alpha"); const b = installed("b", "Beta"); const c = installed("c", "Gamma");
      const tiles = new Map([["a", tile("a", 1, "wilted", true)], ["b", tile("b", 4)], ["c", tile("c", 1)]]);
      expect(gardenOrder([entry(a), entry(b), entry(c)], tiles).map((e) => e.id)).toEqual(["b", "c", "a"]);
      const calls: string[] = [];
      act(() => render(h(Garden, { list: [entry(a), entry(b), entry(c)], tiles, counting: false,
        onOpen: (id: string) => calls.push(`open ${id}`), onRemove: (id: string) => calls.push(`remove ${id}`), onNotNow: (id: string) => calls.push(`not now ${id}`), onStartOver: () => calls.push("start over") }), env.root));
      expect([...env.root.querySelectorAll<HTMLElement>(".grow-tile")].map((t) => t.dataset.size)).toEqual(["4", "1", "1"]);
      expect(env.root.textContent).toContain("Mini is not counting how you use it (Settings › Privacy and security › Privacy and data: Suggest widgets from how I use Mini), so tiles keep the size they had.");
      expect(env.root.textContent).toContain("You haven't opened this in 6 weeks. Uninstall it?");
      act(() => { env.root.querySelector<HTMLButtonElement>(".grow-open")?.click(); });
      act(() => { env.root.querySelector<HTMLButtonElement>('[aria-label="Uninstall Alpha…"]')?.click(); });
      act(() => { env.root.querySelector<HTMLButtonElement>('[aria-label="Not now for Alpha"]')?.click(); });
      act(() => { button("Start over")?.click(); });
      expect(calls).toEqual(["open b", "remove a", "not now a", "start over"]);
    });
  });

  describe("weeks from now", () => {
    const entry = (a: InstalledApp): AppEntry => ({ id: a.id, app: a as never, installs: [] });
    const tile = (appId: string, size: GrowTile["size"], stage: GrowTile["stage"], sentence: string, nudge = false): GrowTile =>
      ({ appId, size, stage, weeks: stage === "wilted" ? 7 : 0, sentence, nudge });
    const slider = () => env.root.querySelector<HTMLInputElement>('input[type="range"]');
    const slide = (to: number) => act(() => {
      const r = slider();
      if (!r) throw new Error("missing the Weeks from now slider");
      r.value = String(to);
      r.dispatchEvent(new Event("input", { bubbles: true }));
    });

    it("previews the garden ahead, says plainly that it is a preview, keeps tiles in place and offers no removal", () => {
      const a = installed("a", "Alpha"); const b = installed("b", "Beta");
      const live = new Map([["a", tile("a", 3, "growing", "Large now.")], ["b", tile("b", 1, "wilted", "Small and wilted now.", true)]]);
      const ahead = new Map([["a", tile("a", 1, "wilted", "Would be small and wilted in 3 weeks.")], ["b", tile("b", 4, "growing", "Would be very large in 3 weeks.")]]);
      const asked: number[] = [];
      const preview = (w: number) => { asked.push(w); return ahead; };
      act(() => render(h(Garden, { list: [entry(a), entry(b)], tiles: live, preview, counting: true, onOpen() {}, onRemove() {}, onNotNow() {}, onStartOver() {} }), env.root));
      expect(slider()?.labels?.[0]?.textContent).toBe("Weeks from now");
      expect(slider()?.max).toBe("8");
      expect(env.root.querySelector("output")?.textContent).toBe("Now");
      expect(env.root.textContent).toContain("Uninstall it?");
      expect(env.root.querySelector<HTMLElement>(".grow-preview-note")?.hidden).toBe(true);
      expect(asked).toEqual([]);

      slide(3);
      expect(asked.at(-1)).toBe(3);
      expect(env.root.querySelector("output")?.textContent).toBe("3 weeks");
      expect(slider()?.getAttribute("aria-valuetext")).toBe("3 weeks");
      const note = env.root.querySelector<HTMLElement>(".grow-preview-note");
      expect(note?.hidden).toBe(false);
      expect(note?.textContent).toBe("Preview: the garden in 3 weeks if you keep using your apps as you do now, worked out from what Mini has noted. Nothing is changed or removed.");
      expect(env.root.querySelector(".grow-garden")?.getAttribute("aria-label")).toBe("Installed apps as they would look in 3 weeks (preview)");
      const tiles = [...env.root.querySelectorAll<HTMLElement>(".grow-tile")];
      // The live order (Alpha first), the previewed sizes and sentences, and no nudge.
      expect(tiles.map((t) => t.querySelector(".grow-name")?.textContent)).toEqual(["Alpha", "Beta"]);
      expect(tiles.map((t) => `${t.dataset.size} ${t.dataset.stage}`)).toEqual(["1 wilted", "4 growing"]);
      expect(tiles[0]?.textContent).toContain("Would be small and wilted in 3 weeks.");
      expect(env.root.textContent).not.toContain("Uninstall it?");
      expect(env.root.querySelector('[aria-label="Uninstall Alpha…"]')).toBeNull();

      act(() => { button("Back to now")?.click(); });
      expect(env.root.querySelector("output")?.textContent).toBe("Now");
      expect(env.root.querySelector<HTMLElement>(".grow-preview-note")?.hidden).toBe(true);
      expect(env.root.textContent).toContain("Small and wilted now.");
      expect(env.root.textContent).toContain("Uninstall it?");
      expect(button("Back to now")).toBeUndefined();
    });

    it("in Library, moving the slider stores nothing and the live garden comes back", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      labGrow.value = true;
      apps.value = [NOTES, PAINT] as never;
      wireGrow();
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
      vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 7, apps: [] });
      await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
      const before = localStorage.getItem(GROW_KEY);
      slide(8);
      const paint = [...env.root.querySelectorAll<HTMLElement>(".grow-tile")].find((t) => t.textContent?.includes("Paint"));
      expect(paint?.dataset.stage).toBe("wilted");
      expect(paint?.textContent).toContain("Would be small and wilted in 8 weeks if it stays unopened: unused for 8 weeks by then.");
      expect(localStorage.getItem(GROW_KEY)).toBe(before);
      slide(0);
      expect(env.root.querySelector<HTMLElement>('.grow-tile[data-stage="wilted"]')).toBeNull();
    });
  });

  describe("Uninstall… opens the usual confirmation", () => {
    const fixture = (id: string, name: string, required = false) => ({
      id, version: "1.0.0", scope: { kind: "workspace", id: "w" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required, settings: {}, grants: [],
      uninstallReview: { keep: `keep-${id}`, purge: `purge-${id}` },
      manifest: { id, name, version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [] },
    }) as unknown as Awaited<ReturnType<typeof api.app>>;
    const dialog = () => document.body.querySelector('[role="dialog"]');

    it("asks with the app's own dialog and uninstalls only on its confirm", async () => {
      const app = fixture("dev.test.paint", "Paint");
      vi.spyOn(api, "app").mockResolvedValue(app);
      const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue({ removed: app.id, scope: app.scope, purged: false, stillRunning: 0 });
      const gone = vi.fn();
      await act(async () => render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone: gone, askUninstall: 1 }), env.root));
      await vi.waitFor(() => expect(dialog()?.textContent).toContain("Uninstall Paint?"));
      expect(uninstall).not.toHaveBeenCalled();
      const confirm = button("Uninstall", dialog() ?? env.root);
      await act(async () => confirm?.click());
      expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:w", "keep-dev.test.paint", false);
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
    });

    it("never asks for an app the organisation requires", async () => {
      const app = fixture("dev.test.paint", "Paint", true);
      vi.spyOn(api, "app").mockResolvedValue(app);
      await act(async () => render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, askUninstall: 1 }), env.root));
      await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe("Paint"));
      expect(dialog()).toBeNull();
    });
  });
});

describe("Library · incoming review", () => {
  beforeEach(() => { resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

  const review = (o: Partial<InstallReview> = {}): InstallReview => ({
    reviewId: "rev_cli", app: { id: "dev.test.term", name: "Terminal Buddy", version: "0.9.2", publisher: "Lantern Tools" }, scope: { kind: "user" }, source: "file",
    capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "host.pty", reason: "Run your build", autoGranted: false }],
    ...o,
  });
  const show = (r: InstallReview, elsewhere: boolean, error?: string) => act(() => render(h(ReviewDialog, {
    target: { source: {}, name: r.app.name, appId: r.app.id }, review: r, lines: reviewLines(r), tree: undefined, updating: !!r.update, busy: false, error,
    onChange: () => {}, onConfirm: () => {}, onClose: () => {}, elsewhere,
  }), env.root));

  describe("the words", () => {
    it("say where it came from, what, from where and for whom", () => {
      expect(elsewhereHeading({ name: "Terminal Buddy", version: "0.9.2", source: "file", updating: false, where: "you" })).toEqual({
        title: "Install request from outside this window",
        sub: "Terminal Buddy 0.9.2 · from a file · for you. The mini command line or another Mini window asked; nothing changes until you accept.",
      });
      expect(elsewhereHeading({ name: "Focus", source: "catalog", updating: true, where: "Atlas" }).title).toBe("Update request from outside this window");
      expect(elsewhereHeading({ name: "Focus", source: { kind: "odd" }, updating: true, where: "Atlas" }).sub).toMatch(/^Focus · stays installed for Atlas\./);
    });
  });

  describe("the dialog", () => {
    it("an incoming review says it came from outside this window", () => {
      show(review(), true);
      const text = document.body.textContent ?? "";
      expect(text).toContain("Install request from outside this window");
      expect(text).toContain("Terminal Buddy 0.9.2 · from a file · for");
      expect(text).not.toContain("Review install");
      // The file warning (LIB-05) still shows beside it.
      expect(document.body.querySelector('[data-testid="file-warning"]')).not.toBeNull();
    });

    it("the Library's own review keeps its heading", () => {
      show(review(), false);
      expect(document.body.textContent).toContain("Review install");
      expect(document.body.textContent).not.toContain("from outside this window");
    });

    it("a replace keeps its warning headline even when it came from elsewhere", () => {
      show(review({ replaces: { name: "Terminal Buddy", publisher: "Other", source: "catalog", version: "0.8.0" }, warning: "This removes the other app." }), true);
      expect(document.body.textContent).toContain("Replace Terminal Buddy");
      expect(document.body.textContent).not.toContain("from outside this window");
    });
  });

  describe("an install that failed", () => {
    it("says why first in the review, and brings it into sight when it comes", () => {
      const seen: string[] = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push(this.textContent ?? ""); });
      show(review(), false);
      expect(document.body.querySelector(".mini-error-note")).toBeNull();
      expect(seen).toEqual([]);
      show(review(), false, "There is no room left on this computer");
      const note = must(document.body.querySelector(".mini-error-note"), "the reason");
      const warning = must(document.body.querySelector('[data-testid="file-warning"]'), "the file warning");
      expect(note.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(seen).toEqual(["There is no room left on this computer"]);
    });
  });

  describe("the permission rows", () => {
    // The rows sit in the list inside the Permissions group (a <fieldset>, so its group role is implicit).
    const row = (id: string) => [...document.body.querySelectorAll<HTMLElement>("fieldset[aria-labelledby] > div > div")].find((r) => r.textContent?.includes(id));

    it("lead with the plain title and keep the exact id after it, small and muted", () => {
      show(review(), false);
      const pty = must(row("host.pty"), "host.pty row");
      const [title, id] = [...pty.querySelectorAll<HTMLElement>("span")].filter((s) => s.textContent === "Terminal" || s.textContent === "host.pty");
      expect(title?.textContent).toBe("Terminal");
      expect(title?.classList.contains("mono")).toBe(false);
      expect(id?.textContent).toBe("host.pty");
      expect(id?.classList.contains("mono")).toBe(true);
      expect(id?.classList.contains("muted")).toBe(true);
    });

    it("show an id this Mini does not know once, as the id", () => {
      show(review({ capabilities: [{ id: "x.unknown", autoGranted: false }] }), false);
      const shown = [...must(row("x.unknown"), "x.unknown row").querySelectorAll<HTMLElement>("span:not(.sr-only)")].filter((s) => s.textContent === "x.unknown");
      expect(shown).toHaveLength(1);
      expect(must(shown[0], "shown[0]").classList.contains("mono")).toBe(true);
    });

    it("name each checkbox for its permission, and the name stays put as it is switched off", () => {
      let lines = reviewLines(review());
      const draw = () => act(() => render(h(ReviewDialog, {
        target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term" }, review: review(), lines, tree: undefined, updating: false, busy: false,
        onChange: (l) => { lines = l; draw(); }, onConfirm: () => {}, onClose: () => {},
      }), env.root));
      draw();
      const box = () => must(document.body.querySelector<HTMLInputElement>('input[type="checkbox"]'), "checkbox");
      const name = () => box().closest("label")?.textContent;
      expect(name()).toBe("Terminal: Allow");
      const on = box().checked;
      act(() => { box().click(); });
      expect(box().checked).toBe(!on);
      expect(name()).toBe("Terminal: Allow");
    });

    it("sit in a group named by the Permissions heading", () => {
      show(review(), false);
      // A <fieldset>: a group by its own element, with no role attribute to keep in step either.
      const group = must(document.body.querySelector<HTMLElement>("fieldset[aria-labelledby]"), "fieldset");
      const head = must(document.getElementById(must(group.getAttribute("aria-labelledby"), "labelledby")), "heading");
      expect(head.textContent).toBe("Permissions");
      // A real h3: a heading at level 3 for assistive tech, with no role attribute to keep in step.
      expect(head.tagName).toBe("H3");
    });
  });

  describe("the warnings", () => {
    it("use the kit banner and keep their test hooks and words", () => {
      show(review({ replaces: { name: "Terminal Buddy", publisher: "Other", source: "catalog", version: "0.8.0" }, warning: "This removes the other app." }), false);
      const replace = must(document.body.querySelector<HTMLElement>('[data-testid="replace-warning"]'), "replace-warning");
      expect(replace.classList.contains("mini-banner")).toBe(true);
      expect(replace.querySelector(".mini-banner-text")?.getAttribute("aria-live")).toBe("assertive");
      expect(replace.textContent).toContain("This removes the other app.");
      expect(replace.textContent).toContain("You lose:");
      show(review(), false);
      const file = must(document.body.querySelector<HTMLElement>('[data-testid="file-warning"]'), "file-warning");
      expect(file.classList.contains("mini-banner")).toBe(true);
      expect(file.textContent).toContain("Mini can't check who made this file");
    });
  });

  describe("a stale offer", () => {
    it("leaves one default button: Check for updates, with the accept button plain and disabled", () => {
      act(() => render(h(ReviewDialog, {
        target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term" }, review: review(), lines: reviewLines(review()), tree: undefined, updating: false, busy: false,
        onChange: () => {}, onConfirm: () => {}, onClose: () => {}, onCheckUpdates: () => {},
      }), env.root));
      const primaries = [...document.body.querySelectorAll<HTMLButtonElement>("button.primary, button.danger")].map((b) => b.textContent?.trim());
      expect(primaries).toEqual(["Check for updates"]);
      const accept = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Install anyway");
      expect(accept?.disabled).toBe(true);
    });
  });
});

describe("Library · libhealth", () => {
  const NOW = Date.UTC(2026, 11, 10, 12);
  const buddy = { id: "dev.buddy", version: "1.0.0", scope: { kind: "user" }, sha256: "s1", installedAt: NOW - 6 * 3_600_000, enabled: true, required: false,
    source: "local", dir: "/x", manifest: { name: "Terminal Buddy", publisher: { name: "Mini" }, views: [] } } as unknown as ShellApp;
  const entry = (packageId: string, name: string, source: string, o: Partial<WithSaved<CatalogEntry>> = {}) => ({ packageId, name, source, version: "1.0.0", publisher: "Halcyon",
    description: `${name} does one thing`, category: "productivity", scopeKind: source === "local" ? "public" : "org", availability: "available", installed: false, updateAvailable: false, ...o }) as WithSaved<CatalogEntry>;

  /** The value, or a failed test naming what was missing. */
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  beforeEach(() => { resetProbationForTest(); labLibRollBack.value = false; });
  const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

  describe("probation (LIB-10)", () => {
    const mount = (toast = vi.fn(), onChanged = vi.fn()) => { act(() => render(h(ProbationNotes, { apps: [buddy], onChanged, toast, now: NOW }), env.root)); return { toast, onChanged }; };

    it("says nothing for an app that is not on probation", () => {
      mount();
      expect(env.root.textContent).toBe("");
    });

    it("says the new version is being tried out and for how long, with no Roll back while the lab is off", () => {
      probation.value = [{ appId: "dev.buddy", version: "1.0.0", scope: { kind: "user" }, at: NOW - 6 * 3_600_000 }];
      mount();
      const note = env.root.querySelector("[data-probation='dev.buddy']");
      expect(note?.textContent).toContain("Updated, trying it out.");
      expect(note?.textContent).toContain("Terminal Buddy 1.0.0 is new. Mini is trying it out for 18 more hours");
      expect(button("Roll back")).toBeUndefined();
    });

    it("with the lab on, asks first, then puts the earlier version back and says so", async () => {
      labLibRollBack.value = true;
      probation.value = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
      const asked = vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.2" });
      const { toast, onChanged } = mount();
      await act(async () => { must(button("Roll back")).click(); });
      expect(asked).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("Roll back Terminal Buddy?");
      expect(document.body.textContent).toContain("will say you rolled it back");
      expect(document.body.textContent).not.toContain("failing to start");
      const started = vi.spyOn(api, "started");
      const confirm = must([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Roll back").pop());
      await act(async () => { confirm.click(); await Promise.resolve(); });
      expect(asked).toHaveBeenCalledWith(buddy);
      expect(started).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith("Terminal Buddy is back on 0.9.2.");
      expect(onChanged).toHaveBeenCalled();
      expect(env.root.querySelector("[data-probation]")).toBeNull();
    });

    it("dismisses a pending rollback when the lab turns off and requires a fresh confirmation after re-enabling", async () => {
      labLibRollBack.value = true;
      probation.value = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
      const asked = vi.spyOn(api, "rollBackApp");
      mount();
      await act(async () => { must(button("Roll back")).click(); });
      expect(document.body.textContent).toContain("Roll back Terminal Buddy?");
      act(() => { labLibRollBack.value = false; });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(button("Roll back")).toBeUndefined();
      expect(env.root.textContent).toContain("Updated, trying it out.");

      act(() => { labLibRollBack.value = true; });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      const trigger = must(button("Roll back"));
      await act(async () => { trigger.focus(); trigger.click(); });
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(asked).not.toHaveBeenCalled();
    });

    it("does not submit the focused confirmation if the lab turns off before the next render", async () => {
      labLibRollBack.value = true;
      const rows = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
      probation.value = rows;
      const asked = vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.2" });
      const { toast, onChanged } = mount();
      await act(async () => { must(button("Roll back")).click(); });
      const confirm = must([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent?.trim() === "Roll back"));
      expect(document.activeElement).toBe(confirm);
      await act(async () => { labLibRollBack.value = false; confirm.click(); });
      expect(asked).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(probation.value).toEqual(rows);
    });

    const pressRollBack = async () => {
      await act(async () => { must(button("Roll back")).click(); });
      const confirm = must([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Roll back").pop());
      await act(async () => { confirm.click(); await new Promise((r) => setTimeout(r, 0)); });
    };

    it("on an older Mini, says plainly that it needs a newer one, and reports nothing else", async () => {
      labLibRollBack.value = true;
      probation.value = [{ appId: "dev.buddy", version: "1.0.0" }];
      vi.spyOn(api, "rollBackApp").mockRejectedValue(new HostError(404, { code: "not_found", message: "No such endpoint." }));
      const started = vi.spyOn(api, "started");
      const { toast } = mount();
      await pressRollBack();
      expect(toast).toHaveBeenCalledWith("Rolling back needs a newer Mini. Terminal Buddy was not changed. Update Mini, then try again.", undefined, "error");
      expect(started).not.toHaveBeenCalled();
      expect(env.root.textContent).toContain("Updated, trying it out.");
    });

    it("says why the host refused, and reads the probation list again", async () => {
      labLibRollBack.value = true;
      probation.value = [{ appId: "dev.buddy", version: "1.0.0" }];
      vi.spyOn(api, "rollBackApp").mockRejectedValue(new HostError(409, { code: "conflict", message: "Mini no longer keeps a version of Terminal Buddy to go back to.", detail: { reason: "no_probation" } }));
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [], probation: [] });
      const { toast } = mount();
      await pressRollBack();
      expect(toast).not.toHaveBeenCalled();
      expect(toasts.value.at(-1)?.text).toBe("Terminal Buddy was not rolled back: Mini no longer keeps a version of Terminal Buddy to go back to.");
      expect(env.root.querySelector("[data-probation]")).toBeNull();
    });
  });

  describe("several apps updated at once", () => {
    const app = (id: string, name: string) => ({ ...buddy, id, manifest: { ...buddy.manifest, name } }) as ShellApp;
    const some = [app("dev.trips", "Trips"), app("dev.bills", "Bills"), app("dev.chores", "Chores")];
    const mount = () => act(() => render(h(ProbationNotes, { apps: [...some, buddy], onChanged: vi.fn(), toast: vi.fn(), now: NOW }), env.root));
    beforeEach(() => { probation.value = some.map((a, i) => ({ appId: a.id, version: "1.0.0", at: NOW - i * 3_600_000 })); });

    it("share one line, and it opens to name each with the time that is left", async () => {
      mount();
      expect(env.root.querySelectorAll(".mini-banner")).toHaveLength(1);
      expect(env.root.textContent).toContain("3 apps were updated today. The version before is kept for a day, in case one fails to start.");
      expect(env.root.querySelector("[data-probation]")).toBeNull();
      const show = must(button("Show them"));
      expect(show.getAttribute("aria-expanded")).toBe("false");
      await act(async () => { show.click(); });
      expect([...env.root.querySelectorAll("[data-probation]")].map((x) => x.textContent)).toEqual(["Bills 1.0.0 · 23 hours left", "Chores 1.0.0 · 22 hours left", "Trips 1.0.0 · 24 hours left"]);
      await act(async () => { must(button("Hide them")).click(); });
      expect(env.root.querySelector("[data-probation]")).toBeNull();
    });

    it("each can still be rolled back, and the last one left has its own note again", async () => {
      labLibRollBack.value = true;
      vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.0" });
      mount();
      for (const name of ["Bills", "Chores"]) {
        if (button("Show them")) await act(async () => { must(button("Show them")).click(); });
        await act(async () => { must(env.root.querySelector<HTMLButtonElement>(`[aria-label="Roll back ${name}"]`)).click(); });
        expect(document.body.textContent).toContain(`Roll back ${name}?`);
        await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].pop()).click(); await Promise.resolve(); });
      }
      expect(env.root.textContent).toContain("Updated, trying it out.Trips 1.0.0 is new.");
    });

    it("says the last day when one was updated yesterday, or nobody knows when", () => {
      probation.value = some.map((a, i) => ({ appId: a.id, version: "1.0.0", ...(i ? { at: NOW - 20 * 3_600_000 } : {}) }));
      mount();
      expect(env.root.textContent).toContain("3 apps were updated in the last day.");
    });
  });

  describe("sources on the card (LIB-24) and saved apps (LIB-27)", () => {
    const mountGrid = (entries: WithSaved<CatalogEntry>[], sources?: Map<string, string[]>, onGet = vi.fn()) => {
      act(() => render(h(CatalogGrid, { entries: entries as never, sources, tree: undefined, onOpen: vi.fn(), onGet, onUpdate: vi.fn() }), env.root));
      return onGet;
    };
    const card = (name: string) => must([...env.root.querySelectorAll<HTMLElement>(".lib-card")].find((c) => c.querySelector(".lib-open")?.textContent === name), name);

    it("names where each app comes from, and every other source that offers it", () => {
      mountGrid([entry("notes", "Notes", "local"), entry("focus", "Focus", "portal:acc1")], new Map([["notes", ["local", "portal:acc1"]], ["focus", ["portal:acc1"]]]));
      expect([...card("Notes").querySelectorAll(".lib-src")].map((s) => s.textContent)).toEqual(["Built in", "Portal"]);
      expect(card("Notes").querySelector(".lib-src[data-source='portal:acc1']")?.getAttribute("title")).toBe("Also offered by Portal");
      expect([...card("Focus").querySelectorAll(".lib-src")].map((s) => s.textContent)).toEqual(["Portal"]);
    });

    it("shows a saved app as Offline, with no Install", () => {
      mountGrid([entry("focus", "Focus", "portal:acc1", { savedAt: NOW })]);
      expect(card("Focus").textContent).toContain("Offline");
      expect([...card("Focus").querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Install Focus")).toBe(false);
    });
  });

  describe("the sources list (LIB-27)", () => {
    it("shows nothing while every source answered", () => {
      const rows = sourceRows({ live: [entry("notes", "Notes", "local")], saved: undefined, offline: new Set(), portals: ["portal:acc1"], tree: undefined });
      act(() => render(h(CatalogSources, { rows, onRetry: vi.fn() }), env.root));
      expect(env.root.textContent).toBe("");
    });

    it("lists each source while one is offline, with Try again on the offline one", async () => {
      const saved = { "portal:acc1": { at: NOW, entries: [entry("focus", "Focus", "portal:acc1")] } };
      const rows = sourceRows({ live: [entry("notes", "Notes", "local")], saved, offline: new Set(["portal:acc1"]), portals: ["portal:acc1"], tree: undefined });
      const retry = vi.fn();
      act(() => render(h(CatalogSources, { rows, onRetry: retry }), env.root));
      const items = [...env.root.querySelectorAll("li")];
      expect(items.map((li) => li.getAttribute("data-state"))).toEqual(["builtin", "saved"]);
      expect(must(items[0]).textContent).toContain("1 built-in app. They still list and install.");
      expect(must(items[1]).textContent).toContain("Offline. Showing what was saved on");
      await act(async () => { must(must(items[1]).querySelector("button")).click(); });
      expect(retry).toHaveBeenCalled();
    });
  });
});

describe("Library · libreview", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    env.root.id = "app";
    updateFailures.value = {}; updatingApps.value = new Set(); updateOffers.value = {}; recentUpdates.value = {}; toasts.value = [];
  });
  afterEach(() => {
    act(() => { closeAllPopups(); render(null, env.root); }); document.getElementById("mini-overlay-root")?.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals(); updateFailures.value = {}; updatingApps.value = new Set(); recentUpdates.value = {}; toasts.value = [];
  });
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
  /** The value, or a failed test naming what was missing. */
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const press = (label: string) => act(() => { must(button(label), label).click(); });
  const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim());

  describe("the Library's ⋯ menu (LIB-05)", () => {
    it("lists Install from file…, Publish… and Catalogue sources first, and each row opens its own thing", () => {
      const acts = { installFile: vi.fn(), publish: vi.fn(), sources: vi.fn(), listings: vi.fn(), developer: vi.fn(), collections: vi.fn(), made: vi.fn() };
      act(() => { render(h(LibraryMenu, acts), env.root); });
      const more = must(button("More Library actions"));
      expect(more.getAttribute("aria-haspopup")).toBe("menu");
      expect(document.querySelector('[role="menu"]')).toBeNull();
      act(() => { more.click(); });
      expect(items()).toEqual(["Install from file…", "Publish…", "Catalogue sources", "Made by your team", "Collections", "My listings", "Developer settings"]);
      expect(items()).toEqual(LIBRARY_MENU.map((i) => i.text));
      press("Catalogue sources");
      expect(acts.sources).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[role="menu"]')).toBeNull();
      act(() => { more.click(); });
      press("Install from file…");
      expect(acts.installFile).toHaveBeenCalledTimes(1);
      expect(acts.publish).not.toHaveBeenCalled();
    });

    it("puts the menu in the Library's bar in place of the header's row of buttons, and opens Install from file and the sources", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
      vi.spyOn(api, "apps").mockResolvedValue([]);
      const navigate = vi.fn();
      await act(async () => { render(h(LibraryPage, { params: { tab: "apps" }, navigate, openApp: vi.fn(), toast: vi.fn() }), env.root); });
      await flush();
      expect(env.root.querySelector(".lib-bar [data-testid='library-menu']")).not.toBeNull();
      expect(button("Install from file...")).toBeUndefined();
      expect(button("Developer")).toBeUndefined();
      press("More Library actions");
      press("Install from file…");
      expect(document.querySelector('[data-testid="pkg-drop"]')).not.toBeNull();
      press("Cancel");
      press("More Library actions");
      press("Catalogue sources");
      const dlg = must(document.querySelector('[data-testid="catalog-sources-dialog"]'));
      expect(dlg.querySelector('[data-source="local"]')?.textContent).toContain("Works offline");
      press("Accounts…");
      expect(navigate).toHaveBeenCalledWith("settings", { section: "accounts" });
    });
  });

  describe("Catalogue sources (LIB-05)", () => {
    const rows: SourceRow[] = [
      { source: "local", label: "Mini", state: "builtin", count: 4, line: "4 built-in apps. They still list and install." },
      { source: "portal:acme", label: "Acme", state: "online", count: 2, line: "Up to date." },
      { source: "portal:lab", label: "Lab", state: "none", count: 0, line: "Offline. Nothing from it was saved on this device yet." },
    ];
    it("lists every source with where it stands, and Try again only on one that is offline", () => {
      const retry = vi.fn();
      act(() => { render(h(CatalogSourcesDialog, { rows, onRetry: retry, onClose: vi.fn(), goAccounts: vi.fn() }), env.root); });
      const li = [...document.querySelectorAll('[data-testid="catalog-sources-dialog"] li')];
      expect(li.map((l) => l.getAttribute("data-state"))).toEqual(["builtin", "online", "none"]);
      expect(li[1]?.textContent).toContain("Online");
      expect(must(li[0]).querySelector("button")).toBeNull();
      press("Try again");
      expect(retry).toHaveBeenCalledTimes(1);
    });

    it.each(["dialog", "inline"] as const)("keeps the visible retry label in each source's accessible name (%s)", (surface) => {
      const retry = vi.fn();
      const offline = rows.map((row) => row.source === "portal:acme" ? { ...row, state: "none" as const, line: "Offline." } : row);
      act(() => {
        render(surface === "dialog"
          ? h(CatalogSourcesDialog, { rows: offline, onRetry: retry, onClose: vi.fn(), goAccounts: vi.fn() })
          : h(CatalogSources, { rows: offline, onRetry: retry }), env.root);
      });
      const controls = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Catalogue sources"] li button')];
      expect(controls.map((control) => control.textContent?.trim())).toEqual(["Try again", "Try again"]);
      expect(controls.map((control) => control.getAttribute("aria-label"))).toEqual(["Try again: Acme", "Try again: Lab"]);
      expect(retry).not.toHaveBeenCalled();
    });

    it.each(["recovered", "offline", "moved"] as const)("keeps the exact catalogue-source retry inside its dialog (%s)", async outcome => {
      const retry = vi.fn();
      const leave = vi.fn();
      const draw = (sourceRows: SourceRow[], busy = false) => render(h(CatalogSourcesDialog, {
        rows: sourceRows, busy, onRetry: () => { retry(); draw(rows, true); }, onClose: leave, goAccounts: leave,
      }), env.root);
      act(() => draw(rows));
      await flush();
      const section = must(document.querySelector('[data-testid="catalog-sources-dialog"]'));
      const lab = must(section.querySelector<HTMLElement>('li[data-source="portal:lab"]'));
      const trigger = must(lab.querySelector("button"));
      trigger.focus();
      expect(document.activeElement).toBe(trigger);
      await act(() => trigger.click());
      expect(retry).toHaveBeenCalledTimes(1);
      expect(trigger.disabled).toBe(true);
      expect(document.activeElement).toBe(lab);
      expect(section.querySelector('[role="status"]')?.textContent).toBe("Checking catalogue sources…");

      const done = must(button("Done"));
      if (outcome === "moved") done.focus();
      await act(() => draw(outcome === "offline" ? rows : rows.map((r) =>
        r.source === "portal:lab" ? { ...r, state: "online", count: 1, line: "Up to date." } : r)));
      expect(section.querySelector('[role="status"]')).toBeNull();
      expect(Boolean(lab.querySelector("button"))).toBe(outcome === "offline");
      expect(document.activeElement).toBe(outcome === "moved" ? done : lab);
      expect(retry).toHaveBeenCalledTimes(1);
      expect(leave).not.toHaveBeenCalled();
    });
  });

  const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: "dev.buddy", name: "Terminal Buddy", from: "0.9.2", to: "1.0.0", added: [], policy: "click", locked: false, ...o });

  describe("what an update is doing, in words (LIB-08)", () => {
    const NOW = 1_700_000_000_000;
    it("says Updating while it runs, a failure with the version kept after a failed try, and Updated for a while after", () => {
      expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: true, now: NOW })).toEqual({ state: "busy", text: "Updating Terminal Buddy…" });
      expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: false, failure: "The download could not be verified.", now: NOW }))
        .toEqual({ state: "failed", pill: "Update failed · Retry", why: "The download could not be verified.", still: "You are still on 0.9.2." });
      // The host's own word on the last try counts too.
      expect(updateStatus({ name: "Terminal Buddy", offer: offer({ error: "No space left." }), busy: false, now: NOW })?.state).toBe("failed");
      const recent = { from: "0.9.2", to: "1.0.0", at: NOW - 60_000 };
      expect(updateStatus({ name: "Terminal Buddy", busy: false, recent, now: NOW })).toEqual({ state: "updated", badge: "Updated", text: "0.9.2 → 1.0.0" });
      expect(updateStatus({ name: "Terminal Buddy", busy: false, recent, now: recent.at + UPDATED_FOR_MS })).toBeUndefined();
      expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: false, now: NOW })).toBeUndefined();
    });

    it("shows Update failed · Retry with the version kept, and Retry runs the same one-click update; then Updated", async () => {
      const update = vi.spyOn(api, "updateApp").mockRejectedValueOnce(new Error("The download could not be verified."))
        .mockResolvedValueOnce({ status: "updated", app: {} as never });
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      act(() => render(h("div", {},
        h(UpdateButton, { appId: "dev.buddy", offer: offer() }),
        h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy", offer: offer() })), env.root));
      press("Update available - click to update: Terminal Buddy");
      await flush();
      const status = () => env.root.querySelector<HTMLElement>('[data-testid="update-status"]');
      expect(status()?.dataset.state).toBe("failed");
      expect(button("Update failed · Retry")).toBeTruthy();
      expect(status()?.textContent).toContain("The download could not be verified. You are still on 0.9.2.");
      await act(async () => { must(button("Retry updating Terminal Buddy")).click(); });
      await flush();
      expect(update.mock.calls).toEqual([["dev.buddy", { version: "1.0.0" }], ["dev.buddy", { version: "1.0.0" }]]);
      expect(button("Retry updating Terminal Buddy")).toBeUndefined();
      expect(recentUpdates.value["dev.buddy"]).toMatchObject({ from: "0.9.2", to: "1.0.0" });
      act(() => { render(h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy" }), env.root); });
      expect(status()?.dataset.state).toBe("updated");
      expect(status()?.textContent).toContain("Updated");
      expect(status()?.textContent).toContain("0.9.2 → 1.0.0");
    });

    it.each([
      { name: "a later release", change: { to: "1.1.0" } },
      { name: "different bytes at the same version", change: { sha256: "b".repeat(64) } },
      { name: "another source", change: { source: "portal:fixture-other" } },
      { name: "a different installed version", change: { from: "0.9.3" } },
      { name: "the same offer in a different workspace", change: {}, switchWorkspace: true },
    ])("does not inherit a failed download for $name", async ({ change, switchWorkspace }) => {
      const original = offer({ source: "portal:fixture", sha256: "a".repeat(64) });
      const replacement = { ...original, ...change };
      const previousTree = contexts.peek();
      const workspaceA = "local:library-fixture-a", workspaceB = "local:library-fixture-b";
      const local = [{ id: workspaceA, name: "Fixture A" }, { id: workspaceB, name: "Fixture B" }];
      const activate = (workspace: string) => { contexts.value = { local, accounts: [], active: { workspace } }; };
      let refuse!: (error: Error) => void;
      const held = new Promise<Awaited<ReturnType<typeof api.updateApp>>>((_, reject) => { refuse = reject; });
      const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(held)
        .mockResolvedValueOnce({ status: "updated", app: {} as never });
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const show = (value: UpdateOffer) => act(() => render(h("div", {},
        h(UpdateButton, { appId: value.appId, offer: value }),
        h(UpdateStatus, { appId: value.appId, name: value.name, offer: value })), env.root));
      const status = () => env.root.querySelector('[data-testid="update-status"]');
      const icon = () => must(env.root.querySelector<HTMLButtonElement>(".upd-btn"));
      const request = (value: UpdateOffer) => [value.appId, {
        version: value.to, expectedSource: value.source, expectedSha256: value.sha256,
      }];
      try {
        activate(workspaceA);
        show(original);
        await act(() => { icon().click(); });
        await act(() => { if (switchWorkspace) activate(workspaceB); });
        show(replacement);
        expect(icon().disabled).toBe(true);
        expect(status()?.textContent).toBe("Updating Terminal Buddy…");
        act(() => { icon().click(); });
        expect(update.mock.calls).toEqual([request(original)]);
        await act(async () => {
          refuse(new Error("The first download stopped."));
          await held.catch(() => {});
        });
        await flush();
        expect({
          label: icon().getAttribute("aria-label"),
          status: status()?.textContent,
          retry: !!button("Retry updating Terminal Buddy"),
        }).toEqual({
          label: "Update available - click to update: Terminal Buddy",
          status: undefined,
          retry: false,
        });
        expect(update.mock.calls).toEqual([request(original)]);

        await act(() => { activate(workspaceA); });
        show(original);
        expect(button("Retry updating Terminal Buddy")).toBeTruthy();
        expect(status()?.textContent).toContain("The first download stopped.");

        await act(() => { if (switchWorkspace) activate(workspaceB); });
        show(replacement);
        await act(() => { icon().click(); });
        await flush();
        expect(update.mock.calls).toEqual([request(original), request(replacement)]);
      } finally {
        await act(() => { render(null, env.root); contexts.value = previousTree; });
      }
    });

    it("shows a version-neutral running status", () => {
      updatingApps.value = new Set(["dev.buddy"]);
      act(() => { render(h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy", offer: offer() }), env.root); });
      expect(env.root.querySelector('[data-testid="update-status"]')?.textContent).toBe("Updating Terminal Buddy…");
    });

    it("notes an update finished from a review too, and nothing without a version", () => {
      noteUpdated("a", undefined);
      expect(recentUpdates.value).toEqual({});
      noteUpdated("a", "2.0.0", "1.0.0", 5);
      expect(recentUpdates.value.a).toMatchObject({ to: "2.0.0", from: "1.0.0", at: 5 });
    });
  });
});

describe("Library · libstore", () => {
  beforeEach(() => {
    resetLabsForTest(); recentUpdates.value = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });
  afterEach(() => {
    vi.restoreAllMocks(); resetLabsForTest();
    apps.value = []; updateFailures.value = {}; updateReview.value = null;
  });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);
  const press = async (label: string) => { const b = button(label); expect(b, label).toBeDefined(); await act(async () => { b?.click(); }); await flush(); };

  const installed = (o: Partial<InstalledApp> = {}): InstalledApp => ({
    id: "dev.test.term", source: "local", enabled: true, scope: { kind: "user" }, version: "0.9.2", sha256: "a".repeat(64), installedAt: 1, dir: "/x", required: false,
    manifest: { schema: "mini.app/v1", id: "dev.test.term", version: "0.9.2", entry: { ui: "index.html" }, name: "Terminal Buddy", publisher: { id: "p", name: "Lumen" },
      views: [{ id: "main", title: "Terminal", slots: ["main"] }], actions: [{ id: "run", title: "Run" }], capabilities: [{ id: "notify" }] } as never,
    ...o,
  } as InstalledApp);

  const mountFlow = (asks?: { id: string }[], toast = vi.fn(), onDone = vi.fn()) => {
    act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy", version: "0.9.2", asks: asks as never }, tree: undefined, onDone, onClose: () => {}, toast }), env.root));
    return { toast, onDone };
  };

  describe("Install: Confirm, Installing, installed (LIB-03)", () => {
    /** Until the wait is long enough to be felt. */
    const felt = () => act(async () => { await new Promise((r) => setTimeout(r, INSTALLING_AFTER_MS + 60)); });

    it("confirms app, version and scope before the host is asked, then shows Installing and the installed screen", async () => {
      labTouch.value = true;
      let resolve!: (v: { status: "installed"; app: InstalledApp }) => void;
      const install = vi.spyOn(api, "install").mockImplementation(() => new Promise((r) => { resolve = r; }));
      const { toast } = mountFlow([{ id: "notify" }]);
      await press("Continue");
      expect(install).not.toHaveBeenCalled();
      expect(document.body.querySelector('[data-testid="install-confirm"]')?.textContent).toBe("Only you will have it.");
      await act(async () => { button("Install for just me")?.click(); });
      expect(install).toHaveBeenCalledTimes(1);
      // An app that is added at once shows no window in between: the pressed button says it until the wait is felt.
      expect(document.body.querySelector('[data-testid="install-progress"]')).toBeNull();
      expect([...document.body.querySelectorAll("button[disabled]")].map((b) => b.textContent)).toContain("Installing…");
      await felt();
      expect(document.body.textContent).toContain("Installing Terminal Buddy");
      expect(document.body.querySelector('[data-testid="install-progress"] [role="progressbar"]')).not.toBeNull();
      apps.value = [installed() as never];
      await act(async () => { resolve({ status: "installed", app: installed() }); });
      await flush();
      expect(toast).not.toHaveBeenCalled(); // its own screen says so
      expect(document.body.textContent).toContain("Terminal Buddy is ready");
      const added = document.body.querySelector<HTMLDetailsElement>('[data-testid="install-added"]');
      expect(added?.textContent).toContain("1 screen: Terminal");
      expect(added?.open).toBe(false); // counts are for whoever asks
      expect(button("Open Terminal Buddy")).toBeDefined();
    });

    it("goes Back to the scope without asking the host", async () => {
      const install = vi.spyOn(api, "install");
      mountFlow([]);
      await press("Continue");
      await press("Back");
      expect(document.body.textContent).toContain("Who is this for?");
      expect(install).not.toHaveBeenCalled();
    });

    it("keeps the permission review when it asks for more, and shows Installing only after its Install", async () => {
      labTouch.value = true;
      const review: InstallReview = { reviewId: "r1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "0.9.2", publisher: "Lumen" }, scope: { kind: "user" },
        capabilities: [{ id: "host.pty", autoGranted: false }] } as InstallReview;
      vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
      let resolve!: (v: { status: "installed"; app: InstalledApp }) => void;
      const confirm = vi.spyOn(api, "confirmInstall").mockImplementation(() => new Promise((r) => { resolve = r; }));
      mountFlow([{ id: "host.pty" }]);
      await press("Continue");
      expect(document.body.textContent).toContain("Next you see what it can reach");
      await press("Continue");
      expect(document.body.textContent).toContain("Review install");
      expect(document.body.textContent).not.toContain("Installing Terminal Buddy");
      await act(async () => { button("Install for just me")?.click(); });
      expect(confirm).toHaveBeenCalledWith("r1", ["host.pty"]);
      await felt();
      expect(document.body.textContent).toContain("Installing Terminal Buddy");
      await act(async () => { resolve({ status: "installed", app: installed() }); });
      await flush();
      expect(document.body.textContent).toContain("Terminal Buddy is ready");
    });

    it("a teammate's app that is looked over goes from who it is for to its review, which says who shared it", async () => {
      labTouch.value = true;
      const review = { reviewId: "r2", app: { id: "local.interviews", name: "Interviews", version: "0.1.0", publisher: "Made in Builder" }, scope: { kind: "user" }, source: "portal:acme",
        capabilities: [{ id: "storage.kv", autoGranted: true }], background: { lines: ["Starts its work each time Mini starts."] } } as unknown as InstallReview;
      vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
      act(() => render(h(InstallFlow, { target: { source: { catalog: "local.interviews" }, name: "Interviews", version: "0.1.0", asks: [{ id: "storage.kv" }] as never, reviewed: true, team: "Shared by Priya" }, tree: undefined, onDone: vi.fn(), onClose: () => {}, toast: vi.fn() }), env.root));
      await press("Continue");
      expect(document.body.querySelector('[data-testid="install-confirm"]')).toBeNull();
      expect(document.body.textContent).toContain("Install Interviews?");
      expect(document.body.textContent).toContain("Shared by Priya. Nothing changes until you accept.");
      expect(document.body.querySelector('[data-testid="install-source"]')).toBeNull();
      expect(button("Install for just me")).toBeDefined();
    });

    it("returns to the Confirm step with the error when the install fails", async () => {
      vi.spyOn(api, "install").mockRejectedValue(new HostError(500, { code: "internal", message: "The package could not be read." }));
      mountFlow([]);
      await press("Continue");
      await press("Install for just me");
      expect(document.body.querySelector('[data-testid="install-confirm"]')).not.toBeNull();
      expect(document.body.textContent).toContain("could not be read");
    });
  });

  const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: "dev.test.term", version: "1.0.0", name: "Terminal Buddy", publisher: "Lumen", description: "A terminal", category: "developer",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  } as RichEntry);

  describe("App page (LIB-02)", () => {
    const open = async (e: RichEntry) => { await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root); }); await flush(); };

    it("reads Install before it is installed", async () => {
      await open(entry());
      expect(button("Install")).toBeDefined();
      expect(button("Open")).toBeUndefined();
    });
    it("reads Open once installed, and Update first while an update waits", async () => {
      apps.value = [installed() as never];
      await open(entry({ installed: true, version: "0.9.2" }));
      expect(button("Open")?.className).toContain("primary");
      expect(button("Install")).toBeUndefined();
      await open(entry({ installed: true, installedVersion: "0.9.2", updateAvailable: true }));
      expect(button("Open")).toBeUndefined();
      expect(button("Update to 1.0.0")).toBeDefined();
    });
    it("offers no Open for an app that is off", async () => {
      apps.value = [installed({ enabled: false }) as never];
      await open(entry({ installed: true, version: "0.9.2" }));
      expect(button("Open")).toBeUndefined();
    });
  });

  describe("Updates tab (LIB-07)", () => {
    const safe = entry({ installed: true, updateAvailable: true, installedVersion: "0.9.2", permissionsAdded: [], whatsNew: "Tabs." });
    const more = entry({ packageId: "dev.test.notes", name: "Meeting Notes", installed: true, updateAvailable: true, installedVersion: "1.1.0", version: "1.2.0",
      permissionsAdded: [{ id: "ai.models", label: "AI models", change: "new" }] });
    const mount = (entries: RichEntry[], o: { onUpdate?: (e: RichEntry) => void; toast?: ReturnType<typeof vi.fn> } = {}) => {
      const toast = o.toast ?? vi.fn();
      act(() => render(h(UpdatesList, { entries, tree: undefined, batchContext: contextKey(activeContext.peek()), onUpdate: o.onUpdate ?? (() => {}), onDetails: () => {}, onDone: () => {}, toast }), env.root));
      return toast;
    };

    it("lists each update with its versions, what it adds, its notes and Update or Review", () => {
      const onUpdate = vi.fn();
      mount([safe, more], { onUpdate });
      const rows = [...document.body.querySelectorAll("[data-update-row]")];
      expect(rows.map((r) => r.querySelector('[data-testid="update-versions"]')?.textContent)).toEqual(["0.9.2 → 1.0.0", "1.1.0 → 1.2.0"]);
      expect(rows[0]?.textContent).toContain("No new access");
      expect(rows[0]?.querySelector('[data-testid="update-notes"]')?.textContent).toBe("Tabs.");
      expect(rows[1]?.textContent).toContain("+ AI models");
      expect(document.body.querySelector('[aria-label="Review Meeting Notes"]')).not.toBeNull();
      act(() => document.body.querySelector<HTMLButtonElement>('[aria-label="Review Meeting Notes"]')?.click());
      expect(onUpdate).toHaveBeenCalledWith(more);
      expect(document.body.querySelector('[data-testid="update-all-note"]')?.textContent).toContain("Meeting Notes asks for more access");
    });

    it("a long access label shortens in its row instead of widening the page", () => {
      mount([entry({ ...more, permissionsAdded: [{ id: "x.long", label: "Read your team chats, mentions and mail as you, and send them for you", change: "wider" }] })]);
      const words = [...document.body.querySelectorAll<HTMLElement>(".lib-upd-adds span")].find((x) => !x.children.length);
      expect(words?.textContent).toBe("+ Read your team chats, mentions and mail as you, and send them for you (wider)");
      expect(words?.style.textOverflow).toBe("ellipsis");
    });

    it("one update has one button, its own; two bring Update all", () => {
      const names = () => [...document.body.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
      mount([safe]);
      expect(names()).toEqual(["Terminal Buddy", "Update Terminal Buddy"]);
      expect(document.body.querySelector('[aria-label="Update Terminal Buddy"]')?.className).toContain("primary");
      mount([safe, more]);
      expect(names()).toContain("Update all");
      expect(document.body.querySelector('[aria-label="Update Terminal Buddy"]')?.className).not.toContain("primary");
    });

    it("Update all updates only what adds no access, one at a time, and says so", async () => {
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const update = vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: installed() });
      const toast = mount([safe, more]);
      await press("Update all");
      expect(update.mock.calls.map((c) => c[0])).toEqual(["dev.test.term"]);
      expect(toast).toHaveBeenCalledWith("Updated Terminal Buddy.");
    });

    it("reports an independently pending Browser update separately from a batch success", async () => {
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const browser = entry({ ...safe, packageId: "dev.test.browser", name: "Browser", installedVersion: "1.6.0", version: "1.6.1", sha256: "a".repeat(64) });
      const notes = entry({ ...safe, packageId: "dev.test.notes", name: "Notes", installedVersion: "1.3.0", version: "1.4.0", sha256: "b".repeat(64) });
      let refuse!: (error: Error) => void;
      const pending = new Promise<Awaited<ReturnType<typeof api.updateApp>>>((_, reject) => { refuse = reject; });
      const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(pending).mockResolvedValueOnce({
        status: "updated", app: installed({ id: notes.packageId, version: notes.version, sha256: notes.sha256 }),
      });
      const toast = vi.fn();
      act(() => render(h("div", {},
        h("section", { "aria-label": "App launcher" }, h(UpdateButton, { appId: browser.packageId, offer: offerFromEntry(browser) })),
        h(UpdatesList, { entries: [browser, notes], tree: undefined, batchContext: contextKey(activeContext.peek()), onUpdate: () => {}, onDetails: () => {}, onDone: () => {}, toast })), env.root));
      const individual = env.root.querySelector<HTMLButtonElement>('section[aria-label="App launcher"] button');
      if (!individual) throw new Error("Missing Browser update button");
      try {
        await act(() => { individual.click(); });
        expect(individual.getAttribute("aria-busy")).toBe("true");
        await press("Update all");
        expect(update.mock.calls).toEqual([
          [browser.packageId, { version: browser.version, expectedSource: browser.source, expectedSha256: browser.sha256 }],
          [notes.packageId, { version: notes.version, expectedSource: notes.source, expectedSha256: notes.sha256 }],
        ]);
        expect(individual.getAttribute("aria-busy")).toBe("true");
        expect(toast).toHaveBeenCalledExactlyOnceWith("Updated Notes. Browser already had an update in progress.");
      } finally {
        await act(async () => {
          refuse(new HostError(500, { code: "internal", message: "The independent download stopped." }));
          await pending.catch(() => {});
        });
        await flush();
      }
      expect(individual.getAttribute("aria-label")).toContain("The independent download stopped.");
      expect(update).toHaveBeenCalledTimes(2);
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it("does not report an update the Host did not confirm", async () => {
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      vi.spyOn(api, "updateApp").mockResolvedValue({ status: "unknown" } as unknown as Awaited<ReturnType<typeof api.updateApp>>);
      const toast = mount([safe, more]);
      await press("Update all");
      expect(toast).toHaveBeenCalledExactlyOnceWith("Couldn’t confirm whether Terminal Buddy updated.", undefined, "error");
    });

    it("does not skip a pending first app when Update all gets two clicks before repaint", async () => {
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const second = entry({ packageId: "dev.test.focus", name: "Focus", installed: true, updateAvailable: true, installedVersion: "1.3.0", version: "1.4.0" });
      const review = { reviewId: "first-review", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "fixture" },
        scope: { kind: "user" }, capabilities: [] } as unknown as InstallReview;
      type Update = Awaited<ReturnType<typeof api.updateApp>>;
      let finish = (_result: Update): void => {};
      const pending = new Promise<Update>(resolve => { finish = resolve; });
      const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(pending)
        .mockResolvedValue({ status: "updated", app: installed() });
      const toast = mount([safe, second]);
      const all = button("Update all");
      if (!all) throw new Error("Missing Update all button");
      try {
        await act(async () => { all.click(); all.click(); });
        expect(update.mock.calls.map(c => c[0])).toEqual(["dev.test.term"]);
      } finally {
        await act(async () => { finish({ status: "review", review }); await pending; });
      }
      expect(update.mock.calls.map(c => c[0])).toEqual(["dev.test.term"]);
      expect(updateReview.value?.appId).toBe("dev.test.term");
      expect(toast).toHaveBeenCalledExactlyOnceWith("Terminal Buddy asks for more access: its review is open.");
    });

    it("stops at the first review the host opens, and raises a failure as a failure", async () => {
      vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
      const other = entry({ packageId: "dev.test.focus", name: "Focus", installed: true, updateAvailable: true, installedVersion: "1.3.0", version: "1.4.0" });
      const third = entry({ packageId: "dev.test.cal", name: "Calendar", installed: true, updateAvailable: true, installedVersion: "1.0.0", version: "1.1.0" });
      const review = { reviewId: "r9", app: { id: "dev.test.cal", name: "Calendar", version: "1.1.0", publisher: "x" }, scope: { kind: "user" }, capabilities: [] } as unknown as InstallReview;
      const update = vi.spyOn(api, "updateApp")
        .mockRejectedValueOnce(new HostError(500, { code: "internal", message: "The download stopped." }))
        .mockResolvedValueOnce({ status: "review", review })
        .mockResolvedValue({ status: "updated", app: installed() });
      const toast = mount([other, third, safe]);
      await press("Update all");
      expect(update).toHaveBeenCalledTimes(2);
      expect(updateReview.value?.appId).toBe("dev.test.cal");
      expect(toast).toHaveBeenCalledWith("Couldn’t update Focus. Calendar asks for more access: its review is open.", undefined, "error");
    });
  });
});

describe("Library · local build", () => {
  beforeEach(() => { resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

  const review: InstallReview = {
    reviewId: "rev_local", app: { id: "com.acme.focus", name: "Focus timer", version: "0.1.0", publisher: "Acme" }, scope: { kind: "user" }, source: "file",
    capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "notify", reason: "Tell you when a session is done", autoGranted: false }],
  };
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const text = () => document.body.textContent ?? "";
  const press = async (label: string) => { const b = [...document.body.querySelectorAll("button")].find((x) => x.textContent === label); await act(async () => { b?.click(); }); await flush(); };

  it("installs for you alone, with a review that says where it is from, and a note that it is on this computer only", async () => {
    const install = vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
    const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "com.acme.focus", version: "0.1.0", scope: { kind: "user" }, manifest: { name: "Focus timer", capabilities: [] } } as never });
    const done = vi.fn();
    act(() => render(h(InstallFlow, { target: { source: { kind: "bytes", base64: "AA==" }, name: "Focus timer", local: true }, tree: undefined, onDone: done, onClose: () => {}, toast: () => {} }), env.root));
    await flush();
    // No scope question: it goes straight to the review, for the user scope.
    expect(install).toHaveBeenCalledWith({ kind: "bytes", base64: "AA==" }, { kind: "user" }, false);
    expect(text()).not.toContain("Who is this for?");
    expect(text()).toContain(LOCAL_BUILD.title("Focus timer"));
    expect(text()).toContain(LOCAL_BUILD.sub);
    // It is the person's own app: no warning about a stranger's file, only that nobody has checked it.
    expect(document.querySelector("[data-testid=file-warning]")).toBeNull();
    expect(text()).toContain(LOCAL_BUILD.unchecked);
    await press("Add");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-testid=install-local]")?.textContent).toContain("It is on this computer only");
    expect(text()).toContain("press Share in Builder");
    expect(done).not.toHaveBeenCalled();
    await press("Done");
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("says what the app does in the background before what it can touch, when that is all there is to agree to", async () => {
    const r = { ...review, capabilities: [{ id: "storage.kv", autoGranted: true }], background: { lines: ["Runs again and again while Mini is running."], needsEnable: true } } as InstallReview;
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
    act(() => render(h(InstallFlow, { target: { source: { kind: "bytes", base64: "AA==" }, name: "Focus timer", local: true }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
    await flush();
    const background = document.querySelector("[data-testid=background-review]") as Element, touch = document.querySelector(".lib-touch, fieldset") as Element;
    expect(background.compareDocumentPosition(touch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an update of one that is here does not say it is not shared: it may well be", async () => {
    const manifest = { name: "Focus timer", capabilities: [] };
    act(() => render(h(LocalDoneDialog, { app: { id: "com.acme.focus", version: "0.1.1", scope: { kind: "user" }, manifest } as never, had: manifest as never, name: "Focus timer", onDone: () => {} }), env.root));
    expect(text()).toContain("Updated on this computer only.");
    expect(text()).not.toContain("not shared");
  });

  it("an app from the catalogue keeps the scope question", () => {
    act(() => render(h(InstallFlow, { target: { source: { kind: "catalog", packageId: "com.acme.focus" }, name: "Focus timer" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
    expect(text()).toContain("Who is this for?");
    expect(text()).not.toContain("From Builder");
  });

  it("ends with a way to open the app once Mini lists it, and with Done alone before that", async () => {
    const app = { id: "com.acme.focus", version: "0.1.0", enabled: true, scope: { kind: "user" }, manifest: { name: "Focus timer", capabilities: [], views: [{ id: "main", title: "Focus timer" }] } } as never;
    const labels = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent);
    act(() => render(h(LocalDoneDialog, { app, name: "Focus timer", onDone: () => {} }), env.root));
    expect(text()).toContain("Focus timer is ready");
    expect(labels()).toContain("Done");
    expect(labels()).not.toContain("Open Focus timer");
    apps.value = [app];
    await flush();
    expect(labels()).toContain("Open Focus timer");
    apps.value = [];
  });

  // A local build of an app that is here is an update: it says so, and starts from what the person allowed before.
  const had = { id: "com.acme.focus", version: "0.1.0", enabled: true, source: "file", scope: { kind: "user" }, manifest: { name: "Focus timer", publisher: { id: "acme", name: "Acme" }, capabilities: [{ id: "storage.kv", reason: "x" }, { id: "notify", reason: "Tell you" }, { id: "model", reason: "Sum up" }], views: [] } } as never;
  const again = (name: string, more: InstallReview["capabilities"] = []): InstallReview => ({ ...review, reviewId: "rev_again", source: "file", app: { ...review.app, name, version: "0.1.1" }, capabilities: [...review.capabilities, { id: "model", reason: "Sum up", autoGranted: false }, ...more] });
  const grant = (capability: string, decision: string) => ({ id: `gr_${capability}`, appId: "com.acme.focus", capability, decision, scope: { kind: "user" }, constraints: {}, grantedBy: "user", createdAt: 1 });
  const openWith = async (r: InstallReview, naming: boolean, grants = [grant("notify", "deny"), grant("model", "allow")]) => {
    apps.value = [had];
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
    vi.spyOn(api, "grants").mockResolvedValue(grants as never);
    const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "com.acme.focus", version: "0.1.1", scope: { kind: "user" }, manifest: { name: r.app.name, capabilities: [] } } as never });
    const done = vi.fn(), toast = vi.fn();
    act(() => render(h(InstallFlow, { target: { source: { kind: "bytes", base64: "AA==" }, name: r.app.name, local: true, ...(naming ? { naming } : {}) }, tree: undefined, onDone: done, onClose: () => {}, toast }), env.root));
    await flush();
    await flush();
    return { confirm, done, toast };
  };

  it("a rename is called a rename, keeps a permission that was turned off turned off, and ends in one line", async () => {
    const { confirm, done, toast } = await openWith(again("Deep work"), true);
    expect(text()).toContain("Rename Focus timer to Deep work?");
    expect(text()).not.toContain("can't check who made this file");
    await press("Rename");
    expect(confirm).toHaveBeenCalledWith("rev_again", ["storage.kv", "model"]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Focus timer is now Deep work");
    expect(document.querySelector("[data-testid=install-local]")).toBeNull();
    apps.value = [];
  });

  it("a permission that was taken back altogether stays off too", async () => {
    const { confirm } = await openWith(again("Focus timer"), true, [grant("model", "allow")]);
    expect(text()).toContain("Change the icon of Focus timer?");
    await press("Change icon");
    expect(confirm).toHaveBeenCalledWith("rev_again", ["storage.kv", "model"]);
    apps.value = [];
  });

  it("a package that asks for more is never called a rename, whatever sent it", async () => {
    await openWith(again("Deep work", [{ id: "net.fetch", reason: "Weather", autoGranted: false }]), true);
    expect(text()).not.toContain("Rename");
    expect(text()).toContain("Update Deep work?");
    expect(text()).toContain("Added access is marked.");
    apps.value = [];
  });

  it("an ordinary update of an app that is here says Update, and still ends with a way to open it", async () => {
    await openWith(again("Focus timer"), false);
    expect(text()).toContain("Update Focus timer?");
    await press("Update");
    expect(document.querySelector("[data-testid=install-local]")).not.toBeNull();
    apps.value = [];
  });
});

describe("Library · publish", () => {
  const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { email: "me@x.test" }, orgs: [] }] } as never;
  const INFO = { appId: "dev.acme.notes", name: "Notes", version: "1.0.0", publisher: "Acme", sha256: "x", capabilities: [{ id: "storage.kv", label: "Keep its own data", autoGranted: true }, { id: "net.fetch", label: "Reach the internet", reason: "Sync", autoGranted: false }] };
  beforeEach(() => { vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never); });

  const mount = async (t: unknown = tree, onClose = () => {}) => act(async () => { render(h(PublishDialog, { tree: t as never, onClose, goAccounts: () => {} }), env.root); });
  const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const text = () => document.body.textContent ?? "";
  const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => act(async () => { must(btn(label)).click(); });
  const type = async (v: string) => act(async () => {
    const i = document.body.querySelector("input")!; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true }));
  });

  describe("publish flow", () => {
    it("asks to connect a portal when there is no account", async () => {
      await mount({ active: {}, local: [], accounts: [] });
      expect(text()).toContain("Connect a portal first");
    });

    it("blocks Continue on a bad package path", async () => {
      await mount();
      expect(text()).toContain("Step 1 of 4");
      await click("Continue");
      expect(text()).toContain("Step 1 of 4");
      expect(document.body.querySelector("[role=alert], .mini-field-error, [aria-invalid=true]")).not.toBeNull();
    });

    it("walks forward and back", async () => {
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); expect(text()).toContain("Step 2 of 4");
      await click("Continue"); expect(text()).toContain("Step 3 of 4");
      await click("Looks right"); expect(text()).toContain("Step 4 of 4");
      expect(text()).toContain("/tmp/notes-1.0.0.minipkg");
      await click("Back"); expect(text()).toContain("Step 3 of 4");
      await click("Back"); await click("Back");
      expect((document.body.querySelector("input") as HTMLInputElement).value).toBe("/tmp/notes-1.0.0.minipkg");
    });

    it("submits and shows the status", async () => {
      const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } });
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue"); await click("Looks right");
      await click("Publish");
      expect(pub).toHaveBeenCalledWith({ path: "/tmp/notes-1.0.0.minipkg", account: "acc1", scope: { kind: "user" } });
      expect(btn("Done")).toBeDefined();
    });

    it("submits one reviewed listing and stays open until its confirmation", async () => {
      let confirm!: (result: Awaited<ReturnType<typeof api.publish>>) => void;
      const pending = new Promise<Awaited<ReturnType<typeof api.publish>>>(resolve => { confirm = resolve; });
      const pub = vi.spyOn(api, "publish").mockReturnValue(pending);
      const close = vi.fn();
      await mount(tree, close);
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue"); await click("Looks right");
      const publish = btn("Publish")!;
      const back = btn("Back")!;
      const closeIcon = env.root.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
      await act(() => { publish.click(); publish.click(); back.click(); closeIcon.click(); });
      try {
        expect(pub).toHaveBeenCalledExactlyOnceWith({ path: "/tmp/notes-1.0.0.minipkg", account: "acc1", scope: { kind: "user" } });
        expect(close).not.toHaveBeenCalled();
        expect(text()).toContain("Step 4 of 4");
        expect(btn("Publishing…")?.disabled).toBe(true);
      } finally { await act(async () => { confirm({ listing: { status: "approved" } }); await pending; }); }
      await vi.waitFor(() => expect(btn("Done")).toBeDefined());
      expect(pub).toHaveBeenCalledTimes(1);
    });

    it("treats a response without a listing status as unconfirmed", async () => {
      const pub = vi.spyOn(api, "publish").mockResolvedValue({});
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue"); await click("Looks right");
      await click("Publish");
      expect(text()).toContain("Publication not confirmed");
      expect(text()).not.toContain("Published.");
      expect(btn("Publish")).toBeUndefined();
      expect(pub).toHaveBeenCalledTimes(1);
    });

    it("shows the error on the last step and stays there", async () => {
      vi.spyOn(api, "publish").mockRejectedValue(new Error("portal refused"));
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue"); await click("Looks right");
      await click("Publish");
      expect(text()).toContain("Step 4 of 4");
      expect(text()).toContain("portal refused");
    });

    const org = { id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "Platform", role: "admin", projects: [] }] };
    const tree2 = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;

    it("offers the scopes as option cards and moves with the arrow keys", async () => {
      await mount(tree2);
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue");
      const group = document.body.querySelector("[role=radiogroup]") as HTMLElement;
      const cards = [...group.querySelectorAll("[role=radio]")] as HTMLElement[];
      expect(cards.length).toBe(3);
      expect(cards.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
      expect(cards[0].textContent).toContain("Just me");
      expect(cards[0].textContent).toContain("Only you can install it.");
      await act(async () => { cards[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
      const now = [...group.querySelectorAll("[role=radio]")] as HTMLElement[];
      expect(now.map((c) => c.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
      expect(now.map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
      await act(async () => { now[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
      expect((group.querySelectorAll("[role=radio]")[0] as HTMLElement).getAttribute("aria-checked")).toBe("true");
    });

    it("shows what the package can use and names the submit after it", async () => {
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue");
      expect(api.inspectPackage).toHaveBeenCalledWith("/tmp/notes-1.0.0.minipkg");
      expect(text()).toContain("What Notes can use");
      expect(text()).toContain("net.fetch");
      expect(text()).toContain("You'll see the status in My listings.");
      await click("Looks right");
      expect(text()).toContain("Submit Notes 1.0.0?");
    });

    it("carries on when the package cannot be read", async () => {
      vi.spyOn(api, "inspectPackage").mockRejectedValue(new Error("Package file not found."));
      await mount();
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue");
      expect(text()).toContain("could not read the package's permissions");
      await click("Looks right");
      expect(text()).toContain("Submit notes-1.0.0.minipkg?");
    });

    it("hands over to My listings after a submit", async () => {
      vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "pending" } });
      const closed = vi.fn(); const sent = vi.fn();
      await act(async () => { render(h(PublishDialog, { tree: tree as never, onClose: closed, goAccounts: () => {}, onSubmitted: sent }), env.root); });
      await type("/tmp/notes-1.0.0.minipkg");
      await click("Continue"); await click("Continue"); await click("Looks right");
      await click("Publish");
      expect(closed).toHaveBeenCalled();
      expect(sent).toHaveBeenCalledWith("acc1", expect.objectContaining({ status: "pending" }));
    });
  });

  describe("my listings", () => {
    const raw = { listings: [
      { id: "l1", packageId: "p1", name: "Focus timer", version: "0.1.0", scope: { kind: "workspace", id: "ws1" }, status: "pending", requestedBy: { id: "u1" }, requestedAt: 3 },
      { id: "l2", packageId: "p2", name: "Quick commands", version: "0.1.0", scopeKind: "org", status: "rejected", requestedBy: "u1", requestedAt: 2, note: "Remove Run programs" },
      { id: "l3", packageId: "p3", name: "Other", version: "1.0.0", scopeKind: "org", status: "approved", requestedBy: "u2", requestedAt: 5 },
      { id: "l4", packageId: "p4", name: "Gradient charts", version: "0.7.0", scopeKind: "org", status: "approved", requestedBy: "u1", requestedAt: 1 },
    ] };
    const org = { id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "Platform", role: "admin", projects: [] }] };
    const t = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;

    it("keeps only the caller's rows, newest first, and counts them by status", () => {
      const rows = myListingRows(raw, "u1");
      expect(rows.map((r) => r.id)).toEqual(["l1", "l2", "l4"]);
      expect(listingCounts(rows)).toEqual({ pending: 1, approved: 1, rejected: 1, withdrawn: 0 });
    });

    it("shows chips with counts and rows, and filters by chip", async () => {
      const call = vi.spyOn(api, "portal").mockResolvedValue(raw);
      await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), env.root); });
      await flush();
      expect(call).toHaveBeenCalledWith("acc1", "GET", "orgs/org1/listings");
      const chips = [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());
      expect(chips).toEqual(expect.arrayContaining(["Pending 1", "Approved 1", "Sent back 1", "Withdrawn 0"]));
      expect(text()).toContain("Focus timer 0.1.0");
      expect(text()).not.toContain("Other 1.0.0");
      expect(text()).toContain("Remove Run programs");
      await click("Sent back 1");
      expect(text()).toContain("Quick commands 0.1.0");
      expect(text()).not.toContain("Focus timer 0.1.0");
    });

    it("checks listings without implying an unconfirmed publication succeeded or failed", async () => {
      const portal = vi.spyOn(api, "portal").mockResolvedValue({ listings: [] });
      const publish = vi.spyOn(api, "publish");
      await act(() => render(h(MyListings, { tree: t, account: "acc1", onClose: () => {},
        outcome: { status: "unknown", text: "Portal did not confirm the status." },
      }), env.root));
      await flush();
      expect(text()).toContain("Publication not confirmed");
      expect(text()).toContain("No listing was returned");
      expect(text()).not.toContain("Nothing published yet");
      expect(portal).toHaveBeenCalledExactlyOnceWith("acc1", "GET", "orgs/org1/listings");
      expect(publish).not.toHaveBeenCalled();
    });

    it("hides the first account's rows and publication notice while checking another account", async () => {
      const sharedOrg = { ...org };
      const accounts = [{ id: "acc1", portalUrl: "https://first.example", user: { id: "u1", email: "first@fixture.test" }, orgs: [sharedOrg] }, { id: "acc2", portalUrl: "https://second.example", user: { id: "u2", email: "second@fixture.test" }, orgs: [sharedOrg] }];
      let finish!: () => void;
      const held = new Promise((_, reject) => { finish = () => reject(new Error("Second account offline")); });
      void held.catch(() => {});
      const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(raw).mockReturnValueOnce(held).mockResolvedValueOnce({ listings: [] });
      await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, account: "acc1",
        outcome: { status: "pending", text: "First account submitted." }, onClose: () => {},
      }), env.root));
      await vi.waitFor(() => expect(text()).toContain("Focus timer"));
      expect(text()).toContain("First account submitted.");
      const account = env.root.querySelector("select")!;
      await act(() => { account.value = "acc2"; account.dispatchEvent(new Event("change", { bubbles: true })); });
      try {
        expect(text()).not.toContain("Focus timer");
        expect(text()).not.toContain("First account submitted.");
      } finally { await act(() => finish()); }
      await vi.waitFor(() => expect(text()).toContain("Mini cannot load your listings"));
      expect(text()).not.toContain("Focus timer");
      await act(() => env.root.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      await vi.waitFor(() => expect(text()).toContain("Nothing published yet"));
      expect(portal.mock.calls.map(([account, method]) => [account, method])).toEqual([["acc1", "GET"], ["acc2", "GET"], ["acc2", "GET"]]);
    });

    it("does not claim nothing was published when one organisation did not answer", async () => {
      const accounts = [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@fixture.test" },
        orgs: [org, { ...org, id: "org2" }] }];
      let available = false;
      const portal = vi.spyOn(api, "portal").mockImplementation(async (_account, _method, path) => {
        if (path.includes("/org2/")) {
          if (!available) throw new Error("Second organisation unavailable");
          return raw;
        }
        return { listings: [] };
      });
      await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, onClose: () => {} }), env.root));
      await flush();
      expect(text()).not.toContain("Nothing published yet");
      expect(text()).toContain("Some listings couldn’t be checked");
      expect(text()).not.toContain("Focus timer");
      available = true;
      await click("Retry listing check");
      await vi.waitFor(() => expect(text()).toContain("Focus timer"));
      expect(text()).not.toContain("Some listings couldn’t be checked");
      expect(portal.mock.calls.map(([, method, path]) => [method, path])).toEqual([
        ["GET", "orgs/org1/listings"], ["GET", "orgs/org2/listings"],
        ["GET", "orgs/org1/listings"], ["GET", "orgs/org2/listings"],
      ]);
    });

    it.each([["missing", {}], ["not an array", { listings: null }]] as const)(
      "lets My listings retry when the response array is %s",
      async (_shape, unreadable) => {
        const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(unreadable).mockResolvedValueOnce({ listings: [] });
        const publish = vi.spyOn(api, "publish").mockRejectedValue(new Error("Unexpected publish from a read"));
        const open = () => h(MyListings, { tree: t, account: "acc1", onClose: () => {} });
        await act(() => render(open(), env.root));
        await flush();
        expect(text()).not.toContain("Nothing published yet");
        expect(text()).toContain("Mini cannot load your listings");
        await click("Try again");
        await vi.waitFor(() => expect(text()).toContain("Nothing published yet"));
        expect(text()).not.toContain("Mini cannot load your listings");
        expect(portal.mock.calls).toEqual([
          ["acc1", "GET", "orgs/org1/listings"],
          ["acc1", "GET", "orgs/org1/listings"],
        ]);
        expect(publish).not.toHaveBeenCalled();
      },
    );

    it("keeps confirmed My listings rows when another organisation returns no listings array", async () => {
      const accounts = [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@fixture.test" },
        orgs: [org, { ...org, id: "org2" }] }];
      let available = false;
      const later = { ...raw.listings[0], id: "l5", name: "Teammate checklist" };
      const portal = vi.spyOn(api, "portal").mockImplementation(async (_account, _method, path) => {
        if (path === "orgs/org1/listings") return raw;
        if (path === "orgs/org2/listings") return available ? [later] : {};
        throw new Error("Unexpected fixture path");
      });
      const publish = vi.spyOn(api, "publish").mockRejectedValue(new Error("Unexpected publish from a read"));
      await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, onClose: () => {} }), env.root));
      await flush();
      expect(text()).toContain("Focus timer 0.1.0");
      expect(text()).not.toContain("Teammate checklist");
      expect(text()).toContain("Some listings couldn’t be checked");

      available = true;
      await click("Retry listing check");
      await vi.waitFor(() => expect(text()).toContain("Teammate checklist 0.1.0"));
      expect(text()).toContain("Focus timer 0.1.0");
      expect(text()).not.toContain("Some listings couldn’t be checked");
      expect(portal.mock.calls).toEqual([
        ["acc1", "GET", "orgs/org1/listings"], ["acc1", "GET", "orgs/org2/listings"],
        ["acc1", "GET", "orgs/org1/listings"], ["acc1", "GET", "orgs/org2/listings"],
      ]);
      expect(publish).not.toHaveBeenCalled();
    });

    it("treats a legacy bare empty array as a confirmed empty listing read", async () => {
      const portal = vi.spyOn(api, "portal").mockResolvedValue([]);
      await act(() => render(h(MyListings, { tree: t, onClose: () => {} }), env.root));
      await flush();
      expect(text()).toContain("Nothing published yet");
      expect(text()).not.toContain("Mini cannot load your listings");
      expect(portal).toHaveBeenCalledExactlyOnceWith("acc1", "GET", "orgs/org1/listings");
    });

    it("says so when nothing was published, and when the portal fails", async () => {
      vi.spyOn(api, "portal").mockResolvedValue({ listings: [] });
      await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), env.root); });
      await flush();
      expect(text()).toContain("Nothing published yet");
      act(() => render(null, env.root));
      vi.spyOn(api, "portal").mockRejectedValue(new Error("offline"));
      await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), env.root); });
      await flush();
      expect(text()).toContain("Mini cannot load your listings");
    });
  });
});

describe("Library · publish choose", () => {
  const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [{ id: "org1", name: "Acme", role: "owner", workspaces: [] }] }] } as never;
  const INFO = { appId: "com.acme.quick", name: "Quick commands", version: "0.1.0", publisher: "Acme", sha256: "x", capabilities: [] };
  beforeEach(() => { localStorage.clear(); vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never); });
  const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const text = () => document.body.textContent ?? "";
  const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { btn(label)?.click(); }); await flush(); };

  describe("the packages to choose from", () => {
    it("keeps package paths newest first, without repeats or other paths, up to the limit", () => {
      rememberPackage("/b/one.minipkg"); rememberPackage("/b/two.minipkg"); rememberPackage("/b/one.minipkg");
      rememberPackage("relative.minipkg"); rememberPackage("/b/notes.txt");
      expect(recentPackages()).toEqual(["/b/one.minipkg", "/b/two.minipkg"]);
      for (let i = 0; i < 10; i++) rememberPackage(`/b/p${i}.minipkg`);
      expect(recentPackages()).toHaveLength(MAX_RECENT_PACKAGES);
      localStorage.setItem(RECENT_PACKAGES_KEY, "{not json");
      expect(recentPackages()).toEqual([]);
    });

    it("step 1 lists them; choosing one fills the path and goes on with it", async () => {
      rememberPackage("/builds/notes-1.0.0.minipkg");
      rememberPackage("/builds/quick-0.1.0.minipkg");
      const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "pending" } });
      await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), env.root); });
      const list = document.querySelector("[data-testid=publish-recent]") as HTMLElement;
      expect(list.textContent).toContain("quick-0.1.0.minipkg");
      expect(list.textContent).toContain("notes-1.0.0.minipkg");
      const row = [...list.querySelectorAll("[role=radio]")].find((r) => r.textContent?.includes("notes-1.0.0")) as HTMLElement;
      await act(async () => { row.click(); });
      expect((document.querySelector("input") as HTMLInputElement).value).toBe("/builds/notes-1.0.0.minipkg");
      expect(row.getAttribute("aria-checked")).toBe("true");
      await click("Continue"); await click("Continue"); await click("Looks right");
      await click("Publish");
      expect(pub).toHaveBeenCalledWith(expect.objectContaining({ path: "/builds/notes-1.0.0.minipkg" }));
      expect(recentPackages()[0]).toBe("/builds/notes-1.0.0.minipkg");
      expect(document.querySelector("[data-testid=publish-listings-pointer]")?.textContent).toContain("My listings");
    });

    it("with nothing used before, there is no list and the path is typed", async () => {
      await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), env.root); });
      expect(document.querySelector("[data-testid=publish-recent]")).toBeNull();
      expect(text()).toContain("Choose a package to publish, or type its path.");
    });
  });

  describe("Resubmit after Sent back", () => {
    const raw = { listings: [
      { id: "l1", packageId: "com.acme.focus", name: "Focus timer", version: "0.1.0", scopeKind: "org", status: "pending", requestedBy: "u1", requestedAt: 3 },
      { id: "l2", packageId: "com.acme.quick", name: "Quick commands", version: "0.1.0", scopeKind: "org", status: "rejected", requestedBy: "u1", requestedAt: 2, note: "Remove Run programs" },
    ] };

    it("only a sent-back listing offers Resubmit, and only where Publish can open", async () => {
      vi.spyOn(api, "portal").mockResolvedValue(raw);
      const resubmit = vi.fn();
      await act(async () => { render(h(MyListings, { tree, onClose: () => {}, onResubmit: resubmit }), env.root); });
      await flush();
      expect(text()).toContain("Sent back");
      expect(text()).not.toContain("Rejected");
      const buttons = [...document.body.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Resubmit…");
      expect(buttons).toHaveLength(1);
      expect(buttons[0]?.getAttribute("aria-label")).toBe("Resubmit Quick commands");
      await act(async () => { buttons[0]?.click(); });
      expect(resubmit).toHaveBeenCalledWith(expect.objectContaining({ id: "l2", version: "0.1.0" }), "acc1");
      act(() => render(null, env.root));
      await act(async () => { render(h(MyListings, { tree, onClose: () => {} }), env.root); });
      await flush();
      expect(btn("Resubmit…")).toBeUndefined();
    });

    it("Publish names what was sent back and why, and warns about the same version", async () => {
      await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {}, initialAccount: "acc1",
        resubmit: { name: "Quick commands", version: "0.1.0", packageId: "com.acme.quick", note: "Remove Run programs" } }), env.root); });
      expect(text()).toContain("Resubmit Quick commands");
      expect(text()).toContain("Quick commands 0.1.0 was sent back");
      expect(text()).toContain("Remove Run programs");
      const i = document.querySelector(".mini-dialog input, input") as HTMLInputElement;
      await act(async () => { i.value = "/builds/quick-0.1.0.minipkg"; i.dispatchEvent(new Event("input", { bubbles: true })); });
      await click("Continue"); await click("Continue");
      expect(text()).toContain("Same version as the one sent back");
    });
  });
});

describe("Library · review cells", () => {
  beforeEach(() => { resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

  const review: InstallReview = {
    reviewId: "rev_1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
    capabilities: [
      { id: "storage.kv", autoGranted: true },
      { id: "host.pty", reason: "Run your build", autoGranted: false },
      { id: "net.fetch", constraints: { hosts: ["api.example.com"] }, autoGranted: false },
    ],
  };

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const cell = (name: string) => document.body.querySelector<HTMLElement>(`[data-testid="review-cells"] [data-cell="${name}"]`)?.textContent ?? "";

  async function openReview() {
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
    act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
    const cont = must([...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue"), "Continue button");
    await act(async () => { cont.click(); });
    await flush();
  }

  it("shows no cells with the lab off", async () => {
    await openReview();
    expect(document.body.querySelector('[data-testid="review-cells"]')).toBeNull();
  });

  it("ends an install review with What, Where, Cost and Undo, in that order", async () => {
    labTouch.value = true;
    await openReview();
    const dl = must(document.body.querySelector<HTMLElement>('[data-testid="review-cells"]'), "review cells");
    expect(dl.tagName).toBe("DL");
    expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(cell("what")).toContain("Install Terminal Buddy");
    expect(cell("what")).toContain("3 areas, 1 sensitive");
    expect(cell("where")).toContain("Library · just you");
    expect(cell("cost")).toBe("CostFree");
    expect(cell("undo")).toContain("Uninstall any time");
    expect(cell("undo")).toContain("What it does with its access stays done.");
  });

  it("follows the tiles as the person switches one off, and still grants only on Install", async () => {
    labTouch.value = true;
    const confirm = vi.spyOn(api, "confirmInstall");
    await openReview();
    act(() => must(document.body.querySelector<HTMLButtonElement>('[data-cap="host.pty"]'), "host.pty tile").click());
    expect(cell("what")).toContain("2 areas");
    expect(cell("what")).not.toContain("sensitive");
    act(() => must(document.body.querySelector<HTMLButtonElement>('[data-cap="net.fetch"]'), "net.fetch tile").click());
    // Only its own storage is left: uninstalling takes all of it back.
    expect(cell("what")).toContain("1 area");
    expect(cell("undo")).toContain("reinstalling brings it back");
    expect(cell("undo")).not.toContain("stays done");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("says what an update adds and that Mini keeps the version before for 24 hours", () => {
    labTouch.value = true;
    const upd: InstallReview = {
      ...review, capabilities: [...review.capabilities, { id: "host.process", autoGranted: false }, { id: "model", autoGranted: false }],
      update: { from: "0.9.2", added: [{ id: "host.process", change: "new" }, { id: "net.fetch", change: "wider" }] },
    };
    act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2" } as never }, review: upd, lines: reviewLines(upd), tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), env.root));
    expect(cell("what")).toContain("Terminal Buddy 1.0.0");
    expect(cell("what")).toContain("+1 area, 1 reaches further");
    expect(cell("cost")).toContain("Using AI models may cost tokens");
    // Mini keeps the version before ready for 24 hours (LIB-10), so the cell no longer says it can't go back.
    expect(cell("undo")).toContain("Keeps 0.9.2 for 24 hours");
    expect(cell("undo")).toContain("If 1.0.0 fails to start, Mini goes back to 0.9.2");
    expect(cell("undo")).toContain("Revoke the new access any time on its Library page");
  });

  it("names the actions an agent would be asked about less, and only then", () => {
    const draw = (asksLess?: string[]) => act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2" } as never },
      review: { ...review, update: { from: "0.9.2", added: [{ id: "agent.asks", change: "new" }] }, ...(asksLess ? { asksLess } : {}) } as InstallReview,
      lines: reviewLines(review), tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), env.root));
    const warning = () => document.body.querySelector('[data-testid="asks-less-review"]');
    draw(["Delete a file", "Send a message"]);
    expect(warning()?.textContent).toContain("Your agent would ask you less.");
    expect([...(warning()?.querySelectorAll("li") ?? [])].map((l) => l.textContent)).toEqual(["Delete a file", "Send a message"]);
    draw();
    expect(warning()).toBeNull();
  });

  it("says a linked dev folder's update can't step back from here", () => {
    labTouch.value = true;
    const upd: InstallReview = { ...review, update: { from: "0.9.2", added: [] } };
    act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2", source: "dev" } as never }, review: upd, lines: reviewLines(upd), tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), env.root));
    expect(cell("undo")).toContain("Can't go back to 0.9.2");
  });

  it("says an update that adds nothing adds nothing", () => {
    const lines = touchLines(reviewLines({ ...review, update: { from: "0.9.2", added: [] } }));
    const c = reviewCells({ lines, name: "Terminal Buddy", version: "1.0.0", where: "Just me", scopeKind: "user", updating: { from: "0.9.2" } });
    expect(c.what.sub).toBe("No new access");
    expect(c.undo.sub).toBe("Revoke any access any time on its Library page");
  });

  it("says a replace can't be undone, and names everyone for a shared scope", () => {
    const lines = touchLines(reviewLines(review));
    const c = reviewCells({ lines, name: "Terminal Buddy", version: "1.0.0", where: "Atlas Platform", scopeKind: "org", replaces: { name: "Old Buddy" } });
    expect(c.what.text).toBe("Replace Old Buddy");
    expect(c.where.text).toBe("Library · everyone in Atlas Platform");
    expect(c.undo).toMatchObject({ state: "no", text: "Can't be undone" });
  });

  it("says when an app asks for nothing", () => {
    const c = reviewCells({ lines: [], name: "Clock", version: "1.0.0", where: "Just me", scopeKind: "user" });
    expect(c.what.sub).toBe("Asks for no access");
    expect(c.undo.state).toBe("undoable");
  });
});
