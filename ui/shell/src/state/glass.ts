// The look Mini wears (design 2026-11-21-liquid-glass §8): Classic, or Liquid Glass with its options (§2) and edge
// reflections (§6). Saved as core settings under `appearance.*`; store.ts reads them at start and on `settings.changed`
// through `glassSnapshot` / `syncGlassPrefs`, the way it reads the sidebar's transparency.
// store.ts imports this module (and runs its theme effect while loading), so this one must not import store.ts.
import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { api } from "../api/client";
import { transparencyPref } from "./appearance";

export type Look = "classic" | "liquid";
export type GlassStyle = "regular" | "clear";
export type GlassTint = "none" | "dark" | "light" | "accent";
export type GlassMotion = "full" | "reduced";
/** Fog: "auto" thickens the glass by itself where what is behind it would make text hard to read (glassFog.ts). */
export type GlassFog = "auto" | "off";
/** The highlights the native layer draws on each panel's edge: strengths 0–100, `angle` of the light in degrees (0–360). */
export interface GlassReflection { rim: number; sheen: number; bloom: number; angle: number; follow: boolean }
export interface GlassPrefs { look: Look; wallpaper: string | null; style: GlassStyle; tint: GlassTint; tintStrength: number; clarity: number; motion: GlassMotion; fog: GlassFog; reflection: GlassReflection }

const LOOKS: readonly Look[] = ["classic", "liquid"];
const GLASS_STYLES: readonly GlassStyle[] = ["regular", "clear"];
const GLASS_TINTS: readonly GlassTint[] = ["none", "dark", "light", "accent"];
const GLASS_MOTIONS: readonly GlassMotion[] = ["full", "reduced"];
const GLASS_FOGS: readonly GlassFog[] = ["auto", "off"];

/**
 * Reflection presets. "Off" is the default: Apple's glass draws its own edge light, so ours is an optional extra.
 * "Reference" is tuned to the reference screenshots.
 */
export const REFLECTION_PRESETS = {
  off: { rim: 0, sheen: 0, bloom: 0, angle: 315, follow: false },
  subtle: { rim: 35, sheen: 20, bloom: 15, angle: 315, follow: false },
  reference: { rim: 70, sheen: 45, bloom: 40, angle: 315, follow: true },
} as const satisfies Record<string, GlassReflection>;
export type ReflectionPreset = keyof typeof REFLECTION_PRESETS;

/** `clarity` 100 is the clearest glass that still keeps every text readable (glassBridge.ts `TINT_FLOOR`); lower only frosts it. */
export const GLASS_DEFAULTS: GlassPrefs = {
  look: "classic", wallpaper: null, style: "regular", tint: "none", tintStrength: 50, clarity: 100, motion: "full", fog: "auto", reflection: { ...REFLECTION_PRESETS.off },
};

const KEYS = {
  look: "appearance.look",
  wallpaper: "appearance.glass.wallpaper",
  style: "appearance.glass.style",
  tint: "appearance.glass.tint",
  tintStrength: "appearance.glass.tintStrength",
  clarity: "appearance.glass.clarity",
  motion: "appearance.glass.motion",
  fog: "appearance.glass.fog",
} as const;
const reflectionKey = (k: keyof GlassReflection) => `appearance.glass.reflection.${k}`;
/** The top of each reflection slider (the bottom is 0). Angle is in degrees. */
export const REFLECTION_MAX = { rim: 100, sheen: 100, bloom: 100, angle: 360 } as const;

const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => ((options as readonly unknown[]).includes(v) ? (v as T) : fallback);
const inRange = (v: unknown, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : fallback);
const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
/** A dotted key, stored flat ("appearance.look") or nested ({appearance: {look}}). */
function read(s: Record<string, unknown>, key: string): unknown {
  if (key in s) return s[key];
  let cur: unknown = s;
  for (const part of key.split(".")) cur = typeof cur === "object" && cur !== null && !Array.isArray(cur) ? (cur as Record<string, unknown>)[part] : undefined;
  return cur;
}

/** Read the look and the glass options from the core settings. Anything unknown or out of range falls back to its default. */
export function glassFromSettings(s: Record<string, unknown>): GlassPrefs {
  const d = GLASS_DEFAULTS;
  const wallpaper = read(s, KEYS.wallpaper);
  const follow = read(s, reflectionKey("follow"));
  return {
    look: oneOf(read(s, KEYS.look), LOOKS, d.look),
    wallpaper: typeof wallpaper === "string" && wallpaper.trim() ? wallpaper : null,
    style: oneOf(read(s, KEYS.style), GLASS_STYLES, d.style),
    tint: oneOf(read(s, KEYS.tint), GLASS_TINTS, d.tint),
    tintStrength: inRange(read(s, KEYS.tintStrength), 100, d.tintStrength),
    clarity: inRange(read(s, KEYS.clarity), 100, d.clarity),
    motion: oneOf(read(s, KEYS.motion), GLASS_MOTIONS, d.motion),
    fog: oneOf(read(s, KEYS.fog), GLASS_FOGS, d.fog),
    reflection: {
      rim: inRange(read(s, reflectionKey("rim")), REFLECTION_MAX.rim, d.reflection.rim),
      sheen: inRange(read(s, reflectionKey("sheen")), REFLECTION_MAX.sheen, d.reflection.sheen),
      bloom: inRange(read(s, reflectionKey("bloom")), REFLECTION_MAX.bloom, d.reflection.bloom),
      angle: inRange(read(s, reflectionKey("angle")), REFLECTION_MAX.angle, d.reflection.angle),
      follow: typeof follow === "boolean" ? follow : d.reflection.follow,
    },
  };
}

/** The preset the reflection values match exactly, or "custom". */
export function reflectionPreset(r: GlassReflection): ReflectionPreset | "custom" {
  for (const [name, p] of Object.entries(REFLECTION_PRESETS) as [ReflectionPreset, GlassReflection][]) {
    if (p.rim === r.rim && p.sheen === r.sheen && p.bloom === r.bloom && p.angle === r.angle && p.follow === r.follow) return name;
  }
  return "custom";
}

// ---------------------------------------------------------------- signals

/**
 * What this window last showed, kept in localStorage so the next start paints the same Liquid Glass look on its first frame:
 * index.html's head script reads `mini.material` for the `data-material` mark, and this module starts from the saved look and
 * from whether the host could draw glass (the host answers later; until then the last answer stands, so nothing flips to
 * Classic and back). The host's saved settings remain the truth: `syncGlassPrefs` and `setGlassSupported` overwrite these.
 */
export const LOOK_BOOT_LS = "mini.look", GLASS_SUPPORTED_LS = "mini.glassSupported", MATERIAL_BOOT_LS = "mini.material";
function bootRead(key: string): string | null { try { return typeof localStorage === "undefined" ? null : localStorage.getItem(key); } catch { return null; } }
function bootWrite(key: string, value: string | null) { try { if (bootRead(key) === value) return; if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* no storage: the first frame is Classic */ } }
export const lookPref = signal<Look>(bootRead(LOOK_BOOT_LS) === "liquid" ? "liquid" : GLASS_DEFAULTS.look);
export const glassWallpaper = signal<string | null>(GLASS_DEFAULTS.wallpaper);
export const glassStyle = signal<GlassStyle>(GLASS_DEFAULTS.style);
export const glassTint = signal<GlassTint>(GLASS_DEFAULTS.tint);
export const glassTintStrength = signal(GLASS_DEFAULTS.tintStrength);
/** How see-through the glass is, 0–100: 0 keeps the full legibility floor, 100 leaves the glass almost untinted (glassBridge.ts floorAlpha). */
export const glassClarity = signal(GLASS_DEFAULTS.clarity);
export const glassMotion = signal<GlassMotion>(GLASS_DEFAULTS.motion);
export const glassFog = signal<GlassFog>(GLASS_DEFAULTS.fog);
export const glassReflection = signal<GlassReflection>(GLASS_DEFAULTS.reflection);

const supported = signal(bootRead(GLASS_SUPPORTED_LS) === "1");
/** Whether the host can draw native glass. False until the desktop host says otherwise. */
export const glassSupported: ReadonlySignal<boolean> = supported;
export function setGlassSupported(value: boolean) { supported.value = value; bootWrite(GLASS_SUPPORTED_LS, value ? "1" : null); }

const reduceMedia = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-transparency: reduce)");
/** The OS "Reduce transparency" preference, live. */
export const reduceTransparency = signal(!!reduceMedia?.matches);
reduceMedia?.addEventListener?.("change", (e) => { reduceTransparency.value = e.matches; });

/**
 * Reduce transparency from either place: the OS, or Mini's own setting (Settings › Appearance). Either one wins over glass,
 * unless the person chose "full" there, which keeps the glass whatever the OS asks.
 */
export const transparencyReduced = computed(() => transparencyPref.value === "reduced" || (transparencyPref.value !== "full" && reduceTransparency.value));
/**
 * Battery saver as far as this machine tells the web view (glassCapability.ts sets it): real blur costs battery, so glass
 * turns to a tinted solid and says so.
 */
export const batterySaver = signal(false);

/**
 * Whether Liquid Glass must stand down for Classic. Mini's "Off" keeps Classic's glass under the system's Reduce
 * Transparency, but native Liquid Glass cannot be drawn under it at all, so the system's setting always counts here.
 */
export const liquidBlocked = computed(() => transparencyReduced.value || reduceTransparency.value || batterySaver.value);
/**
 * The look actually shown: Liquid Glass only when picked, drawable here, neither the OS nor Mini asks for less
 * transparency, and battery saver is off.
 */
export const effectiveLook = computed<Look>(() => (lookPref.value === "liquid" && glassSupported.value && !liquidBlocked.value ? "liquid" : "classic"));
// The look and the material mark, as the next start's first frame reads them.
effect(() => { bootWrite(LOOK_BOOT_LS, lookPref.value === "liquid" ? "liquid" : null); bootWrite(MATERIAL_BOOT_LS, effectiveLook.value === "liquid" ? "liquid" : null); });
/** The `material` field of `init` and `theme` messages to apps (CONTRACT § 5): present only under Liquid Glass. */
export function materialField(): { material?: "liquid" } { return effectiveLook.value === "liquid" ? { material: "liquid" } : {}; }

// ---------------------------------------------------------------- saving and reading back

let queued: Record<string, unknown> = {};
let saving = false, generation = 0, reads = 0;

function save(patch: Record<string, unknown>) {
  Object.assign(queued, patch);
  generation++;
  if (saving) return;
  saving = true;
  void (async () => {
    // ponytail: keep only the latest unsent values while a write is in flight.
    while (Object.keys(queued).length) {
      const next = queued;
      queued = {};
      try { await api.saveCoreSettings(next); }
      catch (e) { console.warn("[mini] could not save the glass settings", e); }
    }
    saving = false;
    const snapshot = glassSnapshot();
    syncGlassPrefs(await api.coreSettings().catch(() => null), snapshot);
  })();
}

/** Take before reading the core settings; `syncGlassPrefs` ignores a read that a local change has overtaken. */
export function glassSnapshot() { return [generation, ++reads] as const; }
export function syncGlassPrefs(settings: Record<string, unknown> | null | undefined, [gen, read]: readonly [number, number]) {
  if (!settings || saving || gen !== generation || read !== reads) return;
  const p = glassFromSettings(settings);
  batch(() => {
    lookPref.value = p.look;
    glassWallpaper.value = p.wallpaper;
    glassStyle.value = p.style;
    glassTint.value = p.tint;
    glassTintStrength.value = p.tintStrength;
    glassClarity.value = p.clarity;
    glassMotion.value = p.motion;
    glassFog.value = p.fog;
    glassReflection.value = p.reflection;
  });
}

export function setLook(v: Look) { lookPref.value = v; save({ [KEYS.look]: v }); }
/** A picture's path, or null to let the real desktop show through. */
export function setGlassWallpaper(path: string | null) {
  const v = path?.trim() || null;
  glassWallpaper.value = v;
  save({ [KEYS.wallpaper]: v });
}
export function setGlassStyle(v: GlassStyle) { glassStyle.value = v; save({ [KEYS.style]: v }); }
export function setGlassTint(v: GlassTint) { glassTint.value = v; save({ [KEYS.tint]: v }); }
export function setGlassTintStrength(value: number) {
  if (!Number.isFinite(value)) return;
  const v = clamp(value, 100);
  glassTintStrength.value = v;
  save({ [KEYS.tintStrength]: v });
}
export function setGlassClarity(value: number) {
  if (!Number.isFinite(value)) return;
  const v = clamp(value, 100);
  glassClarity.value = v;
  save({ [KEYS.clarity]: v });
}
export function setGlassMotion(v: GlassMotion) { glassMotion.value = v; save({ [KEYS.motion]: v }); }
export function setGlassFog(v: GlassFog) { glassFog.value = v; save({ [KEYS.fog]: v }); }
/** Change some reflection values (a slider) or all of them (a preset). */
export function setGlassReflection(change: Partial<GlassReflection>) {
  const next = { ...glassReflection.value };
  const patch: Record<string, unknown> = {};
  for (const k of ["rim", "sheen", "bloom", "angle"] as const) {
    const v = change[k];
    if (v === undefined || !Number.isFinite(v)) continue;
    next[k] = clamp(v, REFLECTION_MAX[k]);
    patch[reflectionKey(k)] = next[k];
  }
  if (typeof change.follow === "boolean") { next.follow = change.follow; patch[reflectionKey("follow")] = change.follow; }
  if (!Object.keys(patch).length) return;
  glassReflection.value = next;
  save(patch);
}
