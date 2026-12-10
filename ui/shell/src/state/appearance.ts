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
// Leaf module: it imports no store, so the store can import it.
import { effect, signal } from "@preact/signals";
import { api } from "../api/client";

export type Accent = "system" | "blue" | "violet" | "pink" | "red" | "orange" | "green" | "graphite";
export type Density = "comfortable" | "compact";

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

export const ACCENT_KEY = "appearance.accent";
export const DENSITY_KEY = "appearance.density";
/** The device's copies, read by index.html before the first paint. */
export const ACCENT_LS = "mini.accent";
export const DENSITY_LS = "mini.density";
/** "system" follows the OS, "reduced" always turns glass solid, "full" keeps it even when the OS asks to reduce it. */
export type Transparency = "system" | "reduced" | "full";
export const TRANSPARENCY_KEY = "appearance.transparency";
export const TRANSPARENCY_LS = "mini.transparency";
export const LOOKS_LS = "mini.looks";
export const isTransparency = (v: unknown): v is Transparency => v === "system" || v === "reduced" || v === "full";
/** What sits behind a Windows window (`appearance.backdrop`): the desktop keeps a copy and uses it at the next start. */
export type WindowBackdrop = "none" | "mica" | "acrylic";
export const BACKDROP_KEY = "appearance.backdrop";
export const BACKDROP_LS = "mini.backdrop";
export const isWindowBackdrop = (v: unknown): v is WindowBackdrop => v === "none" || v === "mica" || v === "acrylic";
export type Contrast = "system" | "more";
export const CONTRAST_KEY = "appearance.contrast";
export const CONTRAST_LS = "mini.contrast";
export const isContrast = (v: unknown): v is Contrast => v === "system" || v === "more";
// Bigger targets (`appearance.targets`: "default" | "large") writes `html[data-targets]`, which styles.css turns into the
// finger-sized hit tokens even under a mouse; Colour filter (`appearance.colorFilter`: "none" | "greyscale") writes
// `html[data-filter]`. Both came with Accessibility that previews (settings.html#access, labs.a11ypreview).
export type Targets = "default" | "large";
export const TARGETS_KEY = "appearance.targets";
export const TARGETS_LS = "mini.targets";
export const isTargets = (v: unknown): v is Targets => v === "default" || v === "large";
export type ColorFilter = "none" | "greyscale";
export const COLOR_FILTER_KEY = "appearance.colorFilter";
export const COLOR_FILTER_LS = "mini.colorFilter";
export const isColorFilter = (v: unknown): v is ColorFilter => v === "none" || v === "greyscale";

/** White on every accent (4.5:1 or more, measured in appearance.test.ts). */
export const ON_ACCENT = "#ffffff";
/**
 * What app frames are told (CONTRACT § 5 `accent`): the accent's colour for the resolved theme and the text colour on it, or
 * null for "system" (the app keeps the kit's own accent). Only the table's own hex values ever leave the shell.
 */
export function accentFor(a: Accent, theme: "light" | "dark"): { accent: string | null; onAccent?: string } {
  const c = ACCENTS.find((x) => x.id === a)?.[theme];
  return c && /^#[0-9a-f]{6}$/i.test(c) ? { accent: c, onAccent: ON_ACCENT } : { accent: null };
}

export const isAccent = (v: unknown): v is Accent => typeof v === "string" && ACCENTS.some((a) => a.id === v);
export const isDensity = (v: unknown): v is Density => v === "comfortable" || v === "compact";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A key from the core settings, flat (`{"appearance.accent": "pink"}`) or nested (`{appearance: {accent}}`); null when unset or invalid. */
function fromSettings<T>(s: unknown, key: string, ok: (v: unknown) => v is T): T | null {
  if (!isObj(s)) return null;
  if (ok(s[key])) return s[key] as T;
  const [parent, child] = key.split(".") as [string, string];
  const p = s[parent];
  return isObj(p) && ok(p[child]) ? (p[child] as T) : null;
}
export const accentFromSettings = (s: unknown): Accent | null => fromSettings(s, ACCENT_KEY, isAccent);
export const densityFromSettings = (s: unknown): Density | null => fromSettings(s, DENSITY_KEY, isDensity);
export const transparencyFromSettings = (s: unknown): Transparency | null => fromSettings(s, TRANSPARENCY_KEY, isTransparency);
export const contrastFromSettings = (s: unknown): Contrast | null => fromSettings(s, CONTRAST_KEY, isContrast);
export const backdropFromSettings = (s: unknown): WindowBackdrop | null => fromSettings(s, BACKDROP_KEY, isWindowBackdrop);
export const targetsFromSettings = (s: unknown): Targets | null => fromSettings(s, TARGETS_KEY, isTargets);
export const colorFilterFromSettings = (s: unknown): ColorFilter | null => fromSettings(s, COLOR_FILTER_KEY, isColorFilter);

function readLocal<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return ok(v) ? v : fallback; } catch { return fallback; }
}
function writeLocal(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } }

export const accentPref = signal<Accent>(readLocal(ACCENT_LS, isAccent, "system"));
export const densityPref = signal<Density>(readLocal(DENSITY_LS, isDensity, "comfortable"));
export const transparencyPref = signal<Transparency>(readLocal(TRANSPARENCY_LS, isTransparency, "system"));
export const backdropPref = signal<WindowBackdrop>(readLocal(BACKDROP_LS, isWindowBackdrop, "none"));
export const contrastPref = signal<Contrast>(readLocal(CONTRAST_LS, isContrast, "system"));
export const targetsPref = signal<Targets>(readLocal(TARGETS_LS, isTargets, "default"));
export const colorFilterPref = signal<ColorFilter>(readLocal(COLOR_FILTER_LS, isColorFilter, "none"));

/** Write the choice onto <html> (no attribute for the defaults). */
export function applyAppearance(accent: Accent, density: Density, transparency: Transparency = transparencyPref.peek(), doc: Document | undefined = typeof document === "undefined" ? undefined : document, contrast: Contrast = contrastPref.peek()): void {
  let root: HTMLElement | undefined;
  try { root = doc?.documentElement; } catch { root = undefined; }
  // A stubbed DOM (node tests, workers): nothing to mark.
  if (!root || typeof root.setAttribute !== "function" || typeof root.removeAttribute !== "function") return;
  if (accent === "system") root.removeAttribute("data-accent"); else root.setAttribute("data-accent", accent);
  if (density === "comfortable") root.removeAttribute("data-density"); else root.setAttribute("data-density", density);
  if (transparency === "system") root.removeAttribute("data-transparency"); else root.setAttribute("data-transparency", transparency);
  if (contrast === "system") root.removeAttribute("data-contrast"); else root.setAttribute("data-contrast", contrast);
}
/** Bigger targets and the colour filter onto <html> (no attribute for the defaults). */
export function applyAccessAttrs(targets: Targets, filter: ColorFilter, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let root: HTMLElement | undefined;
  try { root = doc?.documentElement; } catch { root = undefined; }
  if (!root || typeof root.setAttribute !== "function" || typeof root.removeAttribute !== "function") return;
  if (targets === "default") root.removeAttribute("data-targets"); else root.setAttribute("data-targets", targets);
  if (filter === "none") root.removeAttribute("data-filter"); else root.setAttribute("data-filter", filter);
}
const applyAll = () => {
  applyAppearance(accentPref.peek(), densityPref.peek(), transparencyPref.peek(), undefined, contrastPref.peek());
  applyAccessAttrs(targetsPref.peek(), colorFilterPref.peek());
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

export function setAccent(a: Accent): void {
  if (!isAccent(a)) return;
  accentPref.value = a;
  applyAll();
  choose(ACCENT_KEY, ACCENT_LS, a);
}
export function setDensity(d: Density): void {
  if (!isDensity(d)) return;
  densityPref.value = d;
  applyAll();
  choose(DENSITY_KEY, DENSITY_LS, d);
}
export function setTransparency(t: Transparency): void {
  if (!isTransparency(t)) return;
  transparencyPref.value = t;
  applyAll();
  choose(TRANSPARENCY_KEY, TRANSPARENCY_LS, t);
}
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
export function setWindowBackdrop(b: WindowBackdrop): void {
  if (!isWindowBackdrop(b)) return;
  backdropPref.value = b;
  choose(BACKDROP_KEY, BACKDROP_LS, b);
}
export function setContrast(c: Contrast): void {
  if (!isContrast(c)) return;
  contrastPref.value = c;
  applyAll();
  choose(CONTRAST_KEY, CONTRAST_LS, c);
}
export function setTargets(t: Targets): void {
  if (!isTargets(t)) return;
  targetsPref.value = t;
  applyAll();
  choose(TARGETS_KEY, TARGETS_LS, t);
}
export function setColorFilter(f: ColorFilter): void {
  if (!isColorFilter(f)) return;
  colorFilterPref.value = f;
  applyAll();
  choose(COLOR_FILTER_KEY, COLOR_FILTER_LS, f);
}

/** The core settings were read (start, `settings.changed`, a reconnect): apply a saved choice that differs, unless one was just made here. */
export function syncAppearance(settings: unknown): void {
  const a = accentFromSettings(settings), d = densityFromSettings(settings);
  const fresh = (k: string) => now() - (lastLocal[k] ?? -Infinity) < APPEARANCE_GRACE_MS;
  if (a && a !== accentPref.peek() && !fresh(ACCENT_KEY)) { accentPref.value = a; writeLocal(ACCENT_LS, a); }
  if (d && d !== densityPref.peek() && !fresh(DENSITY_KEY)) { densityPref.value = d; writeLocal(DENSITY_LS, d); }
  const t = transparencyFromSettings(settings);
  if (t && t !== transparencyPref.peek() && !fresh(TRANSPARENCY_KEY)) { transparencyPref.value = t; writeLocal(TRANSPARENCY_LS, t); }
  const b = backdropFromSettings(settings);
  if (b && b !== backdropPref.peek() && !fresh(BACKDROP_KEY)) { backdropPref.value = b; writeLocal(BACKDROP_LS, b); }
  const c = contrastFromSettings(settings);
  if (c && c !== contrastPref.peek() && !fresh(CONTRAST_KEY)) { contrastPref.value = c; writeLocal(CONTRAST_LS, c); }
  const tg = targetsFromSettings(settings);
  if (tg && tg !== targetsPref.peek() && !fresh(TARGETS_KEY)) { targetsPref.value = tg; writeLocal(TARGETS_LS, tg); }
  const cf = colorFilterFromSettings(settings);
  if (cf && cf !== colorFilterPref.peek() && !fresh(COLOR_FILTER_KEY)) { colorFilterPref.value = cf; writeLocal(COLOR_FILTER_LS, cf); }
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

// At load, and when another window of this profile picks (they share localStorage).
applyAll();
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== ACCENT_LS && e.key !== DENSITY_LS && e.key !== TRANSPARENCY_LS && e.key !== CONTRAST_LS && e.key !== TARGETS_LS && e.key !== COLOR_FILTER_LS && e.key !== LOOKS_LS) return;
    let v: unknown = null;
    try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
    if (e.key === ACCENT_LS) accentPref.value = isAccent(v) ? v : "system";
    else if (e.key === DENSITY_LS) densityPref.value = isDensity(v) ? v : "comfortable";
    else if (e.key === TRANSPARENCY_LS) transparencyPref.value = isTransparency(v) ? v : "system";
    else if (e.key === CONTRAST_LS) contrastPref.value = isContrast(v) ? v : "system";
    else if (e.key === TARGETS_LS) targetsPref.value = isTargets(v) ? v : "default";
    else if (e.key === COLOR_FILTER_LS) colorFilterPref.value = isColorFilter(v) ? v : "none";
    else userLooks.value = looksFromSettings({ [LOOKS_KEY]: v });
    applyAll();
  });
}
