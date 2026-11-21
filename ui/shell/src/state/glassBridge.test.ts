// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { parseAppMessage, parseGlassPanels, GLASS_FRAME_MAX } from "./bridgeMsg";
import { GLASS_DEFAULTS, glassSupported, setGlassSupported } from "./glass";
import {
  buildPanels, clip, configMessage, depthOf, glassNativeEnabled, increaseContrast, isPanelId, MAX_PANELS, MAX_TINT_ALPHA, measureShell, parseCssRgb, parseGlassState,
  placeFramePanels, receiveGlassState, tintRgba, wallpaperPath, type Measured,
} from "./glassBridge";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const look = { style: "regular" as const, tint: null };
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
    const out = buildPanels([m("s.a", 0, 0, 10, 10, { depth: 2 }), m("s.b", 0, 0, 10, 10, { depth: 0 }), m("s.a"), m("bad id"), m("s.zero", 0, 0, 0, 5), m("s.far", 200_000), m("s.r", 0, 0, 20, 8, { radius: 30, style: "clear", depth: 7.6 })], { style: "regular", tint: [0, 0, 0, 0.2] });
    expect(out.map((p) => p.id)).toEqual(["s.a", "s.b", "s.r"]);
    expect(out[2]).toEqual({ id: "s.r", x: 0, y: 0, w: 20, h: 8, radius: 4, style: "clear", tint: [0, 0, 0, 0.2], depth: 2 });
    expect(out.map((p) => p.depth)).toEqual([2, 0, 2]);
    expect(out[0].style).toBe("regular");
    expect(buildPanels(Array.from({ length: MAX_PANELS + 5 }, (_, i) => m(`p${i}`)), look)).toHaveLength(MAX_PANELS);
  });
  it("sends a valid group and drops an invalid one from its panel, keeping the panel", () => {
    const out = buildPanels([m("s.a", 0, 0, 10, 10, { group: "s.bar" }), m("s.b", 0, 0, 10, 10, { group: "s.bad group" }), m("s.c")], look);
    expect(out.map((p) => p.group)).toEqual(["s.bar", undefined, undefined]);
    expect("group" in out[1]).toBe(false);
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
  it("takes the host's Increase Contrast (absent: off) and rejects a malformed one", () => {
    expect(parseGlassState({ supported: true, enabled: true })).toEqual({ supported: true, enabled: true, increaseContrast: false });
    expect(parseGlassState({ supported: true, enabled: true, increaseContrast: "on" })).toBeNull();
    expect(receiveGlassState({ supported: true, enabled: true, increaseContrast: true })).toBe(true);
    expect(increaseContrast.value).toBe(true);
    expect(receiveGlassState({ supported: true, enabled: true, increaseContrast: false })).toBe(true);
    expect(increaseContrast.value).toBe(false);
  });
});
