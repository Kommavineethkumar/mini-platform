// @vitest-environment happy-dom
// Library polish (Portal flows LIB-11, LIB-14, LIB-16, LIB-20, LIB-21), rendered: Installed rows say how often each app was opened,
// with Uninstall… for one not opened at all; an add-on's card says which app it adds to and its details draw the host's parts it
// fills; the Themes chip lists theme packs with a preview in each pack's own colours and "Use this theme" through Appearance; a
// widget's preview can be seen in Glass or Flat; and one "Don't suggest" button asks how far with a menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CatalogGrid } from "../library";
import { AppDetail } from "../library/AppDetail";
import { ThemeShelf, entryPack, themeOffer } from "../library/ThemeShelf";
import { InstalledUseLine } from "../library/InstalledUseLine";
import { KIND_CHIPS, filterCatalog, kindCounts, type RichEntry } from "../library/logic";
import { DontSuggest } from "../widgets/Suggested";
import { GalleryGrid } from "../widgets/Gallery";
import { apps } from "../../state/store";
import { usageInfo } from "../../state/usage";
import { installedPacks, setInstalledPacks, themePackPref } from "../../state/themePack";
import type { GalleryWidget } from "../../state/widgetsModel";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
  apps.value = []; usageInfo.value = null; themePackPref.value = null; installedPacks.value = [];
});

const entry = (name: string, o: Partial<RichEntry> & { manifest?: unknown } = {}): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);
/** The value, or the test fails here: what the next line reads must be on the page. */
const must = <T,>(x: T | null | undefined, what = "element"): T => { if (x === null || x === undefined) throw new Error(`missing ${what}`); return x; };
const buttons = (scope: ParentNode = document.body) => [...scope.querySelectorAll("button")];
const press = (label: string, scope: ParentNode = document.body) => { const b = buttons(scope).find((x) => x.textContent === label); act(() => { must(b, label).click(); }); };

// ---------------------------------------------------------------- LIB-11

describe("Installed: how often each app was opened (LIB-11)", () => {
  const DAY = 86_400_000;
  const NOW = Date.now();
  const app = (id: string, o: Record<string, unknown> = {}) => ({ id, installedAt: NOW - 30 * DAY, required: false, manifest: { name: id.toUpperCase(), views: [{}] }, ...o });
  const mount = (a: ReturnType<typeof app>, onRemove = vi.fn()) => { act(() => render(h(InstalledUseLine, { app: a as never, onRemove }), root)); return onRemove; };
  beforeEach(() => { usageInfo.value = { enabled: true, proactive: true, windowDays: 7, apps: [{ app: "term", opens: 30, actions: [] }, { app: "focus", opens: 15, actions: [] }] }; });

  it("says how many times in the counters' window, with a bar against the most-opened app", () => {
    mount(app("focus"));
    const line = must(root.querySelector('[data-testid="installed-use"]'));
    expect(line.textContent).toBe("Opened 15× in the last 7 days");
    expect((line.querySelector(".lib-use-fill") as HTMLElement).style.width).toBe("50%");
    expect(line.getAttribute("data-nudge")).toBeNull();
  });
  it("offers Uninstall… for an app not opened at all, which only asks for the usual confirmation", () => {
    const onRemove = mount(app("quick"));
    expect(root.textContent).toContain("Not opened in the last 7 days");
    const rm = must(root.querySelector<HTMLButtonElement>('[aria-label="Uninstall QUICK…"]'));
    const outer = vi.fn();
    root.addEventListener("click", outer);
    act(() => { rm.click(); });
    expect(onRemove).toHaveBeenCalledWith("quick");
    expect(outer).not.toHaveBeenCalled(); // the row's own click (open settings) is not run too
  });
  it("says nothing with counting off, for an app with no screen, or one too new to say 'not opened'", () => {
    mount(app("quick", { installedAt: NOW - DAY }));
    expect(root.querySelector('[data-testid="installed-use"]')).toBeNull();
    mount(app("term", { manifest: { name: "T", views: [] } }));
    expect(root.querySelector('[data-testid="installed-use"]')).toBeNull();
    usageInfo.value = { ...must(usageInfo.value), enabled: false };
    mount(app("term"));
    expect(root.querySelector('[data-testid="installed-use"]')).toBeNull();
  });
  it("puts the words under the bar in a narrow pane, not one or two words to a line beside it", () => {
    const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
    expect(css).toMatch(/^\.lib-use \{[^}]*flex-wrap: wrap;/m);
  });
  it("never nudges to remove an app the organisation requires", () => {
    mount(app("quick", { required: true }));
    expect(root.textContent).toContain("Not opened");
    expect(root.querySelector('[aria-label="Uninstall QUICK…"]')).toBeNull();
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
    act(() => render(h(CatalogGrid, { entries: [GITLENS, EDITOR], all: [GITLENS, EDITOR], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), root));
    const feet = [...root.querySelectorAll('[data-testid="adds-to"]')].map((f) => f.textContent);
    expect(feet).toEqual(["Adds to Editor"]);
  });
  it("names the host from the catalogue even when a filter hides it, and by id when nothing knows it", () => {
    const orphan = entry("Orphan", { kind: "plugin", extends: [{ app: "dev.gone.host", point: "x.y", range: "^1.0.0" }] } as never);
    act(() => render(h(CatalogGrid, { entries: [GITLENS, orphan], all: [GITLENS, EDITOR, orphan], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), root));
    expect([...root.querySelectorAll('[data-testid="adds-to"]')].map((f) => f.textContent)).toEqual(["Adds to Editor", "Adds to dev.gone.host"]);
  });
  it("the details draw the host app with the parts the add-on fills, named by the host's own slots", () => {
    act(() => render(h(AppDetail, { entry: GITLENS, all: [GITLENS, EDITOR], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root));
    const d = must(document.body.querySelector('[data-testid="addon-diagram"]'));
    expect(d.querySelector("figure")?.getAttribute("aria-label")).toBe("GitLens Lite adds to Editor");
    expect([...d.querySelectorAll(".lib-slot")].map((s) => s.textContent)).toEqual(["Panel · Blame", "Toolbar item · History", "Renderer · .diff files"]);
    expect(d.textContent).not.toContain("not installed");
  });
  it("an app's details draw no diagram", () => {
    act(() => render(h(AppDetail, { entry: EDITOR, all: [GITLENS, EDITOR], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root));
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
    act(() => render(h(ThemeShelf, { entries: [DUSK, HARBOR, ENGINE], onGet, onDetails: () => {}, toast: () => {} }), root));
    const cards = [...root.querySelectorAll("[data-theme-pack]")];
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
    act(() => render(h(ThemeShelf, { entries: [dusk], onGet: () => {}, onDetails: () => {}, toast }), root));
    press("Use this theme", root);
    expect(themePackPref.value).toBe("dusk-test");
    expect(toast).toHaveBeenCalledWith("Dusk is your theme. Change it in Settings › Appearance.");
    themePackPref.value = "dusk-test";
    act(() => render(h(ThemeShelf, { entries: [dusk], onGet: () => {}, onDetails: () => {}, toast }), root));
    expect(root.textContent).toContain("In use");
    expect(buttons(root).some((b) => b.textContent === "Use this theme")).toBe(false);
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
    act(() => render(h(AppDetail, { entry: DUSK, all: [DUSK], tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root));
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
    act(() => render(h(GalleryGrid, { widgets: [W], tree: undefined, toast: () => {} }), root));
    const pressFlat = () => {
      act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="More for Recent notes"]')).click());
      const row = must([...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find((x) => x.textContent?.includes("Preview without glass")));
      act(() => row.click());
    };
    expect(root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("glass");
    pressFlat();
    expect(root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("flat");
    expect(root.querySelector(".wg-stage")?.getAttribute("aria-label")).toBe("Preview of Recent notes with sample content, Small, flat");
    pressFlat();
    expect(root.querySelector(".wg-pv")?.getAttribute("data-look")).toBe("glass");
  });
});

// ---------------------------------------------------------------- LIB-21

describe("One 'Don't suggest' with a menu (LIB-21)", () => {
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
  it("a usage card asks: this one, or from my usage", async () => {
    const onPick = vi.fn();
    act(() => render(h(DontSuggest, { card: { source: "usage", appName: "Terminal" }, onPick }), root));
    expect(buttons(root).map((b) => b.textContent)).toEqual(["Don't suggest"]);
    await act(async () => { must(buttons(root)[0]).click(); });
    expect(rows().map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["This one", "From my usage"]);
    expect(onPick).not.toHaveBeenCalled();
    await act(async () => { must(rows()[1]).click(); });
    expect(onPick).toHaveBeenCalledWith("neverUsage");
    expect(rows()).toHaveLength(0);
  });
  it("an app's card asks: this one, or from that app", async () => {
    const onPick = vi.fn();
    act(() => render(h(DontSuggest, { card: { source: "app", appName: "Notes" }, onPick }), root));
    await act(async () => { must(buttons(root)[0]).click(); });
    expect(rows().map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["This one", "From Notes"]);
    await act(async () => { must(rows()[0]).click(); });
    expect(onPick).toHaveBeenCalledWith("neverThis");
  });
});
