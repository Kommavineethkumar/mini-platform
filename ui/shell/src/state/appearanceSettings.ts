// The appearance settings, each written down once: its core settings key, the device's copy, the values it takes, the
// default, the attribute it puts on <html>, where it applies and whether index.html paints it before the bundle loads.
// state/appearance.ts builds the working parts from these records (the validators, the readers, the signals, the setters,
// the sync from the host and from other windows, the attributes), so a new setting is one record here plus its row in
// Settings. Two things cannot read this file and are held to it by tests instead: index.html's pre-paint script
// (prePaint.test.ts) and the accent table's colours (appearance.test.ts).
//
// Only settings that are one string out of a fixed list live here. The text size and font (ui/kit), the theme, the theme
// pack, the glass look, the sidebar tint, Looks and the per-app looks keep their own modules: they are shaped differently
// (a CSS variable, a class, a number, a list of records) and the kit cannot import the shell.
// Leaf module: no store, no DOM at import, no localStorage.

/** Where a setting does something. The names are the desktop's (`__MINI__.platform`, the `mini-<name>` class on <html>). */
export type Platform = "macos" | "windows" | "linux";

/** One setting, as written down. */
export interface SettingSpec<T extends string, K extends string = string, L extends string = string> {
  /** The core setting, flat (`appearance.accent`). The host may hand it back nested. */
  readonly key: K;
  /** The device's copy in localStorage, as JSON. */
  readonly ls: L;
  /** Every value it takes. */
  readonly values: readonly T[];
  /** The value when nothing is saved. It is also the one that writes no attribute. */
  readonly default: NoInfer<T>;
  /** The attribute on <html> that carries any value but the default; null when nothing on the page is drawn from it. */
  readonly attr: `data-${string}` | null;
  /** Where it does something; null is everywhere. Elsewhere the value is kept and synced but changes nothing. */
  readonly platforms: readonly Platform[] | null;
  /** index.html applies the device's copy before the bundle loads, so the first frame is right. */
  readonly prePaint: boolean;
  /** A choice made in another window of this profile (a `storage` event) is taken up by this one. */
  readonly followsStorage: boolean;
  /** One plain sentence, for the schema. */
  readonly description: string;
}

/** A record with what follows from it. */
export interface Setting<T extends string, K extends string = string, L extends string = string> extends SettingSpec<T, K, L> {
  readonly is: (v: unknown) => v is T;
  /** The value in the core settings, flat (`{"appearance.accent": "pink"}`) or nested (`{appearance: {accent}}`); null when unset or invalid. */
  readonly fromSettings: (s: unknown) => T | null;
}

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function setting<T extends string, const K extends string, const L extends string>(spec: SettingSpec<T, K, L>): Setting<T, K, L> {
  const is = (v: unknown): v is T => typeof v === "string" && spec.values.some((x) => x === v);
  const dot = spec.key.indexOf(".");
  const parent = spec.key.slice(0, dot), child = spec.key.slice(dot + 1);
  const fromSettings = (s: unknown): T | null => {
    if (!isObj(s)) return null;
    const flat = s[spec.key];
    if (is(flat)) return flat;
    const p = s[parent];
    const nested = isObj(p) ? p[child] : undefined;
    return is(nested) ? nested : null;
  };
  return { ...spec, is, fromSettings };
}

/** The settings, in the order they are synced and painted. */
export const APPEARANCE = {
  accent: setting({
    key: "appearance.accent", ls: "mini.accent", values: ["system", "blue", "violet", "pink", "red", "orange", "green", "graphite"], default: "system",
    attr: "data-accent", platforms: null, prePaint: true, followsStorage: true,
    description: "The accent colour. \"system\" keeps the theme's own.",
  }),
  density: setting({
    key: "appearance.density", ls: "mini.density", values: ["comfortable", "compact"], default: "comfortable",
    attr: "data-density", platforms: null, prePaint: true, followsStorage: true,
    description: "How tightly rows and controls are spaced.",
  }),
  transparency: setting({
    key: "appearance.transparency", ls: "mini.transparency", values: ["system", "reduced", "full"], default: "system",
    attr: "data-transparency", platforms: null, prePaint: true, followsStorage: true,
    description: "Reduce transparency. \"system\" follows the OS, \"reduced\" always turns glass solid, \"full\" keeps it even when the OS asks to reduce it.",
  }),
  // No attribute: the window's backdrop is the desktop's (state/windowBackdrop.ts tells it), and it shows at the next start.
  backdrop: setting({
    key: "appearance.backdrop", ls: "mini.backdrop", values: ["none", "mica", "acrylic"], default: "none",
    attr: null, platforms: ["windows"], prePaint: false, followsStorage: false,
    description: "What sits behind the window. Used at the next start.",
  }),
  contrast: setting({
    key: "appearance.contrast", ls: "mini.contrast", values: ["system", "more"], default: "system",
    attr: "data-contrast", platforms: null, prePaint: true, followsStorage: true,
    description: "Increase contrast. \"system\" follows the OS.",
  }),
  targets: setting({
    key: "appearance.targets", ls: "mini.targets", values: ["default", "large"], default: "default",
    attr: "data-targets", platforms: null, prePaint: true, followsStorage: true,
    description: "Bigger targets: finger-sized buttons and rows, even under a mouse.",
  }),
  colorFilter: setting({
    key: "appearance.colorFilter", ls: "mini.colorFilter", values: ["none", "greyscale"], default: "none",
    attr: "data-filter", platforms: null, prePaint: true, followsStorage: true,
    description: "A colour filter over all of Mini.",
  }),
  // Apps' icons are drawn from the choice itself (state/iconPacks.ts); the attribute is for the bots' (the kit's botAvatar.tsx). The first
  // frame draws neither before the bundle has read the device's copy.
  iconPack: setting({
    key: "appearance.iconPack", ls: "mini.iconPack", values: ["jelly", "classic"], default: "jelly",
    attr: "data-icon-pack", platforms: null, prePaint: false, followsStorage: true,
    description: "The icons Mini draws for apps and bots: \"jelly\" is Mini's own set, \"classic\" is each app's own icon and a coloured orb for a bot.",
  }),
};

export type Accent = (typeof APPEARANCE.accent.values)[number];
export type Density = (typeof APPEARANCE.density.values)[number];
/** "system" follows the OS, "reduced" always turns glass solid, "full" keeps it even when the OS asks to reduce it. */
export type Transparency = (typeof APPEARANCE.transparency.values)[number];
/** What sits behind a Windows window (`appearance.backdrop`): the desktop keeps a copy and uses it at the next start. */
export type WindowBackdrop = (typeof APPEARANCE.backdrop.values)[number];
export type Contrast = (typeof APPEARANCE.contrast.values)[number];
export type Targets = (typeof APPEARANCE.targets.values)[number];
export type ColorFilter = (typeof APPEARANCE.colorFilter.values)[number];
/** A named set of app icons (state/iconPacks.ts). */
export type IconPack = (typeof APPEARANCE.iconPack.values)[number];

/** Every record, in order. */
export const APPEARANCE_SETTINGS = Object.values(APPEARANCE);

/** <html>, when it can be marked. A stubbed DOM (node tests, workers) has nothing to mark. */
export function markableRoot(doc: Document | undefined): HTMLElement | undefined {
  let root: HTMLElement | undefined;
  try { root = doc?.documentElement; } catch { root = undefined; }
  return root && typeof root.setAttribute === "function" && typeof root.removeAttribute === "function" ? root : undefined;
}
/** One setting onto <html>: no attribute for the default, and nothing for a setting that has none. */
export function writeAttr<T extends string>(root: HTMLElement, s: Setting<T>, v: T): void {
  if (!s.attr) return;
  if (v === s.default) root.removeAttribute(s.attr); else root.setAttribute(s.attr, v);
}

const PLATFORM_NAMES: Record<Platform, string> = { macos: "macOS", windows: "Windows", linux: "Linux" };

export interface AppearanceSchema {
  readonly $schema: "https://json-schema.org/draft/2020-12/schema";
  readonly title: string;
  readonly description: string;
  readonly type: "object";
  readonly properties: Readonly<Record<string, { readonly type: "string"; readonly enum: readonly string[]; readonly default: string; readonly description: string }>>;
  readonly additionalProperties: true;
}
/**
 * The settings above as a JSON Schema (draft 2020-12) of the core settings object, flat keys, which is how the shell
 * saves them. Other keys are allowed: the core settings hold more than the appearance. A platform limit is said in the
 * description, so the schema uses no keyword a strict validator would refuse.
 */
export function appearanceSchema(): AppearanceSchema {
  const properties: Record<string, AppearanceSchema["properties"][string]> = {};
  for (const s of APPEARANCE_SETTINGS) {
    const only = s.platforms ? ` Only on ${s.platforms.map((p) => PLATFORM_NAMES[p]).join(", ")}.` : "";
    properties[s.key] = { type: "string", enum: [...s.values], default: s.default, description: `${s.description}${only}` };
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Mini appearance settings",
    description: "The appearance choices Mini keeps in its core settings.",
    type: "object",
    properties,
    additionalProperties: true,
  };
}
