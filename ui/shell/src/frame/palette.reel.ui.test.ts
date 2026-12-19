// @vitest-environment happy-dom
// Reel (Labs: labs.reel): with the lab on, the command bar's first word rolls (⌥↑ / ⌥↓, a click or the wheel) to pick
// where to look; a pill says the search is running, and what a stop finds lands as cards labelled with their app. With
// the lab off the palette has no reel and asks every source as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labReel, labWipe } from "../state/labs";
import { readRecentThemes } from "../state/themeWipeShell";
import { Palette } from "./Palette";
import { applyThemePack, packById, setThemePack, themePackCss, themePackPref, type ThemePack } from "../state/themePack";
import { drawnPack, setPackStrength } from "../state/packStrength";

const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";
const HOST_ACTIONS = [
  { id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
  { id: "browser.tabs.list.v1", title: "List tabs", sideEffect: "none", handler: "worker", appId: BROWSER, appName: "Browser" },
];
const OUT: Record<string, unknown> = {
  "notes.search.v1": { notes: [{ id: "n1", title: "Plan for launch" }, { id: "n2", title: "Plan B" }] },
  "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Plan board", url: "https://plan.example" }] },
};
const invoke = vi.fn(async (r: { action: string }) => ({ status: "ok", output: OUT[r.action], invocation: "i" }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: (r: { action: string }) => invoke(r) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
/** The one element `sel` matches; a test fails here when it is missing. */
const one = <T extends Element = HTMLElement>(sel: string): T => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const input = () => one<HTMLInputElement>(".pal-head input");
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string, alt = true) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: alt, bubbles: true })); }); await flush(); };
const word = () => root.querySelector(".pal-reel-on")?.textContent;
const pill = () => root.querySelector(".pal-reel-pill")?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
  layout.value = emptyLayout();
  labBar.value = false;
  labReel.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labReel.value = false;
  paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("reel: switch off", () => {
  it("has no reel, no pill and no hint, and ⌥↓ only moves the selection", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(".pal-reel")).toBeNull();
    expect(one(".pal-foot").textContent).not.toContain("where to look");
    await type("plan");
    expect(pill()).toBeNull();
    await key("ArrowDown");
    expect(root.querySelector(".pal-reel")).toBeNull();
    await wait(220);
    expect(root.querySelector(".pal-reel-card")).toBeNull();
    expect(new Set(invoke.mock.calls.map((c) => c[0].action))).toEqual(new Set(["notes.search.v1", "browser.tabs.list.v1"]));
  });
});

describe("reel: switch on", () => {
  beforeEach(() => { labReel.value = true; });

  it("rolls through the places installed apps answer for, both ways, wrapping", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(word()).toBe("Everywhere");
    expect(one(".pal-foot").textContent).toContain("where to look");
    await key("ArrowDown");
    expect(word()).toBe("Tabs");
    expect(one(".pal-reel").getAttribute("data-dir")).toBe("down");
    await key("ArrowDown");
    expect(word()).toBe("Notes");
    await key("ArrowDown");
    expect(word()).toBe("Themes");
    await key("ArrowDown");
    expect(word()).toBe("Everywhere");
    await key("ArrowUp");
    expect(word()).toBe("Themes");
    expect(one(".pal-reel").getAttribute("data-dir")).toBe("up");
    act(() => { one<HTMLButtonElement>(".pal-reel").click(); }); await flush();
    expect(word()).toBe("Everywhere");
  });

  it("shows the search running, asks only that place, then lands its finds as cards under the app's name", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await key("ArrowUp"); // Everywhere → Themes (wraps backwards)
    await key("ArrowUp"); // → Notes
    expect(word()).toBe("Notes");
    await type("plan");
    expect(pill()).toBe("Searching Notes…");
    expect(root.querySelector(".pal-reel-spin")).not.toBeNull();
    await wait(220);
    expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["notes.search.v1"]);
    const cards = [...root.querySelectorAll(".pal-reel-card")];
    expect(cards.map((c) => c.querySelector(".a")?.textContent)).toEqual(["Plan for launch", "Plan B"]);
    expect(cards.map((c) => c.querySelector(".pal-reel-owner")?.textContent)).toEqual(["Notes", "Notes"]);
    expect((cards[1] as HTMLElement).style.getPropertyValue("--reel-delay")).not.toBe("");
    expect(pill()).toBe("2 found in Notes");
    // Only the place's finds: no apps, views or actions rows.
    expect(root.querySelectorAll(".pal-item:not(.pal-reel-card)").length).toBe(0);
  });

  it("rolling back to Everywhere is the palette as before, with the pill only while it searches", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type("plan");
    expect(pill()).toBe("Searching…");
    await wait(220);
    expect(pill()).toBeNull();
    expect(root.querySelector(".pal-reel-card")).toBeNull();
    expect(new Set(invoke.mock.calls.map((c) => c[0].action))).toEqual(new Set(["notes.search.v1", "browser.tabs.list.v1"]));
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("does not keep a theme when Return confirms IME input (%o)", async (init) => {
    setThemePack(null); applyThemePack(null);
    try {
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp");
      await type("night");
      expect(pill()).toBe("Trying Night · ↵ keep · esc put back");
      const confirm = new KeyboardEvent("keydown", { ...init, key: "Enter", bubbles: true, cancelable: true });
      act(() => { input().dispatchEvent(confirm); }); await flush();
      expect(themePackPref.value).toBeNull();
      expect(paletteOpen.value).toBe(true);
      expect(confirm.defaultPrevented).toBe(false);
      await key("Enter", false);
      expect(themePackPref.value).toBe("night");
    } finally { setThemePack(null); applyThemePack(null); }
  });

  it("on Themes, typing words that match no card, or turning the lab off, puts back the theme in use", async () => {
    setThemePack(null); applyThemePack(null);
    const html = document.documentElement;
    try {
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp");
      await type("night"); await wait(150);
      expect(html.getAttribute("data-theme-pack")).toBe("night");
      await type("night zzzzqq"); await wait(150);
      expect(html.getAttribute("data-theme-pack")).toBeNull();
      await type("night"); await wait(150);
      expect(html.getAttribute("data-theme-pack")).toBe("night");
      act(() => { labReel.value = false; }); await wait(150);
      expect(html.getAttribute("data-theme-pack")).toBeNull();
      expect(themePackPref.value).toBeNull();
    } finally { setThemePack(null); applyThemePack(null); }
  });

  it("on Themes, the theme in use keeps its strength while its own card is tried, and a card is tried at that strength", async () => {
    setThemePack("night"); setPackStrength("low"); applyThemePack(drawnPack("night"));
    const css = () => document.getElementById("mini-theme-pack")?.textContent ?? "";
    const night = packById("night");
    try {
      const lowCss = css();
      expect(lowCss).not.toBe("");
      expect(lowCss).not.toBe(themePackCss(night as ThemePack)); // low really differs from the pack as written
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp");
      await type("night"); await wait(200);
      expect(css()).toBe(lowCss);
    } finally { setPackStrength("medium"); setThemePack(null); applyThemePack(null); }
  });

  it.each(["keep looking", "roll away", "close"] as const)("deferred Themes paint after the keyboard choice to %s", async (choice) => {
    setThemePack(null); applyThemePack(null);
    const html = document.documentElement;
    const motion = html.getAttribute("data-motion");
    const ownTransition = Object.getOwnPropertyDescriptor(document, "startViewTransition");
    const updates: Array<() => void> = [];
    html.setAttribute("data-motion", "full");
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: (update: () => void) => { updates.push(update); },
    });
    try {
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp"); // Everywhere → Themes
      await wait(130); // let the initially selected Mini card settle
      for (const update of updates.splice(0)) act(update);

      await type("night"); await wait(130);
      expect(pill()).toBe("Trying Night · ↵ keep · esc put back");
      expect(updates).toHaveLength(1);
      const paint = updates.shift();
      if (!paint) throw new Error("Expected the deferred Night preview");
      expect(html.getAttribute("data-theme-pack")).toBeNull();

      if (choice === "roll away") {
        const field = input();
        await key("ArrowDown"); // Themes → Everywhere
        expect(word()).toBe("Everywhere");
        expect(document.activeElement === field).toBe(true);
      } else if (choice === "close") {
        await key("Escape", false);
        expect(paletteOpen.value).toBe(false);
        act(() => render(null, root));
      }

      act(paint); await flush();
      expect(html.getAttribute("data-theme-pack")).toBe(choice === "keep looking" ? "night" : null);
      expect(themePackPref.value).toBeNull();
    } finally {
      if (ownTransition) Object.defineProperty(document, "startViewTransition", ownTransition);
      else Reflect.deleteProperty(document, "startViewTransition");
      if (motion === null) html.removeAttribute("data-motion");
      else html.setAttribute("data-motion", motion);
      setThemePack(null); applyThemePack(null);
    }
  });

  it("on Themes, moving through the cards tries each theme on, Return keeps it, and closing puts back the one in use", async () => {
    setThemePack(null); applyThemePack(null);
    const html = document.documentElement;
    try {
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp"); // Everywhere → Themes
      expect(word()).toBe("Themes");
      const names = [...root.querySelectorAll(".pal-reel-theme .a")].map((n) => n.textContent);
      expect(names[0]).toBe("Mini");
      expect(names).toContain("Night");
      expect(one(".pal-reel-theme .pal-reel-owner").textContent).toBe("Mini's own · In use");
      expect(pill()).toBe("Mini is in use");
      expect(invoke).not.toHaveBeenCalled();
      // Narrow to Night and try it on: the window takes its colours after a moment, and nothing is saved.
      await type("night");
      await wait(150);
      expect(pill()).toBe("Trying Night · ↵ keep · esc put back");
      expect(html.getAttribute("data-theme-pack")).toBe("night");
      expect(themePackPref.value).toBeNull();
      // Closing without Return puts Mini's own look back.
      act(() => render(null, root)); await flush();
      expect(html.getAttribute("data-theme-pack")).toBeNull();
      // Return keeps it.
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp");
      await type("night");
      await wait(150);
      await key("Enter", false);
      expect(themePackPref.value).toBe("night");
    } finally {
      setThemePack(null); applyThemePack(null);
    }
  });

  it("with Theme wipe on too, Return sweeps the theme in by the gallery's path and the window ends in it", async () => {
    setThemePack(null); applyThemePack(null);
    labWipe.value = true;
    const html = document.documentElement;
    try {
      act(() => render(h(Palette, {}), root)); await flush();
      await key("ArrowUp");
      await type("night");
      await wait(150);
      await key("Enter", false);
      await flush();
      act(() => render(null, root)); await flush();
      expect(themePackPref.value).toBe("night");
      expect(html.getAttribute("data-theme-pack")).toBe("night");
      // It joins the themes the Shift hold walks back through, as one chosen in the gallery does.
      expect(readRecentThemes()[0]).toBe("night");
    } finally {
      labWipe.value = false;
      setThemePack(null); applyThemePack(null);
    }
  });

  it("is not on outside the All scope", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    const apps = [...root.querySelectorAll<HTMLElement>(".scopes [role=radio], .scopes button")].find((b) => b.textContent === "Apps");
    if (!apps) throw new Error("no Apps scope");
    act(() => { apps.click(); }); await flush();
    expect(root.querySelector(".pal-reel")).toBeNull();
  });
});
