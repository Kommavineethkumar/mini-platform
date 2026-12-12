// @vitest-environment happy-dom
// Liquid Glass's shell surfaces (liquid.css): the docked sidebar, the band's capsules and the stage carry `data-glass`
// for the native layer, the slide-over sheet does not, and nothing the look adds can reach Classic.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame, Gate } from "./Frame";
import { Sidebar } from "./Sidebar";
import { sidebarCollapsed, sidebarTransparency, winW } from "../state/store";
import { lookPref, reduceTransparency, setGlassSupported } from "../state/glass";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const here = dirname(fileURLToPath(import.meta.url));
let root: HTMLElement;
const glassOf = (selector: string) => {
  const el = root.querySelector<HTMLElement>(selector);
  return el && { glass: el.dataset.glass, id: el.dataset.glassId };
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; sidebarCollapsed.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  sidebarTransparency.value = null; lookPref.value = "classic"; setGlassSupported(false);
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

it("marks the docked sidebar, the band's capsules and the stage as glass", () => {
  act(() => render(h(Frame, {}), root));
  expect(glassOf(".shell > .sidebar:not(.sheet)")).toEqual({ glass: "", id: "sidebar" });
  expect(glassOf(".topband > .tb-lead")).toEqual({ glass: "", id: "band-lead" });
  expect(glassOf(".topband .tb-right")).toEqual({ glass: "", id: "band-right" });
  expect(glassOf(".island-wrap[data-presenter=\"builtin\"]")).toEqual({ glass: "", id: "island" });
  expect(glassOf("main.main")).toEqual({ glass: "", id: "stage" });
  // The stage holds pages and apps, so it carries the content floor (glassBridge.ts floorTint); the chrome gets the chrome floor.
  expect(root.querySelector<HTMLElement>("main.main")!.dataset.glassTint).toBe("content");
  expect(root.querySelector<HTMLElement>(".shell > .sidebar:not(.sheet)")!.dataset.glassTint).toBeUndefined();
  // With the sidebar full its toggle sits in the sidebar's own top row; the leading capsule groups the title; under Classic it has no box (styles.css).
  expect(root.querySelector(".sidebar .drag button.ib[aria-label$=\"sidebar\"]")).not.toBeNull();
});

it("lifts the chrome off the desktop with a shadow and leaves the stage flat", () => {
  act(() => render(h(Frame, {}), root));
  const depth = (selector: string) => root.querySelector<HTMLElement>(selector)?.dataset.glassDepth;
  for (const chrome of [".shell > .sidebar:not(.sheet)", ".topband > .tb-lead", ".topband .tb-right", ".island-wrap[data-presenter=\"builtin\"]"]) expect(depth(chrome), chrome).toBe("1");
  expect(root.querySelector("main.main[data-glass]")).not.toBeNull();
  expect(depth("main.main")).toBeUndefined();
});

it("outlines every glass panel of the shell with one edge, stronger under Increase Contrast", () => {
  const css = readFileSync(join(here, "liquid.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toMatch(/:root\[data-material="liquid"\] \.shell \[data-glass\] \{ box-shadow: var\(--lg-edge\); \}/);
  // No panel opts out of the edge: only the launcher strip's sidebar, which is not a floating panel, drops its shadow.
  const none = [...css.matchAll(/([^{}]+)\{[^}]*box-shadow: none[^}]*\}/g)].map((m) => m[1].trim()).filter((sel) => sel.includes("[data-glass]"));
  expect(none).toEqual([]);
  const edges = [...css.matchAll(/--lg-edge: 0 0 0 ([\d.]+)px rgba\((\d+),\d+,\d+,(\.\d+)\)/g)].map((m) => ({ width: Number(m[1]), ink: Number(m[2]), alpha: Number(m[3]) }));
  // Light and dark, then both again for the system's Increase Contrast and for Mini's own setting.
  expect(edges.map((e) => e.ink)).toEqual([0, 255, 0, 255, 0, 255]);
  for (const e of edges.slice(2)) { expect(e.width).toBeGreaterThan(edges[0].width); expect(e.alpha).toBeGreaterThan(edges[0].alpha); }
});

it("marks the first-run page and its Skip button as glass, so setup text is never on the bare wallpaper", () => {
  act(() => render(h(Gate, {}), root));
  expect(glassOf("main.setup-main")).toEqual({ glass: "", id: "stage" });
  expect(root.querySelector<HTMLElement>("main.setup-main")?.dataset.glassTint).toBe("content");
  expect(glassOf(".setup-band > .tb-right")).toEqual({ glass: "", id: "band-right" });
  expect(root.querySelector(".setup-band > .tb-right > button")?.textContent).toBe("Skip for now");
  expect(glassOf(".shell.setup > .sidebar:not(.sheet)")).toEqual({ glass: "", id: "sidebar" });
});

it("leaves the slide-over sheet out: it floats over app frames, which sit above the native glass", () => {
  act(() => render(h(Sidebar, { sheet: true }), root));
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  expect(sheet).not.toBeNull();
  expect(sheet.hasAttribute("data-glass")).toBe(false);
  expect(sheet.hasAttribute("data-glass-id")).toBe(false);
});

it("drops Classic's sidebar transparency wash while Liquid Glass is on", () => {
  act(() => render(h(Frame, {}), root));
  const html = document.documentElement;
  act(() => { sidebarTransparency.value = 40; });
  expect(html.hasAttribute("data-sidebar-transparency")).toBe(true);
  expect(html.style.getPropertyValue("--sidebar-transparency")).toBe("40%");

  act(() => { reduceTransparency.value = false; setGlassSupported(true); lookPref.value = "liquid"; });
  expect(html.hasAttribute("data-sidebar-transparency")).toBe(false);
  expect(html.style.getPropertyValue("--sidebar-transparency")).toBe("");

  act(() => { lookPref.value = "classic"; });
  expect(html.getAttribute("data-sidebar-transparency")).toBe("");
  expect(html.style.getPropertyValue("--sidebar-transparency")).toBe("40%");
});

it("scopes every Liquid Glass rule under the attribute, so Classic cannot change", () => {
  const css = readFileSync(join(here, "liquid.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1]!.split(",").map((s) => s.trim()));
  expect(selectors.length).toBeGreaterThan(10);
  for (const s of selectors) expect(s).toMatch(/^:root\[data-material="liquid"\](?=$|[\s.:[>])/);
  expect(css).not.toContain("!important");
  // The one Classic rule the look needs: the leading capsule's wrapper has no box, so the band lays out as before.
  const styles = readFileSync(join(here, "../styles.css"), "utf8");
  expect([...styles.matchAll(/(^|[\s,}])\.tb-lead\b[^{]*\{([^}]*)\}/g)].map((m) => m[2]!.trim())).toEqual(["display: contents;"]);
});

it("writes the pill's words in the full ink on glass: Mini, Voice and the resting pill", () => {
  const css = readFileSync(join(here, "liquid.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: (m[1] ?? "").split(",").map((s) => s.trim()), body: (m[2] ?? "").trim() }));
  const bodyOf = (selector: string) => rules.filter((r) => r.selectors.includes(`:root[data-material="liquid"] ${selector}`)).map((r) => r.body);
  for (const sel of [".island-wrap[data-glass] .island", ".island-wrap[data-glass] .voice", ".island.rest[data-glass]"]) {
    expect(bodyOf(sel), sel).toContain("color: var(--ink);");
    expect(bodyOf(`${sel}:hover`), sel).toEqual(["background: var(--hover);"]);
  }
  for (const sel of [".island-wrap[data-glass] .island .isl-idle-t", ".island-wrap[data-glass] .voice"]) expect(bodyOf(sel), sel).toContain("font-weight: var(--fw-semibold);");
  // The quieter inks are Classic's: no Liquid Glass rule puts the pill's words back in them.
  for (const r of rules) if (r.selectors.some((s) => /\.island|\.voice/.test(s))) expect(r.body).not.toMatch(/color: var\(--(ink2|muted|faint)\)/);
});

it("lets app frames show the stage's glass: their iframes take the shell's colour scheme, so no opaque backdrop is painted", () => {
  const css = readFileSync(join(here, "liquid.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toMatch(/:root\[data-material="liquid"\] body iframe \{ color-scheme: inherit; \}/);
  // The hosts and iframes are painted with the ground the kit makes transparent under Liquid Glass.
  for (const [file, sel] of [["layer/layer.css", ".fl-host > iframe"], ["../styles.css", ".pane .pbody > iframe"], ["pop.css", ".pop .pbody > iframe"], ["../sidebar.css", ".sb-panel .pbody > iframe"]] as const) {
    const sheet = readFileSync(join(here, file), "utf8");
    const at = sheet.indexOf(`${sel} {`);
    expect(at, `${file} ${sel}`).toBeGreaterThan(-1);
    expect(sheet.slice(at, sheet.indexOf("}", at)), `${file} ${sel}`).toMatch(/background: (var\(--ground\)|transparent)/);
  }
});
