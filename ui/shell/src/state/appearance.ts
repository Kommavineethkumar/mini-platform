// Accent colour and density (docs/design/quick-style/DESIGN.md): Settings › Appearance and the Look panel (⌘⇧L) share these
// two signals. Each lives in two places, like `general.motion` (state/motion.ts): a `localStorage` copy so the first paint is
// right (index.html applies it before the bundle loads), and a core setting so it follows the person to another window,
// profile or device (`appearance.accent`, `appearance.density`, flat keys like `appearance.sidebarTint`). The host may store,
// ignore or refuse them: anything that is not one of the values below reads as "not set", and the device keeps its choice.
//
// Applied as attributes on <html> (`data-accent`, `data-density`); styles.css turns them into the kit's tokens (`--sys-accent`,
// `--focus-ring`, the density tokens). "system" and "comfortable" remove the attribute, so the kit's own defaults stand.
// Reduce transparency (`appearance.transparency`: "system" | "reduced" | "full") writes the kit's own `html[data-transparency]`
// ("full" keeps the glass even when the system asks to reduce it), and
// Increase contrast (`appearance.contrast`: "system" | "more") the kit's `html[data-contrast]`; "system" leaves the kit's
// media queries (`prefers-reduced-transparency`, `prefers-contrast`) to decide.
// The person's Looks (`appearance.looks`, named bundles; state/looks.ts applies them) are kept here too, validated on read.
// Each setting that is one value out of a list is declared once in state/appearanceSettings.ts; the keys, validators,
// readers, signals, setters and sync below are built from those records and exported under the names they always had.
// Leaf module: it imports no store, so the store can import it.
import { effect, signal, type Signal } from "@preact/signals";
import { api } from "../api/client";
import {
  APPEARANCE as S, isObj, markableRoot, writeAttr,
  type Accent, type ColorFilter, type Contrast, type Density, type IconPack, type Setting, type Targets, type Transparency, type WindowBackdrop,
} from "./appearanceSettings";
import { desktopAccent } from "./desktopAccent";
import { iconPack } from "./iconPacks";

export type { Accent, ColorFilter, Contrast, Density, Targets, Transparency, WindowBackdrop };

/**
 * The accents, with the colour each theme uses. Chosen so white text (`--on-accent`, menus' highlighted rows) keeps 4.5:1 on
 * the accent and the accent keeps 3:1 on --ground, --side and --raised, in light and dark (appearance.test.ts measures it).
 */
export const ACCENTS: readonly { readonly id: Accent; readonly label: string; readonly light: string; readonly dark: string }[] = [
  { id: "system", label: "System", light: "", dark: "" },
  { id: "blue", label: "Blue", light: "#0a63d6", dark: "#2a6fe3" },
  { id: "violet", label: "Violet", light: "#7c3fd6", dark: "#8750e3" },
  { id: "pink", label: "Pink", light: "#c4246e", dark: "#cc3579" },
  { id: "red", label: "Red", light: "#d0281f", dark: "#d63a30" },
  { id: "orange", label: "Orange", light: "#b04a00", dark: "#c2570a" },
  { id: "green", label: "Green", light: "#1a7a35", dark: "#23833c" },
  { id: "graphite", label: "Graphite", light: "#5c5f66", dark: "#6e7179" },
];
export const DENSITIES: readonly { readonly id: Density; readonly label: string }[] = [
  { id: "comfortable", label: "Comfortable" },
  { id: "compact", label: "Compact" },
];

export const ACCENT_KEY = S.accent.key;
export const DENSITY_KEY = S.density.key;
/** The device's copies, read by index.html before the first paint. */
export const ACCENT_LS = S.accent.ls;
export const DENSITY_LS = S.density.ls;
export const TRANSPARENCY_KEY = S.transparency.key;
export const TRANSPARENCY_LS = S.transparency.ls;
export const LOOKS_LS = "mini.looks";
export const isTransparency = S.transparency.is;
export const BACKDROP_KEY = S.backdrop.key;
export const BACKDROP_LS = S.backdrop.ls;
export const isWindowBackdrop = S.backdrop.is;
export const CONTRAST_KEY = S.contrast.key;
export const CONTRAST_LS = S.contrast.ls;
export const isContrast = S.contrast.is;
// Bigger targets (`appearance.targets`: "default" | "large") writes `html[data-targets]`, which styles.css turns into the
// finger-sized hit tokens even under a mouse; Colour filter (`appearance.colorFilter`: "none" | "greyscale") writes
// `html[data-filter]`. Both came with Accessibility that previews (settings.html#access, labs.a11ypreview).
export const TARGETS_KEY = S.targets.key;
export const TARGETS_LS = S.targets.ls;
export const isTargets = S.targets.is;
export const COLOR_FILTER_KEY = S.colorFilter.key;
export const COLOR_FILTER_LS = S.colorFilter.ls;
export const isColorFilter = S.colorFilter.is;

/** White on every accent (4.5:1 or more, measured in appearance.test.ts). */
export const ON_ACCENT = "#ffffff";
/**
 * What app frames are told (CONTRACT § 5 `accent`): the accent's colour for the resolved theme and the text colour on it, or
 * null for "system" (the app keeps the kit's own accent; on Linux a desktop accent stands in, state/desktopAccent.ts). Only the table's own hex values ever leave the shell.
 */
export function accentFor(a: Accent, theme: "light" | "dark"): { accent: string | null; onAccent?: string } {
  const id = a === "system" ? (desktopAccent.value ?? a) : a;
  const c = ACCENTS.find((x) => x.id === id)?.[theme];
  return c && /^#[0-9a-f]{6}$/i.test(c) ? { accent: c, onAccent: ON_ACCENT } : { accent: null };
}

export const isAccent = S.accent.is;
export const isDensity = S.density.is;

export const accentFromSettings = S.accent.fromSettings;
export const densityFromSettings = S.density.fromSettings;
export const transparencyFromSettings = S.transparency.fromSettings;
export const contrastFromSettings = S.contrast.fromSettings;
export const backdropFromSettings = S.backdrop.fromSettings;
export const targetsFromSettings = S.targets.fromSettings;
export const colorFilterFromSettings = S.colorFilter.fromSettings;

function readLocal<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return ok(v) ? v : fallback; } catch { return fallback; }
}
function writeLocal(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } }

/**
 * A setting at work in this window: its signal, seeded from the device's copy, and what keeps the two and the host in step.
 * A signal that a leaf module already holds (one the client reads, which cannot import this file) is passed in and kept.
 */
function live<T extends string>(s: Setting<T>, pref: Signal<T> = signal<T>(s.default)) {
  pref.value = readLocal(s.ls, s.is, s.default);
  return {
    pref,
    /** The person chose: show it, keep it. A setting with no attribute has nothing to redraw. */
    set(v: T): void {
      if (!s.is(v)) return;
      pref.value = v;
      if (s.attr) applyAll();
      choose(s.key, s.ls, v);
    },
    /** The host's saved copy, when it differs and none was just chosen here. */
    sync(settings: unknown, fresh: (key: string) => boolean): void {
      const v = s.fromSettings(settings);
      if (v && v !== pref.peek() && !fresh(s.key)) { pref.value = v; writeLocal(s.ls, v); }
    },
    /** Whether a `storage` event for `key` is this setting's to take up. */
    hears: (key: string | null): boolean => s.followsStorage && key === s.ls,
    /** Another window's choice; anything invalid (the key was cleared) reads as the default. */
    heard(v: unknown): void { pref.value = s.is(v) ? v : s.default; },
    paint(root: HTMLElement): void { writeAttr(root, s, pref.peek()); },
  };
}
/** In the registry's order, which is the order they are synced and painted in. */
const L = {
  accent: live(S.accent), density: live(S.density), transparency: live(S.transparency), backdrop: live(S.backdrop),
  contrast: live(S.contrast), targets: live(S.targets), colorFilter: live(S.colorFilter), iconPack: live(S.iconPack, iconPack),
};
const LIVE = Object.values(L);

export const accentPref = L.accent.pref;
export const densityPref = L.density.pref;
export const transparencyPref = L.transparency.pref;
export const backdropPref = L.backdrop.pref;
export const contrastPref = L.contrast.pref;
export const targetsPref = L.targets.pref;
export const colorFilterPref = L.colorFilter.pref;

const theDocument = (): Document | undefined => (typeof document === "undefined" ? undefined : document);
/** The accent as it is drawn: "system" is the desktop's own where the desktop told it (Linux). */
const drawnAccent = (a: Accent): Accent => (a === "system" ? desktopAccent.peek() ?? a : a);
/** Write the choice onto <html> (no attribute for the defaults). */
export function applyAppearance(accent: Accent, density: Density, transparency: Transparency = transparencyPref.peek(), doc: Document | undefined = theDocument(), contrast: Contrast = contrastPref.peek()): void {
  const root = markableRoot(doc);
  if (!root) return;
  writeAttr(root, S.accent, drawnAccent(accent));
  writeAttr(root, S.density, density);
  writeAttr(root, S.transparency, transparency);
  writeAttr(root, S.contrast, contrast);
}
/** Bigger targets and the colour filter onto <html> (no attribute for the defaults). */
export function applyAccessAttrs(targets: Targets, filter: ColorFilter, doc: Document | undefined = theDocument()): void {
  const root = markableRoot(doc);
  if (!root) return;
  writeAttr(root, S.targets, targets);
  writeAttr(root, S.colorFilter, filter);
}
/** Every kept choice onto <html>. */
const applyAll = () => {
  const root = markableRoot(theDocument());
  if (!root) return;
  for (const l of LIVE) l.paint(root);
  writeAttr(root, S.accent, drawnAccent(accentPref.peek()));
};

// ---------------------------------------------------------------- saving and syncing
/** How long a choice made in this window is left alone by older copies arriving from the host (its save is on the way). */
export const APPEARANCE_GRACE_MS = 5000;
type Saver = (key: string, value: unknown) => Promise<unknown>;
let saver: Saver = (key, value) => api.saveCoreSettings({ [key]: value });
let now: () => number = () => Date.now();
const lastLocal: Record<string, number> = {};
let warned = false;

/** For tests: replace the host write and the clock. */
export function setAppearanceDepsForTests(o: { save?: Saver; now?: () => number }) {
  if (o.save) saver = o.save;
  if (o.now) now = o.now;
  for (const k of Object.keys(lastLocal)) delete lastLocal[k];
}

/** Keep a choice: the device copy, the host's core setting, and the grace window. Exported for appearance settings kept elsewhere (state/autoLook.ts). */
export function choose(key: string, ls: string | null, value: unknown) {
  lastLocal[key] = now();
  if (ls) writeLocal(ls, value);
  // A host that refuses the key still leaves the choice on this device: say so once in the log, never in the person's face.
  void saver(key, value).catch((e) => { if (!warned) { warned = true; console.warn(`Mini could not save ${key}; it is kept on this device.`, e); } });
}

export function setAccent(a: Accent): void { L.accent.set(a); }
export function setDensity(d: Density): void { L.density.set(d); }
export function setTransparency(t: Transparency): void { L.transparency.set(t); }
/**
 * What the choice was the last time it was not "reduced": "system", or the person's "full" (Off). A two-state switch
 * (the Look panel's) goes back to it, so switching Reduce transparency on and off again does not drop an "Off" chosen
 * in Settings. Kept for this window's life only: after a restart with "reduced" saved, off means "system".
 */
let transparencyAtRest: Exclude<Transparency, "reduced"> = "system";
effect(() => { const t = transparencyPref.value; if (t !== "reduced") transparencyAtRest = t; });
/** The two-state form of [`setTransparency`]: on is "reduced", off is whatever it was before. */
export function setReduceTransparency(on: boolean): void {
  setTransparency(on ? "reduced" : transparencyAtRest);
}
/** No attribute to apply: the window's backdrop is the desktop's (state/windowBackdrop.ts tells it). */
export function setWindowBackdrop(b: WindowBackdrop): void { L.backdrop.set(b); }
export function setContrast(c: Contrast): void { L.contrast.set(c); }
export function setTargets(t: Targets): void { L.targets.set(t); }
export function setColorFilter(f: ColorFilter): void { L.colorFilter.set(f); }
/** The icons apps are drawn with (state/iconPacks.ts holds the signal, `iconPack`). */
export function setIconPack(p: IconPack): void { L.iconPack.set(p); }

/** The core settings were read (start, `settings.changed`, a reconnect): apply a saved choice that differs, unless one was just made here. */
export function syncAppearance(settings: unknown): void {
  const fresh = (k: string) => now() - (lastLocal[k] ?? -Infinity) < APPEARANCE_GRACE_MS;
  for (const l of LIVE) l.sync(settings, fresh);
  // Looks: an absent key keeps what this window has; a present one (even [] or junk, which reads as []) is the saved list.
  if (isObj(settings) && (LOOKS_KEY in settings || (isObj(settings.appearance) && "looks" in settings.appearance)) && !fresh(LOOKS_KEY)) {
    const l = looksFromSettings(settings);
    if (JSON.stringify(l) !== JSON.stringify(userLooks.peek())) userLooks.value = l;
  }
  for (const f of syncHooks) f(settings, fresh);
  applyAll();
}
type SyncHook = (settings: unknown, fresh: (key: string) => boolean) => void;
const syncHooks: SyncHook[] = [];
/** Appearance settings kept in other modules (state/autoLook.ts) read the same settings, with the same "chosen here just now" check. */
export function onAppearanceSync(f: SyncHook): void { syncHooks.push(f); }

// ---------------------------------------------------------------- Looks: named bundles of the appearance, no layout
export type ThemeChoice = "light" | "dark" | "system";
export type TextSizeChoice = "small" | "default" | "large" | "larger";
export type MotionChoice = "system" | "full" | "reduced" | "off";
export type Tint = "clear" | "orange" | "green" | "blue";
export interface Look { id: string; name: string; theme: ThemeChoice; accent: Accent; density: Density; textSize: TextSizeChoice; motion: MotionChoice; tint: Tint }
export const LOOKS_KEY = "appearance.looks";
/** The person's own Looks, at most this many (the built-ins do not count). */
export const LOOKS_MAX = 8;
export const LOOK_NAME_MAX = 40;
const THEMES: readonly string[] = ["light", "dark", "system"];
const SIZES: readonly string[] = ["small", "default", "large", "larger"];
const MOTIONS: readonly string[] = ["system", "full", "reduced", "off"];
const TINTS: readonly string[] = ["clear", "orange", "green", "blue"];
/** Shipped with Mini; they cannot be deleted. */
export const BUILTIN_LOOKS: readonly Look[] = [
  { id: "builtin:default", name: "Default", theme: "system", accent: "system", density: "comfortable", textSize: "default", motion: "system", tint: "clear" },
  { id: "builtin:focus", name: "Focus", theme: "system", accent: "graphite", density: "compact", textSize: "default", motion: "system", tint: "clear" },
  { id: "builtin:presentation", name: "Presentation", theme: "light", accent: "blue", density: "comfortable", textSize: "larger", motion: "reduced", tint: "clear" },
  { id: "builtin:night", name: "Night", theme: "dark", accent: "orange", density: "comfortable", textSize: "default", motion: "system", tint: "orange" },
];
export const isBuiltinLook = (id: string) => id.startsWith("builtin:");

/** One stored Look, or null when any field is off. */
export function parseLook(v: unknown): Look | null {
  if (!isObj(v)) return null;
  const { id, name, theme, accent, density, textSize, motion, tint } = v;
  if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id) || isBuiltinLook(id)) return null;
  if (typeof name !== "string" || !name.trim() || name.length > LOOK_NAME_MAX) return null;
  if (!THEMES.includes(theme as string) || !isAccent(accent) || !isDensity(density) || !SIZES.includes(textSize as string) || !MOTIONS.includes(motion as string) || !TINTS.includes(tint as string)) return null;
  return { id, name: name.trim(), theme: theme as ThemeChoice, accent, density, textSize: textSize as TextSizeChoice, motion: motion as MotionChoice, tint: tint as Tint };
}
/** `appearance.looks`: the valid entries, no duplicate ids, at most LOOKS_MAX; [] for anything else. */
export function looksFromSettings(s: unknown): Look[] {
  if (!isObj(s)) return [];
  const raw = Array.isArray(s[LOOKS_KEY]) ? s[LOOKS_KEY] : isObj(s.appearance) && Array.isArray(s.appearance.looks) ? s.appearance.looks : [];
  const out: Look[] = [];
  for (const v of raw as unknown[]) {
    const l = parseLook(v);
    if (l && !out.some((o) => o.id === l.id) && out.length < LOOKS_MAX) out.push(l);
  }
  return out;
}
export const userLooks = signal<Look[]>(looksFromLocal());
function looksFromLocal(): Look[] {
  try { return looksFromSettings({ [LOOKS_KEY]: JSON.parse(localStorage.getItem(LOOKS_LS) ?? "[]") }); } catch { return []; }
}
function saveLooks(next: Look[]) {
  userLooks.value = next;
  choose(LOOKS_KEY, LOOKS_LS, next);
}
/** Keep a Look under `name` (a new one, or the person's own with that name updated). Null when the name is empty or the list is full. */
export function saveLook(name: string, fields: Omit<Look, "id" | "name">): Look | null {
  const n = name.trim().slice(0, LOOK_NAME_MAX);
  if (!n) return null;
  const cur = userLooks.peek();
  const same = cur.find((l) => l.name.toLowerCase() === n.toLowerCase());
  if (!same && cur.length >= LOOKS_MAX) return null;
  const look = parseLook({ ...fields, id: same?.id ?? `look-${now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: n });
  if (!look) return null;
  saveLooks(same ? cur.map((l) => (l.id === same.id ? look : l)) : [...cur, look]);
  return look;
}
export function deleteLook(id: string): boolean {
  const cur = userLooks.peek();
  if (isBuiltinLook(id) || !cur.some((l) => l.id === id)) return false;
  saveLooks(cur.filter((l) => l.id !== id));
  return true;
}

// At load, when the desktop's own accent changes (Linux), and when another window of this profile picks (they share localStorage).
applyAll();
desktopAccent.subscribe(applyAll);
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    const mine = LIVE.find((l) => l.hears(e.key));
    if (!mine && e.key !== LOOKS_LS) return;
    let v: unknown = null;
    try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
    if (mine) mine.heard(v);
    else userLooks.value = looksFromSettings({ [LOOKS_KEY]: v });
    applyAll();
  });
}
