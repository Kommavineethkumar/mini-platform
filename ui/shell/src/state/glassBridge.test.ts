// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage, parseGlassPanels, GLASS_FRAME_MAX } from "./bridgeMsg";
import { batterySaver, GLASS_DEFAULTS, glassSupported, glassWallpaper, liquidBlocked, setGlassSupported } from "./glass";
import {
  buildPanels, chromeContrast, clip, configMessage, fogTint, glassBackdrop, depthOf, floorAlpha, floorTint, glassNativeEnabled, increaseContrast, isPanelId, MAX_PANELS, MAX_TINT_ALPHA, measureFrames, measureShell, parseCssRgb,
  parseGlassState, placeFramePanels, receiveGlassState, registerGlassFrame, TINT_FLOOR, TINT_FLOOR_CONTRAST, TINT_FLOOR_DENSE, tintRgba, wallpaperPath, type Measured, type PanelLook,
} from "./glassBridge";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const look: PanelLook = { style: "regular", tint: { chrome: [0, 0, 0, 0.76], content: [0, 0, 0, 0.78] } };
const m = (id: string, x = 0, y = 0, w = 10, h = 10, over: Partial<Measured> = {}): Measured => ({ id, rect: { x, y, w, h }, radius: 0, depth: 0, ...over });

describe("glass panel reports from apps", () => {
  const p = { id: "card-1", x: 1, y: 2, w: 30, h: 40, radius: 12, depth: 2, style: "clear", group: "cards" };
  it("takes a well-formed list, defaulting radius and depth", () => {
    expect(parseGlassPanels([p, { id: "b", x: 0, y: 0, w: 1, h: 1 }])).toEqual([p, { id: "b", x: 0, y: 0, w: 1, h: 1, radius: 0, depth: 0 }]);
    expect(parseGlassPanels([{ ...p, depth: 0 }])?.[0].depth).toBe(0);
  });
  it("drops the whole list on any malformed panel", () => {
    const bads = [{ ...p, depth: 3 }, { ...p, depth: -1 }, { ...p, depth: 1.5 }, { ...p, group: "a b" }, { ...p, group: 7 }, { ...p, group: "" }];
    for (const bad of [{ ...p, id: "-x" }, { ...p, id: "a b" }, { ...p, w: -1 }, { ...p, x: Infinity }, { ...p, radius: 2000 }, { ...p, style: "frosted" }, { ...p, x: "1" }, null, ...bads]) {
      expect(parseGlassPanels([bad])).toBeNull();
    }
    expect(parseGlassPanels([p, p])).toBeNull(); // duplicate id
    expect(parseGlassPanels("x")).toBeNull();
    expect(parseGlassPanels(Array.from({ length: GLASS_FRAME_MAX + 1 }, (_, i) => ({ ...p, id: `p${i}` })))).toBeNull();
  });
  it("is a bridge message", () => {
    const win = {};
    expect(parseAppMessage({ data: { mini: 1, type: "glass.panels", panels: [p] }, source: win, origin: "null" }, win)).toEqual({ type: "glass.panels", panels: [p] });
    expect(parseAppMessage({ data: { mini: 1, type: "glass.panels", panels: [{}] }, source: win, origin: "null" }, win)).toBeNull();
  });
});

describe("placing and building panels", () => {
  it("offsets an app's panels by its iframe, scales by the shell zoom and clips to the frame", () => {
    const frame = { x: 100, y: 50, w: 200, h: 100 };
    const out = placeFramePanels([
      { id: "a", x: 10, y: 10, w: 20, h: 20, radius: 8, depth: 0 },
      { id: "b", x: 190, y: -10, w: 40, h: 30, radius: 0, depth: 2, style: "clear" },
      { id: "c", x: 500, y: 0, w: 10, h: 10, radius: 0, depth: 0 },
    ], frame, 1, "f1.");
    expect(out).toEqual([
      { id: "f1.a", rect: { x: 110, y: 60, w: 20, h: 20 }, radius: 8, depth: 0 },
      { id: "f1.b", rect: { x: 290, y: 50, w: 10, h: 20 }, radius: 0, depth: 2, style: "clear" },
    ]);
    expect(placeFramePanels([{ id: "a", x: 10, y: 10, w: 20, h: 20, radius: 8, depth: 0 }], frame, 2, "f1.")[0]).toMatchObject({ rect: { x: 120, y: 70, w: 40, h: 40 }, radius: 16 });
  });
  it("clips", () => {
    expect(clip({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toEqual({ x: 5, y: 5, w: 5, h: 5 });
    expect(clip({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBeNull();
  });
  it("namespaces an app's groups by its frame", () => {
    const out = placeFramePanels([{ id: "a", x: 0, y: 0, w: 10, h: 10, radius: 0, depth: 1, group: "cards" }], { x: 0, y: 0, w: 100, h: 100 }, 1, "f3.");
    expect(out[0].group).toBe("f3.cards");
  });
  it("keeps the given order (draw order), drops what native would reject, caps the radius, depth and the count", () => {
    const out = buildPanels([m("s.a", 0, 0, 10, 10, { depth: 2 }), m("s.b", 0, 0, 10, 10, { depth: 0 }), m("s.a"), m("bad id"), m("s.zero", 0, 0, 0, 5), m("s.far", 200_000), m("s.r", 0, 0, 20, 8, { radius: 30, style: "clear", depth: 7.6 })], look);
    expect(out.map((p) => p.id)).toEqual(["s.a", "s.b", "s.r"]);
    expect(out[2]).toEqual({ id: "s.r", x: 0, y: 0, w: 20, h: 8, radius: 4, style: "clear", tint: [0, 0, 0, 0.76], depth: 2 });
    expect(out.map((p) => p.depth)).toEqual([2, 0, 2]);
    expect(out[0].style).toBe("regular");
    expect(buildPanels(Array.from({ length: MAX_PANELS + 5 }, (_, i) => m(`p${i}`)), look)).toHaveLength(MAX_PANELS);
  });
  it("gives content panels the content floor and every other panel the chrome floor, whatever the panel's style", () => {
    const out = buildPanels([m("s.stage", 0, 0, 10, 10, { content: true }), m("s.sidebar"), m("s.card", 0, 0, 10, 10, { content: true, style: "clear" }), m("s.chip", 0, 0, 10, 10, { style: "clear" })], look);
    expect(out.map((p) => p.tint)).toEqual([look.tint.content, look.tint.chrome, look.tint.content, look.tint.chrome]);
    expect(out.map((p) => p.style)).toEqual(["regular", "regular", "clear", "clear"]);
    expect(buildPanels([m("s.sidebar")], { ...look, style: "clear" })[0]).toMatchObject({ style: "clear", tint: look.tint.chrome });
  });
  it("sends a valid group and drops an invalid one from its panel, keeping the panel", () => {
    const out = buildPanels([m("s.a", 0, 0, 10, 10, { group: "s.bar" }), m("s.b", 0, 0, 10, 10, { group: "s.bad group" }), m("s.c")], look);
    expect(out.map((p) => p.group)).toEqual(["s.bar", undefined, undefined]);
    expect("group" in out[1]).toBe(false);
    expect("content" in out[0] || "content" in out[1]).toBe(false);
  });
  it("reads a depth: whole, clamped to 0..=2, default 0", () => {
    expect([undefined, "", " ", "0", "1", "2", "3", "-4", "1.6", "x"].map((v) => depthOf(v))).toEqual([0, 0, 0, 0, 1, 2, 2, 0, 2, 0]);
  });
  it("checks ids the way the desktop does", () => {
    expect(isPanelId("f1.card_2-x")).toBe(true);
    expect(isPanelId(".a")).toBe(false);
    expect(isPanelId("a/b")).toBe(false);
    expect(isPanelId("a".repeat(129))).toBe(false);
  });
});

describe("the shell's own glass elements", () => {
  it("measures [data-glass] elements with their style, id, radius and depth", () => {
    document.body.innerHTML = `<aside data-glass="clear" data-glass-id="sidebar" data-glass-depth="2" data-glass-group="chrome" style="border-radius:12px"></aside><div data-glass data-glass-radius="6"></div><div data-glass></div><p></p>`;
    const [a, b, c] = Array.from(document.querySelectorAll<HTMLElement>("[data-glass]"));
    a.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 600 }) as DOMRect;
    b.getBoundingClientRect = () => ({ left: 210.4, top: 10, right: 300, bottom: 50.6 }) as DOMRect;
    c.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0 }) as DOMRect; // not laid out
    const out = measureShell(document, 1);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ id: "s.sidebar", rect: { x: 0, y: 0, w: 200, h: 600 }, radius: 12, depth: 2, style: "clear", group: "s.chrome" });
    expect(out[1]).toMatchObject({ rect: { x: 210, y: 10, w: 90, h: 41 }, radius: 6, depth: 0 });
    expect("group" in out[1]).toBe(false);
    expect(out[1].id).toMatch(/^s\.g\d+$/);
    expect(measureShell(document, 1)[1].id).toBe(out[1].id); // stable across collections
  });
  it("marks an element with data-glass-tint=\"content\" as carrying content", () => {
    document.body.innerHTML = `<main data-glass data-glass-tint="content"></main><div data-glass data-glass-tint="other"></div>`;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-glass]"))) el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 10, bottom: 10 }) as DOMRect;
    const [a, b] = measureShell(document, 1);
    expect(a.content).toBe(true);
    expect("content" in b).toBe(false);
  });
});

describe("an app frame's glass", () => {
  // A stand-in for the iframe (the bridge only measures the element): happy-dom would try to load a real one's page.
  const mount = (hostStyle: string, frameStyle = "") => {
    const host = document.createElement("div");
    host.setAttribute("style", hostStyle);
    const el = document.createElement("div");
    el.setAttribute("style", frameStyle);
    host.append(el);
    document.body.replaceChildren(host);
    el.getBoundingClientRect = () => ({ left: 100, top: 8, right: 300, bottom: 38 }) as DOMRect;
    return el;
  };
  const pill = [{ id: "pill", x: 0, y: 0, w: 120, h: 30, radius: 15, depth: 1 }];

  it("places a shown frame's panels in the window", () => {
    const frame = registerGlassFrame(mount(""), () => true);
    frame.report(pill);
    expect(measureFrames(1).map((p) => p.rect)).toEqual([{ x: 100, y: 8, w: 120, h: 30 }]);
    frame.dispose();
    expect(measureFrames(1)).toEqual([]);
  });

  it("draws nothing under a frame that is laid out but not painted (the Island app's probe box), hidden, or reported hidden", () => {
    for (const [host, own] of [["opacity: 0", ""], ["", "visibility: hidden"], ["visibility: hidden", ""]]) {
      const frame = registerGlassFrame(mount(host, own), () => true);
      frame.report(pill);
      expect(measureFrames(1), `${host}|${own}`).toEqual([]);
      frame.dispose();
    }
    const frame = registerGlassFrame(mount(""), () => false);
    frame.report(pill);
    expect(measureFrames(1)).toEqual([]);
    frame.dispose();
  });
});

describe("tint, wallpaper and config", () => {
  it("maps tint and strength to RGBA, and Increase Contrast to a stronger one", () => {
    const o = { contrast: false, dark: false, accent: [0, 0.5, 1] as [number, number, number] };
    expect(tintRgba("none", 80, o)).toBeNull();
    expect(tintRgba("dark", 0, o)).toBeNull();
    expect(tintRgba("dark", 100, o)).toEqual([0, 0, 0, MAX_TINT_ALPHA]);
    expect(tintRgba("light", 50, o)).toEqual([1, 1, 1, 0.25]);
    expect(tintRgba("accent", 40, o)).toEqual([0, 0.5, 1, 0.2]);
    expect(tintRgba("accent", 40, { ...o, accent: null })).toBeNull();
    expect(tintRgba("none", 0, { ...o, contrast: true, dark: true })).toEqual([0, 0, 0, 0.25]);
    expect(tintRgba("light", 100, { ...o, contrast: true })).toEqual([1, 1, 1, 0.6]);
  });
  it("lays a theme floor under every panel: stronger on content, stronger again under Increase Contrast", () => {
    for (const dark of [true, false]) {
      const theme = dark ? "dark" : "light", c0 = dark ? 0 : 1;
      for (const kind of ["chrome", "content"] as const) {
        expect(floorTint(null, kind, { contrast: false, dark, clarity: 100 })).toEqual([c0, c0, c0, TINT_FLOOR[kind][theme]]);
        expect(floorTint(null, kind, { contrast: true, dark, clarity: 100 })).toEqual([c0, c0, c0, TINT_FLOOR_CONTRAST[kind][theme]]);
        expect(floorTint(null, kind, { contrast: false, dark, clarity: 0 })).toEqual([c0, c0, c0, TINT_FLOOR_DENSE[kind][theme]]);
        expect(TINT_FLOOR_CONTRAST[kind][theme]).toBeGreaterThan(TINT_FLOOR[kind][theme]);
        expect(TINT_FLOOR_DENSE[kind][theme]).toBeGreaterThan(TINT_FLOOR_CONTRAST[kind][theme]);
        expect(TINT_FLOOR_DENSE[kind][theme]).toBeLessThanOrEqual(0.92); // the wallpaper's colour still shows
      }
      expect(TINT_FLOOR.content[theme]).toBeGreaterThanOrEqual(TINT_FLOOR.chrome[theme]);
      expect(TINT_FLOOR.content[theme]).toBeLessThanOrEqual(0.8); // the wallpaper still shows
    }
  });
  it("thins the floor as clarity rises, in even steps of optical density, and never below the legibility floor", () => {
    for (const dark of [true, false]) for (const kind of ["chrome", "content"] as const) {
      const theme = dark ? "dark" : "light";
      const at = (clarity: number, contrast = false) => floorAlpha(kind, { contrast, dark, clarity });
      expect(at(0)).toBe(TINT_FLOOR_DENSE[kind][theme]);
      expect(at(100)).toBe(TINT_FLOOR[kind][theme]);
      for (let c = 5; c <= 100; c += 5) {
        expect(at(c)).toBeLessThan(at(c - 5));
        expect(at(c)).toBeGreaterThanOrEqual(TINT_FLOOR[kind][theme]);
        expect(floorAlpha("content", { contrast: false, dark, clarity: c })).toBeGreaterThan(floorAlpha("chrome", { contrast: false, dark, clarity: c }));
      }
      // The share of the wallpaper that comes through (1 − alpha) grows by the same factor at each step.
      const through = [0, 25, 50, 75, 100].map((c) => 1 - at(c));
      for (let i = 1; i < 4; i++) expect(through[i + 1]! / through[i]!).toBeCloseTo(through[i]! / through[i - 1]!, 1);
      // A clarity out of range, or not a number, never thins the glass past the floor.
      expect(at(250)).toBe(TINT_FLOOR[kind][theme]);
      expect(at(-40)).toBe(TINT_FLOOR_DENSE[kind][theme]);
      expect(at(Number.NaN)).toBe(TINT_FLOOR_DENSE[kind][theme]);
      // Increase Contrast raises the floor where clarity leaves it thinner, and never thins it.
      expect(at(100, true)).toBe(TINT_FLOOR_CONTRAST[kind][theme]);
      expect(at(0, true)).toBe(TINT_FLOOR_DENSE[kind][theme]);
      for (let c = 0; c <= 100; c += 5) expect(at(c, true)).toBe(Math.max(at(c), TINT_FLOOR_CONTRAST[kind][theme]));
    }
    // Halfway in density is the geometric mean in transmittance: 1 − √(.10 × .24) in dark, 1 − √(.12 × .28) in light.
    expect(floorAlpha("chrome", { contrast: false, dark: true, clarity: 50 })).toBe(0.845);
    expect(floorAlpha("chrome", { contrast: false, dark: false, clarity: 50 })).toBe(0.817);
  });
  it("lays the floor over the person's tint: their colour shows, the panel never gets thinner, the floor always holds", () => {
    const o = { contrast: false, dark: true, clarity: 100, accent: [0, 0.5, 1] as [number, number, number] };
    // Black at .78 over accent at 40 % strength (alpha .2): alpha .78 + .2 × .22 = .824, colour (accent × .2 × .22) / .824.
    expect(floorTint(tintRgba("accent", 40, o), "content", o)).toEqual([0, 0.027, 0.053, 0.824]);
    const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; // monotone enough to order greys
    const over = (t: readonly number[], w: readonly number[]) => w.map((c, i) => t[i]! * t[3]! + c * (1 - t[3]!));
    for (const tint of ["dark", "light", "accent"] as const) for (const contrast of [false, true]) for (const dark of [false, true]) {
      for (const kind of ["chrome", "content"] as const) for (const strength of [30, 100]) for (const clarity of [0, 50, 100]) {
        const f = { contrast, dark, clarity };
        const base = floorTint(null, kind, f);
        const out = floorTint(tintRgba(tint, strength, { ...o, contrast, dark }), kind, f);
        expect(out[3]).toBeGreaterThanOrEqual(base[3]);
        expect(out.every((c) => c >= 0 && c <= 1)).toBe(true);
        // Whatever the tint and the wallpaper, the panel is never further from the theme's ground than the bare floor
        // over the worst wallpaper: so the ink's worst case stays the one liquidTokens.test.ts measures.
        const worst = over(base, dark ? [1, 1, 1] : [0, 0, 0]);
        for (const wall of [[1, 1, 1], [0, 0, 0], [1, 0.2, 0.6]]) {
          const seen = over(out, wall);
          if (dark) expect(seen.every((c, i) => c <= worst[i]! + 1e-3)).toBe(true);
          else expect(lum(seen)).toBeGreaterThanOrEqual(lum(worst) - 1e-3);
        }
      }
    }
    // Increase Contrast thickens every panel whatever the person's tint.
    for (const tint of ["none", "dark", "light", "accent"] as const) for (const dark of [false, true]) for (const kind of ["chrome", "content"] as const) for (const clarity of [0, 100]) {
      const plain = floorTint(tintRgba(tint, 60, { ...o, dark }), kind, { ...o, dark, clarity });
      const strong = floorTint(tintRgba(tint, 60, { ...o, contrast: true, dark }), kind, { ...o, contrast: true, dark, clarity });
      expect(strong[3]).toBeGreaterThan(plain[3]);
    }
  });
  it("parses computed colours", () => {
    expect(parseCssRgb("rgb(255, 0, 51)")).toEqual([1, 0, 0.2]);
    expect(parseCssRgb("rgba(0 0 0 / 0.5)")).toEqual([0, 0, 0]);
    expect(parseCssRgb("red")).toBeNull();
  });
  it("sends only wallpaper paths the desktop takes", () => {
    expect(wallpaperPath("/Users/me/sea.jpg")).toBe("/Users/me/sea.jpg");
    expect(wallpaperPath("sea.jpg")).toBeNull();
    expect(wallpaperPath("/a\nb")).toBeNull();
    expect(wallpaperPath(`/${"a".repeat(1024)}`)).toBeNull();
    expect(wallpaperPath(null)).toBeNull();
  });
  it("builds config: enabled from the Look and Reduce Transparency, follow only under full motion", () => {
    const base = { look: "liquid" as const, reduceTransparency: false, wallpaper: "/w.jpg", reflection: { ...GLASS_DEFAULTS.reflection, follow: true }, motionFull: true, reduceMotion: false };
    expect(configMessage(base)).toEqual({ type: "glass", op: "config", enabled: true, wallpaper: "/w.jpg", reflection: { ...GLASS_DEFAULTS.reflection, follow: true } });
    expect(configMessage({ ...base, reduceTransparency: true })).toMatchObject({ enabled: false, wallpaper: null });
    expect(configMessage({ ...base, look: "classic" })).toMatchObject({ enabled: false, wallpaper: null });
    expect(configMessage({ ...base, reduceMotion: true }).reflection.follow).toBe(false);
    expect(configMessage({ ...base, motionFull: false }).reflection.follow).toBe(false);
    expect(configMessage({ ...base, reflection: { rim: 500, sheen: -1, bloom: NaN, angle: 400, follow: false } }).reflection).toEqual({ rim: 100, sheen: 0, bloom: 0, angle: 360, follow: false });
  });
});

describe("fog over a measured wallpaper", () => {
  // Dark on the left half of the picture, white on the right; the window has the picture's shape.
  const backdrop = { cols: 2, rows: 1, aspect: 2, hi: [0.15, 1], lo: [0, 0.9] };
  const floor = { contrast: false, dark: true, clarity: 100 };
  const fogged: PanelLook = { ...look, fog: { backdrop, user: null, floor } };
  const win = { w: 200, h: 100 };

  it("gives each chrome panel the floor its own patch needs, and leaves content panels on the content floor", () => {
    const out = buildPanels([m("s.sidebar", 0, 0, 50, 100), m("s.band", 120, 0, 80, 20), m("s.stage", 0, 0, 200, 100, { content: true })], fogged, win);
    const [side, band, stage] = out.map((p) => p.tint![3]);
    expect(side).toBeLessThan(TINT_FLOOR.chrome.dark); // over the dark half the glass clears
    expect(band).toBe(TINT_FLOOR.chrome.dark); // over white it keeps the full floor
    expect(stage).toBe(look.tint.content[3]);
    // Without the window's size there is nothing to place the panels on: the look's own tints.
    expect(buildPanels([m("s.sidebar", 0, 0, 50, 100)], fogged)[0]!.tint).toEqual(look.tint.chrome);
    expect(fogTint({ x: 0, y: 0, w: 50, h: 100 }, fogged.fog!, win)).toEqual(out[0]!.tint);
  });

  it("measures the meter over the hardest patch, and against the worst wallpaper without a backdrop", () => {
    const worst = floorTint(null, "chrome", floor);
    const plain: PanelLook = { ...look, tint: { ...look.tint, chrome: worst } };
    const atWorst = chromeContrast(plain, [], null, true);
    expect(atWorst).toBeGreaterThanOrEqual(4.5);
    const calm = chromeContrast({ ...plain, fog: fogged.fog }, [{ x: 0, y: 0, w: 50, h: 100 }], win, true);
    expect(calm).toBeGreaterThanOrEqual(4.5);
    const both = chromeContrast({ ...plain, fog: fogged.fog }, [{ x: 0, y: 0, w: 50, h: 100 }, { x: 120, y: 0, w: 80, h: 20 }], win, true);
    expect(both).toBeCloseTo(atWorst, 5);
  });

  it("takes a backdrop from the desktop only for the wallpaper it was sampled from", () => {
    glassWallpaper.value = "/pics/dunes.jpg";
    expect(parseGlassState({ supported: true, enabled: true, backdrop })).toEqual({ supported: true, enabled: true, increaseContrast: false, backdrop });
    expect(parseGlassState({ supported: true, enabled: true, backdrop: { cols: 2 } })).toEqual({ supported: true, enabled: true, increaseContrast: false });
    receiveGlassState({ supported: true, enabled: true, backdrop });
    expect(glassBackdrop.value).toEqual(backdrop);
    glassWallpaper.value = "/pics/other.jpg";
    expect(glassBackdrop.value).toBeNull();
    glassWallpaper.value = null;
    receiveGlassState({ supported: true, enabled: true, backdrop });
    expect(glassBackdrop.value).toBeNull(); // the desktop shows through: nothing Mini can measure
    receiveGlassState({ supported: false, enabled: false });
  });
});

describe("the desktop's answer", () => {
  it("sets supported (which enables the Look switch) and records enabled", () => {
    setGlassSupported(false);
    expect(parseGlassState({ supported: "yes", enabled: true })).toBeNull();
    expect(receiveGlassState({ supported: true })).toBe(false);
    expect(glassSupported.value).toBe(false);
    expect(receiveGlassState({ supported: true, enabled: true })).toBe(true);
    expect(glassSupported.value).toBe(true);
    expect(glassNativeEnabled.value).toBe(true);
    expect(receiveGlassState({ supported: false, enabled: false })).toBe(true);
    expect(glassSupported.value).toBe(false);
  });
  it("takes the host's Low Power Mode as battery saver, and keeps it when an answer leaves it out", () => {
    expect(parseGlassState({ supported: true, enabled: false, lowPower: true })).toEqual({ supported: true, enabled: false, increaseContrast: false, lowPower: true });
    expect(parseGlassState({ supported: true, enabled: false, lowPower: 1 })).toBeNull();
    expect(receiveGlassState({ supported: true, enabled: false, lowPower: true })).toBe(true);
    expect(batterySaver.value).toBe(true);
    expect(liquidBlocked.value).toBe(true);
    expect(receiveGlassState({ supported: true, enabled: false })).toBe(true);
    expect(batterySaver.value).toBe(true);
    expect(receiveGlassState({ supported: true, enabled: false, lowPower: false })).toBe(true);
    expect(batterySaver.value).toBe(false);
  });
  it("takes the host's Increase Contrast (absent: off) and rejects a malformed one", () => {
    expect(parseGlassState({ supported: true, enabled: true })).toEqual({ supported: true, enabled: true, increaseContrast: false });
    expect(parseGlassState({ supported: true, enabled: true, increaseContrast: "on" })).toBeNull();
    expect(receiveGlassState({ supported: true, enabled: true, increaseContrast: true })).toBe(true);
    expect(increaseContrast.value).toBe(true);
    expect(receiveGlassState({ supported: true, enabled: true, increaseContrast: false })).toBe(true);
    expect(increaseContrast.value).toBe(false);
  });
});

// The flush on the desktop: what it reads and posts when little or nothing changed. Each test loads a fresh bridge (its
// own module state), so the ResizeObserver it finds, or not, is the one the test stubs first.
describe("the flush reads and posts only what changed", () => {
  type Sync = { panels: { id: string; x: number; y: number; w: number; h: number }[] };
  class FakeRO {
    static made: FakeRO[] = [];
    private cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.cb = cb; FakeRO.made.push(this); }
    observe() {}
    unobserve() {}
    disconnect() {}
    report(...rs: [Element, number, number][]) {
      const entries = rs.map(([target, w, h]) => ({ target, contentRect: { width: w, height: h }, borderBoxSize: [{ inlineSize: w, blockSize: h }] }));
      this.cb(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
    }
  }

  const queue: FrameRequestCallback[] = [];
  const runFrames = () => { for (const cb of queue.splice(0)) cb(0); };
  let posted: Sync[] = [];
  let reads: string[] = [];
  const boxes = new Map<string, { left: number; top: number; right: number; bottom: number }>();
  let glassModule: typeof import("./glass") | null = null;

  /** Fake layout for one element: where it is is `boxes`, and every read of it is logged in `reads`. */
  const put = (id: string, el: Element, x: number, y: number, w: number, h: number) => {
    boxes.set(id, { left: x, top: y, right: x + w, bottom: y + h });
    (el as HTMLElement).getBoundingClientRect = () => { reads.push(id); return { ...boxes.get(id) } as DOMRect; };
  };
  const move = (id: string, x: number, y: number, w: number, h: number) => boxes.set(id, { left: x, top: y, right: x + w, bottom: y + h });
  const shellEl = (id: string) => document.querySelector(`[data-glass-id="${id}"]`) as HTMLElement;
  const last = () => posted[posted.length - 1].panels;
  const glassQueries = (qsa: { mock: { calls: unknown[][] } }) => qsa.mock.calls.filter((c) => c[0] === "[data-glass]").length;

  async function start(withResizeObserver: boolean) {
    vi.resetModules();
    FakeRO.made = [];
    queue.length = 0;
    posted = [];
    reads = [];
    boxes.clear();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => queue.push(cb));
    vi.stubGlobal("ResizeObserver", withResizeObserver ? FakeRO : undefined);
    const w = window as unknown as { __MINI__: { desktop: boolean }; ipc: { postMessage(s: string): void } };
    w.__MINI__ = { desktop: true };
    w.ipc = { postMessage: (s: string) => { const m = JSON.parse(s); if (m.op === "sync") posted.push(m); } };
    document.body.innerHTML = `<div class="shell"><aside data-glass data-glass-id="a"></aside><main data-glass data-glass-id="b"></main></div>`;
    put("a", shellEl("a"), 0, 0, 200, 600);
    put("b", shellEl("b"), 200, 0, 800, 600);
    glassModule = await import("./glass");
    const bridge = await import("./glassBridge");
    glassModule.setGlassSupported(true);
    glassModule.lookPref.value = "liquid";
    bridge.installGlassBridge({ dark: () => false });
    await Promise.resolve(); // the mutation observer's first records
    runFrames();
    reads = [];
    return bridge;
  }
  afterEach(() => {
    if (glassModule) glassModule.lookPref.value = "classic"; // glass off: the bridge lets go of its listeners and observers
    glassModule = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("posts nothing, and builds and serialises nothing, when a collection finds nothing changed", async () => {
    await start(true);
    const sent = posted.length;
    expect(sent).toBeGreaterThan(0);
    const stringify = vi.spyOn(JSON, "stringify");
    window.dispatchEvent(new Event("resize")); // a full collection
    runFrames();
    document.dispatchEvent(new Event("scroll")); // a rects-only one
    runFrames();
    expect(reads).toEqual(["a", "b", "a", "b"]); // it did measure, both times
    expect(stringify).not.toHaveBeenCalled();
    expect(posted).toHaveLength(sent);
    // ...and a real change still posts.
    move("b", 200, 10, 800, 590);
    window.dispatchEvent(new Event("resize"));
    runFrames();
    expect(posted).toHaveLength(sent + 1);
    expect(stringify).toHaveBeenCalled();
    expect(last().find((p) => p.id === "s.b")).toMatchObject({ y: 10, h: 590 });
  });

  it("places again only the frame whose app reported new panels, and reads nothing to do it", async () => {
    const bridge = await start(true);
    const mount = (id: string, x: number) => {
      const el = document.createElement("div");
      shellEl("b").append(el);
      put(id, el, x, 50, 200, 100);
      return bridge.registerGlassFrame(el, () => true);
    };
    const f1 = mount("f1", 300);
    const f2 = mount("f2", 600);
    const pill = { id: "pill", x: 0, y: 0, w: 50, h: 20, radius: 10, depth: 1 };
    f1.report([pill]);
    f2.report([pill]);
    await Promise.resolve();
    runFrames();
    expect(last().filter((p) => p.id.endsWith(".pill")).map((p) => p.id)).toEqual(["f1.pill", "f2.pill"]);
    reads = [];
    const gcs = vi.spyOn(globalThis, "getComputedStyle");
    const qsa = vi.spyOn(document, "querySelectorAll");
    const sent = posted.length;

    f1.report([{ ...pill, x: 5, y: 7 }]);
    runFrames();
    expect(reads).toEqual([]);
    expect(gcs).not.toHaveBeenCalled();
    expect(glassQueries(qsa)).toBe(0);
    expect(posted).toHaveLength(sent + 1);
    expect(last().find((p) => p.id === "f1.pill")).toMatchObject({ x: 305, y: 57 });
    expect(last().find((p) => p.id === "f2.pill")).toMatchObject({ x: 600, y: 50 });

    f2.report([pill]); // the same panels again: nothing to post
    runFrames();
    expect(posted).toHaveLength(sent + 1);
    expect(reads).toEqual([]);
  });

  it("reads rects only on a resize report, and asks for nothing on a first report that says nothing new", async () => {
    await start(true);
    const ro = FakeRO.made[0];
    const qsa = vi.spyOn(document, "querySelectorAll");
    const gcs = vi.spyOn(globalThis, "getComputedStyle");
    const sent = posted.length;

    ro.report([shellEl("a"), 200, 600], [shellEl("b"), 800, 600]); // what observing reports at once: what was measured
    expect(queue).toHaveLength(0);

    move("b", 200, 0, 700, 600);
    ro.report([shellEl("b"), 700, 600]);
    expect(queue).toHaveLength(1);
    runFrames();
    expect(reads).toEqual(["a", "b"]); // one batch of reads, no write between
    expect(glassQueries(qsa)).toBe(0);
    expect(gcs).not.toHaveBeenCalled();
    expect(posted).toHaveLength(sent + 1);
    expect(last().find((p) => p.id === "s.b")).toMatchObject({ w: 700 });

    ro.report([shellEl("b"), 700, 600]); // the same size again
    expect(queue).toHaveLength(0);
  });

  it("follows an animation reading rects only, with a full collection at its start and at its end", async () => {
    await start(true);
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const qsa = vi.spyOn(document, "querySelectorAll");
    shellEl("a").dispatchEvent(new Event("transitionrun", { bubbles: true })); // follows until 1240
    runFrames();
    expect(glassQueries(qsa)).toBe(1);
    move("b", 200, 0, 600, 600);
    runFrames();
    expect(glassQueries(qsa)).toBe(1); // a follow frame: rects only
    expect(last().find((p) => p.id === "s.b")).toMatchObject({ w: 600 });
    now.mockReturnValue(2000); // the animation is over
    runFrames(); // its last rects frame, which asks for the closing full collection
    expect(glassQueries(qsa)).toBe(1);
    runFrames();
    expect(glassQueries(qsa)).toBe(2);
    expect(queue).toHaveLength(0);
  });

  it("without ResizeObserver collects in full on every follow frame, as before", async () => {
    await start(false);
    expect(FakeRO.made).toHaveLength(0);
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const qsa = vi.spyOn(document, "querySelectorAll");
    shellEl("a").dispatchEvent(new Event("transitionrun", { bubbles: true }));
    for (let i = 0; i < 3; i++) runFrames();
    expect(glassQueries(qsa)).toBe(3);
    now.mockReturnValue(2000);
    runFrames(); // the last follow frame was a full one already: nothing more is asked for
    expect(glassQueries(qsa)).toBe(4);
    expect(queue).toHaveLength(0);
  });
});
