// The Liquid Glass bridge (design 2026-11-21-liquid-glass § 2): the shell tells the desktop's native glass layer what
// to draw. `config` carries the settings (answered with `window.__MINI_SHELL__.glass({supported, enabled})`); `sync`
// carries every glass panel of the window in window CSS pixels, at most once per animation frame and only when
// something changed; `pointer` pulls the reflection's sheen while `reflection.follow` is on.
//
// Panels come from two sources: shell elements marked `data-glass`, and app frames, which report the `data-glass`
// elements of their own document through the SDK (`glass.panels`, CONTRACT § 5). The shell offsets an app's panels by
// its iframe's rect and clips them to it; a hidden frame contributes nothing.
//
// Marking an element (shell or app): `data-glass` ("" or "regular": the standard glass; "clear": the clear variant),
// optional `data-glass-id` (stable id, else one is assigned), `data-glass-radius` (px, else the computed corner
// radius), `data-glass-depth` (drop shadow 0, 1 or 2; default 0) and `data-glass-group` (panels with the same group
// share one native container and blend where they come close; app groups are namespaced by frame, so two apps never
// merge). Draw order is list order: app frames' panels first, then the shell's in document order, so shell popovers
// and menus sit above app glass. Every panel gets a legibility floor over the person's tint ([`floorTint`]): text on it
// stays readable on any wallpaper at every clarity, and the clarity setting only thickens it from there. A shell element
// that carries content marks `data-glass-tint="content"` and gets the content floor, which also covers the kit's
// translucent surfaces.
//
// Wire format and limits: crates/mini-desktop/src/glass.rs and ipc.rs (`parse_glass`). A sync with one bad panel is
// rejected whole there, so everything is checked here first.
import { computed, effect, signal } from "@preact/signals";
import type { GlassPanelReport } from "./bridgeMsg";
import { effectiveLook, glassClarity, glassFog, glassMotion, glassReflection, glassStyle, glassTint, glassTintStrength, glassWallpaper, lookPref, liquidBlocked, setGlassSupported, type GlassReflection, type GlassStyle, type GlassTint } from "./glass";
import { probeGlassMachine, setLowPowerMode } from "./glassCapability";
import { chromeRatio, foggedAlpha, hostility, parseBackdrop, regionTone, withTint, type Backdrop, type Size } from "./glassFog";
import { isDesktop, postDesktop } from "./occlusion";
import { sameRect, shellZoom, toWindowRect, type Rect } from "../frame/rect";

// ───────────────────────────── limits (glass.rs) ─────────────────────────────

export const MAX_PANELS = 128;
export const MAX_COORD = 100_000;
export const MAX_RADIUS = 1_000;
/** Deepest drop shadow (glass.rs `MAX_DEPTH`); an element that does not say gets [`DEFAULT_DEPTH`]. */
export const MAX_DEPTH = 2;
export const DEFAULT_DEPTH = 0;
/** Native wallpaper paths: absolute, at most 1024 bytes, no control characters (ipc.rs). */
const MAX_PATH = 1024;
/** Tint alpha at full strength: past this the glass reads as a solid fill. */
export const MAX_TINT_ALPHA = 0.5;
/**
 * What a panel carries: `content` is the stage (pages and apps, with translucent kit surfaces laid on the glass);
 * `chrome` is everything else (the sidebar, the band capsules, the island, app panels): labels and controls sit straight
 * on the glass.
 */
export type PanelKind = "chrome" | "content";
/**
 * The legibility floor: alpha of the theme base (black in dark theme, white in light) under every panel, per kind. It is
 * the thinnest the glass ever gets, at clarity 100. Our text is in the webview, so the native glass cannot adapt it to
 * what shows through; the floor gives the theme's ink a known worst case instead. Over the worst wallpaper (white behind
 * dark theme, black behind light), with the glass itself assumed to add nothing (true of Clear, conservative for
 * Regular, whose material adapts to what is behind it and so cannot stand in for the floor), every Liquid ink used for
 * text (ink, ink2, muted, faint, link, status inks) keeps the kit's 4.5:1 on chrome, on a selected row, and on every kit
 * surface on the stage (liquidTokens.test.ts, at every clarity). The stage sits a little higher than chrome because its
 * surfaces are light washes that lift what is behind the text. These values have no slack: the faint, link and status
 * inks reach 4.5:1 within .01 of them, and below them those inks would have to wash out to near white or black.
 */
export const TINT_FLOOR = { chrome: { dark: 0.76, light: 0.72 }, content: { dark: 0.78, light: 0.74 } } as const;
/**
 * The floor at clarity 0: frosted glass, where the wallpaper comes through as a wash of colour and no longer as a
 * picture. Clarity only ever moves the glass between this and [`TINT_FLOOR`], so no setting can take text below 4.5:1.
 */
export const TINT_FLOOR_DENSE = { chrome: { dark: 0.9, light: 0.88 }, content: { dark: 0.92, light: 0.9 } } as const;
/** The least floor under Increase Contrast, whatever the clarity. */
export const TINT_FLOOR_CONTRAST = { chrome: { dark: 0.82, light: 0.8 }, content: { dark: 0.82, light: 0.8 } } as const;

/**
 * A panel exactly as `glass sync` sends it. `tint` is `[r, g, b, a]` in 0..=1, or null for untinted; `depth` is the drop
 * shadow, always sent (native defaults to none); `group` only when the element has one.
 */
export interface GlassPanel { id: string; x: number; y: number; w: number; h: number; radius: number; style: GlassStyle; tint: Rgba | null; depth: number; group?: string }
export type Rgba = [number, number, number, number];
type Rgb = [number, number, number];

/** One glass element, measured, before ids are namespaced and the look applied. `rect` is in window CSS pixels. */
export interface Measured { id: string; rect: Rect; radius: number; depth: number; style?: GlassStyle; group?: string; content?: boolean }

/**
 * The look applied to every panel: `style` unless it picks its own, and the tint for each kind of panel. With `fog`
 * (glassFog.ts), each chrome panel's floor follows what is behind its own patch of the window instead.
 */
export interface PanelLook { style: GlassStyle; tint: Record<PanelKind, Rgba>; fog?: PanelFog }
/** What fog needs: the sampled wallpaper, the person's own tint and the floor's options. */
export interface PanelFog { backdrop: Backdrop; user: Rgba | null; floor: FloorOptions }

// ───────────────────────────── pure parts ─────────────────────────────

/** Native ids: an ASCII letter or digit first, then letters, digits, `.`, `_`, `-`; at most 128 bytes (ipc.rs `is_id`). */
export const isPanelId = (s: string) => s.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s);

/** The overlap of two rects, or null when they do not overlap. */
export function clip(r: Rect, to: Rect): Rect | null {
  const x0 = Math.max(r.x, to.x), y0 = Math.max(r.y, to.y);
  const x1 = Math.min(r.x + r.w, to.x + to.w), y1 = Math.min(r.y + r.h, to.y + to.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * An app's reported panels (iframe viewport CSS pixels) → window CSS pixels: scaled by the shell's own zoom (the iframe
 * renders inside it), offset by the iframe's window rect, clipped to it. Ids get the frame's prefix.
 */
export function placeFramePanels(panels: readonly GlassPanelReport[], frame: Rect, zoom: number, prefix: string): Measured[] {
  const out: Measured[] = [];
  for (const p of panels) {
    const local = toWindowRect({ left: p.x, top: p.y, right: p.x + p.w, bottom: p.y + p.h }, zoom);
    const rect = clip({ x: frame.x + local.x, y: frame.y + local.y, w: local.w, h: local.h }, frame);
    if (!rect) continue;
    const radius = p.radius * (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
    // Groups are namespaced like ids, so two apps cannot share a container (an invalid result is dropped in buildPanels).
    out.push({ id: `${prefix}${p.id}`, rect, radius, depth: p.depth, ...(p.style ? { style: p.style } : {}), ...(p.group ? { group: `${prefix}${p.group}` } : {}) });
  }
  return out;
}

const inCoord = (n: number) => Number.isFinite(n) && Math.abs(n) <= MAX_COORD;

/** An element's drop shadow from `data-glass-depth`: a whole number in 0..=[`MAX_DEPTH`], [`DEFAULT_DEPTH`] when absent or unreadable. */
export function depthOf(raw: string | number | undefined): number {
  const n = typeof raw === "number" ? raw : raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(MAX_DEPTH, Math.max(0, Math.round(n))) : DEFAULT_DEPTH;
}

/**
 * Every measured element → the `sync` panel list, in the order given (the draw order): ids unique and valid, rects in
 * range, the radius no larger than half the short side, depth a whole number in range, at most [`MAX_PANELS`]. An
 * element that cannot be drawn is dropped, and a group id that is not valid is dropped from its panel, rather than
 * failing the whole sync natively.
 */
export function buildPanels(items: readonly Measured[], look: PanelLook, win?: Size): GlassPanel[] {
  const seen = new Set<string>();
  const out: GlassPanel[] = [];
  for (const m of items) {
    if (out.length >= MAX_PANELS) break;
    const { x, y, w, h } = m.rect;
    if (!isPanelId(m.id) || seen.has(m.id) || !inCoord(x) || !inCoord(y) || !inCoord(w) || !inCoord(h) || w <= 0 || h <= 0) continue;
    seen.add(m.id);
    const r = Number.isFinite(m.radius) ? Math.min(Math.max(0, m.radius), w / 2, h / 2, MAX_RADIUS) : 0;
    const group = m.group !== undefined && isPanelId(m.group) ? m.group : undefined;
    const kind: PanelKind = m.content ? "content" : "chrome";
    const tint = kind === "chrome" && look.fog && win ? fogTint(m.rect, look.fog, win) : look.tint[kind];
    out.push({ id: m.id, x, y, w, h, radius: Math.round(r * 2) / 2, style: m.style ?? look.style, tint, depth: depthOf(m.depth), ...(group ? { group } : {}) });
  }
  return out;
}

/**
 * The panel tint for the person's choice. Strength 0..=100 maps to alpha 0..=[`MAX_TINT_ALPHA`]. Increase Contrast
 * (design § 9, "Accessibility") makes the tint stronger, and tints untinted glass toward the theme's ground.
 */
export function tintRgba(tint: GlassTint, strength: number, o: { contrast: boolean; dark: boolean; accent: Rgb | null }): Rgba | null {
  const s = Number.isFinite(strength) ? Math.min(Math.max(strength, 0), 100) / 100 : 0;
  let alpha = tint === "none" ? 0 : s * MAX_TINT_ALPHA;
  let rgb: Rgb | null = tint === "dark" ? [0, 0, 0] : tint === "light" ? [1, 1, 1] : tint === "accent" ? o.accent : null;
  if (o.contrast) {
    rgb ??= o.dark ? [0, 0, 0] : [1, 1, 1];
    alpha = Math.min(0.6, Math.max(alpha * 1.5, 0.25));
  }
  if (!rgb || alpha <= 0) return null;
  return [r3(rgb[0]), r3(rgb[1]), r3(rgb[2]), r3(alpha)];
}

/**
 * What the floor under a panel depends on: Increase Contrast, the theme and the clarity setting (0–100). `hostile` is
 * fog's measure of what is behind the panel (glassFog.ts `hostility`, 1 or absent: the worst wallpaper).
 */
export interface FloorOptions { contrast: boolean; dark: boolean; clarity: number; hostile?: number }

const density = (alpha: number) => -Math.log(1 - alpha);
/**
 * The floor's alpha for a panel of `kind`: [`TINT_FLOOR_DENSE`] at clarity 0, [`TINT_FLOOR`] at 100, and never below
 * [`TINT_FLOOR`], whatever the clarity (a value that is not a number counts as 0, the densest). The same for Regular
 * and Clear glass: Regular's own frost is not credited. In between the curve is linear in optical density
 * (−ln(1 − alpha)), so the share of the wallpaper that comes through (1 − alpha) changes by the same factor at each
 * step, which the eye sees as even steps. Increase Contrast raises the floor to [`TINT_FLOOR_CONTRAST`] where clarity
 * leaves it thinner, and never thins it.
 */
export function floorAlpha(kind: PanelKind, o: FloorOptions): number {
  const theme = o.dark ? "dark" : "light";
  const least = TINT_FLOOR[kind][theme];
  const t = Number.isFinite(o.clarity) ? Math.min(Math.max(o.clarity, 0), 100) / 100 : 0;
  const alpha = Math.max(least, r3(1 - Math.exp(-(density(TINT_FLOOR_DENSE[kind][theme]) * (1 - t) + density(least) * t))));
  // Fog thins the floor only where what is behind the panel is kinder than the worst wallpaper, and never under Increase Contrast.
  if (o.contrast) return Math.max(alpha, TINT_FLOOR_CONTRAST[kind][theme]);
  return o.hostile === undefined ? alpha : foggedAlpha(alpha, o.hostile);
}

/**
 * The tint of a chrome panel at `area` under fog: the floor set for the brightest (dark theme) or darkest (light) part
 * of the wallpaper behind that patch, with the person's tint under it counted in. Outside the picture: the full floor.
 */
export function fogTint(area: Rect, fog: PanelFog, win: Size): Rgba {
  return floorTint(fog.user, "chrome", { ...fog.floor, hostile: fogHostile(area, fog, win) });
}
function fogHostile(area: Rect, fog: PanelFog, win: Size): number {
  return withTint(hostility(regionTone(fog.backdrop, area, win), fog.floor.dark), fog.user, fog.floor.dark);
}

/**
 * The contrast of the faintest chrome text over the hardest of `areas` (the meter in Settings): measured against the
 * wallpaper when fog has it, otherwise against the worst wallpaper.
 */
export function chromeContrast(look: PanelLook, areas: readonly Rect[], win: Size | null, dark: boolean): number {
  const fog = look.fog;
  if (!fog || !win || !areas.length) return chromeRatio(look.tint.chrome, 1, dark);
  let min = Infinity;
  // The panel's tint already holds the person's tint and the floor: lay it over the worst grey behind that patch.
  for (const a of areas) min = Math.min(min, chromeRatio(fogTint(a, fog, win), hostility(regionTone(fog.backdrop, a, win), dark), dark));
  return min;
}

/**
 * The tint a panel of `kind` is sent with: the person's own tint (`user`, from [`tintRgba`], already stronger under
 * Increase Contrast) with the theme's legibility floor ([`floorAlpha`]) laid over it, as one colour is laid over another
 * (source-over). Their tint adds to the floor and never replaces it: whatever it is (Light in the dark theme, a bright
 * accent), what lies under the floor is at worst the worst wallpaper, so the floor's contrast guarantee holds. The
 * result is never more transparent than the floor.
 */
export function floorTint(user: Rgba | null, kind: PanelKind, o: FloorOptions): Rgba {
  const a0 = floorAlpha(kind, o);
  const c0 = o.dark ? 0 : 1;
  if (!user) return [c0, c0, c0, a0];
  const [r, g, b, a1] = user;
  const a = a0 + a1 * (1 - a0);
  const mix = (c1: number) => r3((c0 * a0 + c1 * a1 * (1 - a0)) / a);
  return [mix(r), mix(g), mix(b), r3(a)];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** `rgb(…)` / `rgba(…)` from `getComputedStyle` → 0..=1 channels. */
export function parseCssRgb(css: string): Rgb | null {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(css.trim());
  if (!m) return null;
  const c = [m[1], m[2], m[3]].map((v) => Math.min(Math.max(Number(v) / 255, 0), 1));
  return c.some((v) => !Number.isFinite(v)) ? null : (c as Rgb);
}

/** A wallpaper path the desktop will take (an absolute path), or null for "no wallpaper". */
export function wallpaperPath(p: string | null): string | null {
  if (typeof p !== "string" || !p.startsWith("/") || new TextEncoder().encode(p).length > MAX_PATH) return null;
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f]/.test(p) ? null : p;
}

const clampTo = (n: number, max: number) => (Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0);

/**
 * The `glass config` message. `enabled` follows the Look choice and Reduce Transparency, not `supported` (the answer
 * to this very message is how the shell learns `supported`). The sheen follows the pointer only under full motion
 * and without the OS's Reduce Motion (design § 9).
 */
export function configMessage(p: { look: "classic" | "liquid"; reduceTransparency: boolean; wallpaper: string | null; reflection: GlassReflection; motionFull: boolean; reduceMotion: boolean }) {
  const enabled = p.look === "liquid" && !p.reduceTransparency;
  const r = p.reflection;
  return {
    type: "glass", op: "config", enabled,
    wallpaper: enabled ? wallpaperPath(p.wallpaper) : null,
    reflection: { rim: clampTo(r.rim, 100), sheen: clampTo(r.sheen, 100), bloom: clampTo(r.bloom, 100), angle: clampTo(r.angle, 360), follow: !!r.follow && p.motionFull && !p.reduceMotion },
  };
}

/**
 * The desktop's answer to `config`: `{supported, enabled, increaseContrast?, lowPower?}`. `increaseContrast` is the
 * system setting as AppKit reports it (absent from older hosts: false). `lowPower` is macOS Low Power Mode, kept only
 * when the host sent it, so an answer without it leaves what is known alone.
 */
export function parseGlassState(raw: unknown): { supported: boolean; enabled: boolean; increaseContrast: boolean; lowPower?: boolean; backdrop?: Backdrop } | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.supported !== "boolean" || typeof m.enabled !== "boolean") return null;
  if (m.increaseContrast !== undefined && typeof m.increaseContrast !== "boolean") return null;
  if (m.lowPower !== undefined && typeof m.lowPower !== "boolean") return null;
  // `backdrop` (glassFog.ts): the wallpaper the desktop draws, sampled. A malformed one is left out, not the answer.
  const backdrop = parseBackdrop(m.backdrop);
  return { supported: m.supported, enabled: m.enabled, increaseContrast: m.increaseContrast === true, ...(typeof m.lowPower === "boolean" ? { lowPower: m.lowPower } : {}), ...(backdrop ? { backdrop } : {}) };
}

// ───────────────────────────── live state ─────────────────────────────

const media = (q: string) => (typeof window === "undefined" ? undefined : window.matchMedia?.(q));
function mediaSignal(q: string) {
  const m = media(q);
  const s = signal(!!m?.matches);
  m?.addEventListener?.("change", (e) => { s.value = e.matches; });
  return s;
}
/** The OS's Reduce Motion: no sheen follow (design § 9). */
export const reduceMotion = mediaSignal("(prefers-reduced-motion: reduce)");
/** The OS's Increase Contrast as the web view sees it. */
const contrastMedia = mediaSignal("(prefers-contrast: more)");
/** The OS's Increase Contrast as the desktop reports it (AppKit; authoritative where the web view does not say). */
const contrastNative = signal(false);
/** The OS's Increase Contrast, from either source: a stronger tint (design § 9). */
export const increaseContrast = computed(() => contrastMedia.value || contrastNative.value);

/** Whether the native layer last said it is drawing glass (the `enabled` of `__MINI_SHELL__.glass`). */
export const glassNativeEnabled = signal(false);

/**
 * The wallpaper behind the glass as the desktop last sampled it (glassFog.ts), or null when Mini does not know what is
 * behind the glass: no wallpaper (the desktop shows through), a host that does not sample, or a wallpaper changed since.
 */
export const glassBackdrop = computed<Backdrop | null>(() => {
  const s = sampled.value;
  return s && s.wallpaper === glassWallpaper.value ? s.backdrop : null;
});
/** The last backdrop and the wallpaper it was sampled from: a backdrop for another picture is never used. */
const sampled = signal<{ wallpaper: string; backdrop: Backdrop } | null>(null);

/** Called by the desktop with `{supported, enabled, increaseContrast, backdrop?}`. Exposed as `window.__MINI_SHELL__.glass`. */
export function receiveGlassState(raw: unknown): boolean {
  const s = parseGlassState(raw);
  if (!s) return false;
  setGlassSupported(s.supported);
  contrastNative.value = s.increaseContrast;
  if (s.lowPower !== undefined) setLowPowerMode(s.lowPower);
  const wallpaper = glassWallpaper.peek();
  sampled.value = s.backdrop && wallpaper ? { wallpaper, backdrop: s.backdrop } : null;
  if (s.enabled && !glassNativeEnabled.value) forgetSent(); // freshly on: send the whole list again
  glassNativeEnabled.value = s.enabled;
  scheduleGlass();
  return true;
}

/**
 * `painted` is what the last full collection found (see `painted()`), reused while only a scroll moves the frame.
 * `rect` and `placed` are the frame's window rect and its panels placed in it, as the last collection left them; `dirty`
 * is set when the app reported new panels since, so only this frame is placed again (`placeDirtyFrames`).
 */
interface FrameEntry {
  prefix: string; el: Element; visible: () => boolean; panels: readonly GlassPanelReport[];
  painted?: boolean; rect?: Rect; placed?: Measured[]; dirty?: boolean;
}
const frames = new Map<number, FrameEntry>();
let nextFrame = 1;

/** A handle an app frame keeps for its iframe: hand it the app's panel reports; dispose on unmount. */
export interface GlassFrame { report(panels: readonly GlassPanelReport[]): void; changed(): void; dispose(): void }

/**
 * Register an app's iframe as a glass source. `visible` is read on every collection (a hidden frame contributes
 * nothing). Panel ids are namespaced `f<n>.` so two apps never collide.
 */
export function registerGlassFrame(el: Element, visible: () => boolean): GlassFrame {
  const key = nextFrame++;
  const entry: FrameEntry = { prefix: `f${key}.`, el, visible, panels: [] };
  frames.set(key, entry);
  observe(el);
  return {
    // New panels, same frame geometry: only this frame is placed again, from its cached rect.
    report(panels) { entry.panels = panels; entry.dirty = true; request(PASS_FRAMES); },
    changed: scheduleGlass,
    dispose() { if (frames.delete(key)) { unobserve(el); scheduleGlass(); } },
  };
}

const autoIds = new WeakMap<Element, string>();
let nextShellId = 1;

/**
 * One shell glass element as the last full collection read it: everything but where it is (`radius` unzoomed).
 * `cssRadius`: the radius comes from the computed border radius (no `data-glass-radius`), so it can animate.
 * `empty`: it had no size then (nothing else was read): it is placed once a rect shows it has one, by a full collection.
 */
interface ShellGlass {
  el: HTMLElement; id: string; radius: number; depth: number; style?: GlassStyle; group?: string; content?: boolean;
  cssRadius?: boolean; empty?: boolean;
}
/** Null until the first full collection. */
let shellGlass: ShellGlass[] | null = null;
/** The elements of `shellGlass`, to tell a resize of a known panel from one of an element the collection left out. */
let shellKnown = new Set<Element>();
/** The window rect each observed element had when last measured: what a ResizeObserver's first report is compared to. */
const rectOf = new WeakMap<Element, Rect>();

const placeShellGlass = (g: ShellGlass, rect: Rect, zoom: number): Measured =>
  ({ id: g.id, rect, radius: g.radius * zoom, depth: g.depth, ...(g.style ? { style: g.style } : {}), ...(g.group ? { group: g.group } : {}), ...(g.content ? { content: g.content } : {}) });

/** The shell document's own `[data-glass]` elements, measured in window CSS pixels. Remembered for `remeasureShell`. */
export function measureShell(doc: Document, zoom: number): Measured[] {
  const out: Measured[] = [];
  const found: ShellGlass[] = [];
  shellGlass = found;
  for (const el of observed) if (!el.isConnected) unobserve(el);
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-glass]"))) {
    // Observed even while it has no size or is hidden: the resize that gives it one is then reported.
    observe(el);
    const rect = toWindowRect(el.getBoundingClientRect(), zoom);
    rectOf.set(el, rect);
    if (rect.w <= 0 || rect.h <= 0) { found.push({ el, id: "", radius: 0, depth: 0, empty: true }); continue; }
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    const given = el.dataset.glassId;
    let id = given && isPanelId(given) ? given : autoIds.get(el);
    if (!id) {
      id = `g${nextShellId++}`;
      autoIds.set(el, id);
    }
    const radius = Number(el.dataset.glassRadius ?? parseFloat(cs.borderTopLeftRadius));
    const style = el.dataset.glass === "clear" ? "clear" : el.dataset.glass === "regular" ? "regular" : undefined;
    const group = el.dataset.glassGroup;
    const content = el.dataset.glassTint === "content";
    const g: ShellGlass = { el, id: `s.${id}`, radius: Number.isFinite(radius) ? radius : 0, depth: depthOf(el.dataset.glassDepth), ...(style ? { style } : {}), ...(group ? { group: `s.${group}` } : {}), ...(content ? { content } : {}), ...(el.dataset.glassRadius === undefined ? { cssRadius: true } : {}) };
    found.push(g);
    out.push(placeShellGlass(g, rect, zoom));
  }
  shellKnown = new Set(found.map((g) => g.el));
  return out;
}

/**
 * The shell glass the last `measureShell` found, at its current place: a scroll moves elements but adds, removes and
 * restyles none, so only their rects are read again. Null before any full collection, or when one has left the
 * document, or one that had no size has one now: collect in full instead.
 * All reads, rects first and in one go: a single layout, no write between them. `restyle` also reads again the radius of
 * the elements that take it from their computed style, which a transition can animate (the follow frames).
 */
function remeasureShell(zoom: number, restyle = false): Measured[] | null {
  if (!shellGlass) return null;
  const out: Measured[] = [];
  for (const g of shellGlass) {
    if (!g.el.isConnected) return null;
    const rect = toWindowRect(g.el.getBoundingClientRect(), zoom);
    rectOf.set(g.el, rect);
    const sized = rect.w > 0 && rect.h > 0;
    if (g.empty) { if (sized) return null; continue; }
    if (restyle && g.cssRadius) { const r = parseFloat(getComputedStyle(g.el).borderTopLeftRadius); g.radius = Number.isFinite(r) ? r : 0; }
    if (sized) out.push(placeShellGlass(g, rect, zoom));
  }
  return out;
}

/**
 * False for an element that is laid out but draws nothing: hidden, or under an ancestor at opacity 0. The Island app's
 * frame is laid out that way while it measures itself (IslandHost's probe box), and glass under it would be a panel
 * with nothing on it.
 */
function painted(el: Element): boolean {
  if (getComputedStyle(el).visibility === "hidden") return false;
  for (let n: Element | null = el; n; n = n.parentElement) if (getComputedStyle(n).opacity === "0") return false;
  return true;
}

/**
 * Every app frame's panels, placed in the window. A frame that is hidden, detached or not painted contributes none.
 * `scrolled`: only a scroll happened since the last call, so a frame's painted check (a style read up its ancestors) is
 * reused rather than read again.
 */
export function measureFrames(zoom: number, scrolled = false): Measured[] {
  const out: Measured[] = [];
  for (const f of frames.values()) {
    f.rect = f.placed = undefined;
    f.dirty = false;
    if (!f.panels.length || !f.visible() || !f.el.isConnected) continue;
    // A frame found not painted is looked at again: it is the one that can have become painted since.
    if (!scrolled || f.painted === undefined || !f.painted) f.painted = painted(f.el);
    if (!f.painted) continue;
    const rect = toWindowRect(f.el.getBoundingClientRect(), zoom);
    rectOf.set(f.el, rect);
    if (rect.w > 0 && rect.h > 0) {
      f.rect = rect;
      f.placed = placeFramePanels(f.panels, rect, zoom, f.prefix);
      out.push(...f.placed);
    }
  }
  return out;
}

/**
 * The frames' panels when only some app reported new ones: those frames are placed again from their cached rect, the
 * rest reuse what the last collection placed. No DOM read. Null when a frame has nothing cached to go by (it was
 * hidden, unpainted or empty then): collect in full instead.
 */
function placeDirtyFrames(zoom: number): Measured[] | null {
  const out: Measured[] = [];
  for (const f of frames.values()) {
    const dirty = f.dirty;
    f.dirty = false;
    if (!f.panels.length || !f.visible() || !f.el.isConnected) continue;
    if (dirty) {
      if (!f.rect || !f.painted) return null;
      f.placed = placeFramePanels(f.panels, f.rect, zoom, f.prefix);
    } else if (!f.placed) return null;
    out.push(...f.placed);
  }
  return out;
}

/** The kit accent (`--accent`, which follows the system accent), resolved through a probe element. */
function accentRgb(): Rgb | null {
  if (typeof document === "undefined" || !document.body) return null;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;color:var(--accent)";
  document.body.appendChild(probe);
  try { return parseCssRgb(getComputedStyle(probe).color); } finally { probe.remove(); }
}

let darkTheme: () => boolean = () => false;
/** The look every panel gets unless it picks its own style. Reactive: re-syncs when a setting changes. */
const panelLook = computed<PanelLook>(() => {
  const o = { contrast: increaseContrast.value, dark: darkTheme() };
  const user = tintRgba(glassTint.value, glassTintStrength.value, { ...o, accent: glassTint.value === "accent" ? accentRgb() : null });
  const f = { ...o, clarity: glassClarity.value };
  const backdrop = glassFog.value === "auto" ? glassBackdrop.value : null;
  return {
    style: glassStyle.value, tint: { chrome: floorTint(user, "chrome", f), content: floorTint(user, "content", f) },
    ...(backdrop && !o.contrast ? { fog: { backdrop, user, floor: f } } : {}),
  };
});

/** The window's size in window CSS pixels (the unit of every measured rect). */
function windowSize(): Size | null {
  if (typeof window === "undefined" || !(window.innerWidth > 0)) return null;
  const z = shellZoom();
  return { w: window.innerWidth * z, h: window.innerHeight * z };
}
/** The chrome panels the last sync drew, for the meter. */
const chromeAreas = signal<readonly Rect[]>([]);
/**
 * The meter in Settings: the contrast of the faintest chrome text over the hardest patch of what is behind the glass,
 * live. Against the worst wallpaper while Mini does not know what is behind it.
 */
export const glassContrast = computed(() => chromeContrast(panelLook.value, chromeAreas.value, glassBackdrop.value ? windowSize() : null, darkTheme()));
/** Whether the meter measured the real wallpaper (true) or the worst case (false). */
export const glassContrastMeasured = computed(() => !!panelLook.value.fog && chromeAreas.value.length > 0);

/** Glass is synced only while it is the look actually shown. */
const active = computed(() => effectiveLook.value === "liquid");

let raf = 0;
let followUntil = 0;
let lastSent: string | null = null;
/** What the last collection measured, to tell a frame that changed nothing from one that must post. */
let lastMeasured: readonly Measured[] | null = null;
let lastLook: PanelLook | null = null;
let lastWin: Size | null = null;
/** The shell's part of the last collection, reused while only an app's panels changed. */
let shellPart: Measured[] | null = null;

/**
 * How much the next flush has to read. The strongest request since the last flush wins:
 * - `PASS_FRAMES`: only an app reported new panels: place that frame again from its cached rect, read nothing.
 * - `PASS_RECTS`: things only moved or resized (a scroll, a resize report, an animation frame): read every rect again
 *   in one go, reuse the elements and styles the last full collection read.
 * - `PASS_FULL`: anything else (an element added, removed or restyled, a frame registered): read everything.
 */
const PASS_FRAMES = 1, PASS_RECTS = 2, PASS_FULL = 3;
let need = 0;
/** The zoom the last full collection read (a zoom change resizes, which collects in full). */
let lastZoom = 1;
/** A follow frame (animation, drag) was scheduled as rects only, so one full collection must close it. */
let followedRects = false;
/** The next flush is a follow frame: it also reads the radii a transition can animate. */
let followFrame = false;
/** How long after the last scroll event every element and style is read again, in case a scroll restyled something. */
export const SCROLL_SETTLE_MS = 150;
let settleTimer: ReturnType<typeof setTimeout> | undefined;

/** Collect and post on the next animation frame (coalesced: one sync per frame at most). */
export function scheduleGlass(): void { request(PASS_FULL); }

/** A scroll moved glass: collect on the next frame reading only rects, then in full once scrolling has settled. */
function scheduleScroll(): void {
  request(PASS_RECTS);
  clearTimeout(settleTimer);
  settleTimer = setTimeout(scheduleGlass, SCROLL_SETTLE_MS);
}

function request(pass: number) {
  need = Math.max(need, pass);
  if (raf || typeof requestAnimationFrame === "undefined") return;
  raf = requestAnimationFrame(flush);
}

/** Every field the desktop is told about, compared one by one: cheaper than serialising both lists. */
const sameSize = (a: Size | null, b: Size | null) => a === b || (!!a && !!b && a.w === b.w && a.h === b.h);
function sameRects(a: readonly Rect[], b: readonly Rect[]): boolean {
  return a.length === b.length && a.every((r, i) => sameRect(r, b[i]!));
}
function sameMeasured(a: readonly Measured[], b: readonly Measured[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    if (x.id !== y.id || x.radius !== y.radius || x.depth !== y.depth || x.style !== y.style || x.group !== y.group || x.content !== y.content || !sameRect(x.rect, y.rect)) return false;
  }
  return true;
}

/** Forget what was sent, so the next collection posts even if nothing moved (glass was off, or just came on). */
function forgetSent() { lastSent = null; lastMeasured = null; }

/** Read what `pass` asks for. App glass first, shell glass after it: later panels draw on top, so shell popovers sit above app panels. */
function collect(pass: number, restyle: boolean): { frames: Measured[]; shell: Measured[] } {
  if (pass === PASS_FRAMES && shellPart) {
    const frames = placeDirtyFrames(lastZoom);
    if (frames) return { frames, shell: shellPart };
  } else if (pass === PASS_RECTS) {
    const shell = remeasureShell(lastZoom, restyle);
    if (shell) return { frames: measureFrames(lastZoom, true), shell };
  }
  lastZoom = shellZoom();
  return { frames: measureFrames(lastZoom), shell: measureShell(document, lastZoom) };
}

function flush() {
  raf = 0;
  const pass = need;
  need = 0;
  const restyle = followFrame;
  followFrame = false;
  if (!active.value || typeof document === "undefined") return;
  const { frames: appPanels, shell } = collect(pass, restyle);
  shellPart = shell;
  const measured = [...appPanels, ...shell];
  const look = panelLook.value;
  // Nothing moved, resized or restyled since the last post: no panel list to build, nothing to serialise or send.
  // Under fog the window's size matters too: the wallpaper is laid over the whole window, so a resize moves what is behind a panel.
  const win = look.fog ? windowSize() : null;
  if (!(lastMeasured && look === lastLook && sameSize(win, lastWin) && sameMeasured(measured, lastMeasured))) {
    lastMeasured = measured;
    lastLook = look;
    lastWin = win;
    const panels = buildPanels(measured, look, win ?? undefined);
    if (look.fog) {
      const areas = measured.filter((m) => !m.content).map((m) => m.rect);
      if (!sameRects(areas, chromeAreas.peek())) chromeAreas.value = areas;
    }
    const key = JSON.stringify(panels);
    if (key !== lastSent) {
      lastSent = key;
      postDesktop({ type: "glass", op: "sync", panels });
    }
  }
  // A CSS transition or animation moves elements without resizing them: follow it frame by frame (design § 9,
  // "sync in the same frame, no implicit animations"). So does a live pane drag or sidebar resize. Those frames read
  // rects only (the start and the end of the follow collect in full); without ResizeObserver, whose reports are what
  // tells a frame from a resize, every frame collects in full as before.
  if (performance.now() < followUntil || document.querySelector(".shell.is-resizing, .shell.is-dragging")) {
    if (typeof ResizeObserver === "undefined") scheduleGlass();
    else { followedRects = followFrame = true; request(PASS_RECTS); }
  } else if (followedRects) {
    followedRects = false;
    scheduleGlass();
  }
}

function follow(ms = 260) { followUntil = Math.max(followUntil, performance.now() + ms); scheduleGlass(); }

// Resize observation: shell glass elements and app iframes. Created on first use (not in tests without a DOM).
let ro: ResizeObserver | null = null;
const observed = new Set<Element>();
function observe(el: Element) {
  if (observed.has(el) || typeof ResizeObserver === "undefined") return;
  ro ??= new ResizeObserver(onResized);
  ro.observe(el);
  observed.add(el);
}
function unobserve(el: Element) { if (observed.delete(el)) { ro?.unobserve(el); sizes.delete(el); } }

/** The size each observed element last reported. */
const sizes = new WeakMap<Element, { w: number; h: number }>();
/**
 * Resize reports. Observing an element reports its size at once: that is a change only if it differs from the rect the
 * last collection measured, so a report that says nothing new asks for nothing. A real resize asks for a rects-only
 * collection (any other glass may have moved with it, which only a rect read can tell); one of an element the last
 * collection left out (hidden then) asks for a full one.
 */
function onResized(entries: readonly ResizeObserverEntry[]) {
  let changed = false;
  let unknown = false;
  for (const e of entries) {
    const box = e.borderBoxSize?.[0];
    const w = box ? box.inlineSize : e.contentRect.width;
    const h = box ? box.blockSize : e.contentRect.height;
    const prev = sizes.get(e.target);
    sizes.set(e.target, { w, h });
    const at = rectOf.get(e.target);
    if (prev ? prev.w === w && prev.h === h : !!at && Math.abs(at.w - w * lastZoom) <= 1 && Math.abs(at.h - h * lastZoom) <= 1) continue;
    changed = true;
    if (!shellKnown.has(e.target)) {
      const frame = [...frames.values()].find((f) => f.el === e.target);
      if (!frame) unknown = true;
      else frame.painted = undefined; // a frame that grows may have just become painted: look at it again
    }
  }
  if (unknown) scheduleGlass();
  else if (changed) request(PASS_RECTS);
}

let installed = false;

/**
 * Wire the bridge to the desktop. Idempotent; call once at startup. `dark` reads the resolved theme (a signal read, so
 * the tint follows it); passed in because store.ts must not be imported from state modules it imports.
 */
/**
 * The window's key state on the root as `data-glass-key="on" | "off"`. macOS draws native glass without its tint while
 * the window is not key (the owner sees this as the sidebar going pale and hard to read when coming back from another
 * app), so liquid.css puts a scheme-matched scrim of the same alpha as the floor under glass panels while it is "off":
 * the text targets then hold whether or not the native tint is drawn. Its own attribute, not `data-frame`.
 */
export const GLASS_KEY_ATTR = "data-glass-key";
export function syncGlassKey(doc: Document, key: boolean): void {
  const v = key ? "on" : "off";
  if (doc.documentElement.getAttribute(GLASS_KEY_ATTR) !== v) doc.documentElement.setAttribute(GLASS_KEY_ATTR, v);
}
const KEY_ACTIVITY = ["pointermove", "pointerdown", "keydown", "mouseenter"] as const;
/** Follow the window's key state on the root. Returns a teardown that removes every listener, the tick and the observer. */
export function trackGlassKey(w: Window): () => void {
  const doc = w.document;
  let lastKey: boolean | null = null;
  const sync = () => {
    const key = doc.hasFocus();
    if (lastKey === key) return;
    lastKey = key;
    syncGlassKey(doc, key);
  };
  w.addEventListener("focus", sync); w.addEventListener("blur", sync);
  doc.addEventListener("visibilitychange", sync);
  // WKWebView sends no blur/focus event to a window when another window of the same app becomes key (measured on
  // macOS 26: hasFocus() went false with no event), so the scrim would stay "on" over a dimmed material. Also check
  // on any pointer or key activity and on a slow tick: one cached boolean read, a DOM write only when it changed. A hidden
  // document has nothing to show, so the tick skips it (visibilitychange covers the return).
  for (const ev of KEY_ACTIVITY) doc.addEventListener(ev, sync, { passive: true, capture: true });
  const tick = w.setInterval(() => { if (doc.visibilityState !== "hidden") sync(); }, 500);
  // Hiding then showing the window can drop root attributes: restore this one on every pass of the observer below.
  const mo = new MutationObserver(() => {
    if (!doc.documentElement.hasAttribute(GLASS_KEY_ATTR)) {
      lastKey = null;
      sync();
    }
  });
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: [GLASS_KEY_ATTR] });
  sync();
  return () => {
    w.removeEventListener("focus", sync); w.removeEventListener("blur", sync);
    doc.removeEventListener("visibilitychange", sync);
    for (const ev of KEY_ACTIVITY) doc.removeEventListener(ev, sync, { capture: true });
    w.clearInterval(tick); mo.disconnect();
  };
}

export function installGlassBridge(opts: { dark: () => boolean }): void {
  darkTheme = opts.dark;
  const w = typeof window === "undefined" ? undefined : (window as Window & { __MINI_SHELL__?: Record<string, unknown> });
  if (installed || !w) return;
  installed = true;
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { glass: receiveGlassState }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran: add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
  // Only install the continuous desktop key-state tracker while Liquid Glass is active on desktop; otherwise
  // sync once on focus/blur/visibilitychange with zero pointermove or 500ms polling overhead.
  if (!isDesktop()) {
    const syncOnce = () => syncGlassKey(w.document, w.document.hasFocus());
    w.addEventListener("focus", syncOnce);
    w.addEventListener("blur", syncOnce);
    w.document.addEventListener("visibilitychange", syncOnce);
    syncOnce();
    return;
  }
  let stopKeyTrack: (() => void) | null = null;
  effect(() => {
    const on = active.value;
    if (on && !stopKeyTrack) {
      stopKeyTrack = trackGlassKey(w);
    } else if (!on && stopKeyTrack) {
      stopKeyTrack();
      stopKeyTrack = null;
      syncGlassKey(w.document, w.document.hasFocus());
    }
  });
  probeGlassMachine();

  effect(() => {
    postDesktop(configMessage({
      look: lookPref.value, reduceTransparency: liquidBlocked.value, wallpaper: glassWallpaper.value,
      reflection: glassReflection.value, motionFull: glassMotion.value === "full", reduceMotion: reduceMotion.value,
    }));
  });

  // Anything that can move, add or restyle a glass element schedules a collection; only while glass is shown.
  const IGNORED_PROPS = new Set(["color", "background-color", "border-color", "fill", "stroke", "box-shadow", "outline-color", "text-decoration-color", "opacity"]);
  const onResize = () => scheduleGlass();
  const onScroll = () => scheduleScroll();
  const onAnim = (e: Event) => {
    if ("propertyName" in e && IGNORED_PROPS.has((e as TransitionEvent).propertyName)) return;
    const t = e.target;
    if (t instanceof Element) {
      if (t.classList.contains("mini-spin") || t.classList.contains("mini-skel")) return;
      // Only transitions on a glass element itself or an ancestor containing one can move glass geometry;
      // buttons/rows inside `.sidebar` or `#main` must not trigger a 1s rAF DOM-read storm.
      if (!t.hasAttribute("data-glass") && !t.querySelector("[data-glass]")) return;
    }
    follow();
  };
  const onAnimEnd = (e: Event) => {
    if ("propertyName" in e && IGNORED_PROPS.has((e as TransitionEvent).propertyName)) return;
    const t = e.target;
    if (t instanceof Element) {
      if (t.classList.contains("mini-spin") || t.classList.contains("mini-skel")) return;
      if (!t.hasAttribute("data-glass") && !t.querySelector("[data-glass]")) return;
    }
    scheduleGlass();
  };
  const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => scheduleGlass());
  let pointerRaf = 0;
  let pointer: { x: number; y: number } | null = null;
  let lastPtrSent: { x: number; y: number; at: number } | null = null;
  const onPointer = (e: PointerEvent) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (pointerRaf) return;
    pointerRaf = requestAnimationFrame(() => {
      pointerRaf = 0;
      if (!pointer) return;
      const now = performance.now();
      const z = shellZoom();
      const x = Math.round(pointer.x * z);
      const y = Math.round(pointer.y * z);
      if (lastPtrSent && now - lastPtrSent.at < 32 && Math.abs(x - lastPtrSent.x) < 3 && Math.abs(y - lastPtrSent.y) < 3) return;
      lastPtrSent = { x, y, at: now };
      postDesktop({ type: "glass", op: "pointer", x, y });
    });
  };
  const following = computed(() => active.value && glassReflection.value.follow && glassMotion.value === "full" && !reduceMotion.value);

  effect(() => {
    if (!active.value) { forgetSent(); return; }
    // Read the look here too, so a settings change re-syncs.
    void panelLook.value;
    mo?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-glass", "data-glass-id", "data-glass-radius", "data-glass-depth", "data-glass-group", "data-glass-tint", "data-stage", "data-skin", "data-layout-mode", "hidden"] });
    w.addEventListener("resize", onResize);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    for (const t of ["transitionrun", "animationstart"]) document.addEventListener(t, onAnim, true);
    for (const t of ["transitionend", "transitioncancel", "animationend"]) document.addEventListener(t, onAnimEnd, true);
    forgetSent();
    scheduleGlass();
    return () => {
      mo?.disconnect();
      clearTimeout(settleTimer);
      w.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onScroll, { capture: true });
      for (const t of ["transitionrun", "animationstart"]) document.removeEventListener(t, onAnim, true);
      for (const t of ["transitionend", "transitioncancel", "animationend"]) document.removeEventListener(t, onAnimEnd, true);
    };
  });

  effect(() => {
    if (!following.value) return;
    w.addEventListener("pointermove", onPointer, { passive: true });
    return () => { w.removeEventListener("pointermove", onPointer); pointer = null; };
  });
}
