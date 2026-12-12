/**
 * Theme format 2: `compileLook` turns a theme's `scales` and `components` into the `--c-*` custom properties and the marks the
 * kit reads (spec 2026-12-11-theme-format-2-design.md, sections 2 and 3). This module imports nothing: the SDK does not depend
 * on the kit, so it carries its own hex parsing and compositing.
 */

export type LookTarget = "app" | "css";

export interface ShadowLayer { x?: number; y?: number; blur?: number; spread?: number; color: string; inset?: boolean }

export interface LookSource {
  scales?: { radii?: Record<string, number | "round">; shadows?: Record<string, ShadowLayer[]> };
  components?: Record<string, Record<string, Record<string, string | number>>>;
}

/** What a theme's tokens are for one mode: `#rrggbb` or `#rrggbbaa`, keyed by token name without the `$`. */
export type LookTokens = Readonly<Record<string, string>>;

export interface Look { c: Record<string, string>; m: string[] }

export interface LookSlot {
  component: string;
  state: string;
  slot: string;
  /** `fill`, `ink`, `radius`, `elevation`, `weight` or `enum:<word>`. */
  kind: string;
  /** The CSS variable without `--c-`; null for a slot that only sets a mark. */
  variable: string | null;
  mark: string | null;
}

/** The 46 rows of spec 2.1, in table order. Keep each row on one line: tools/look-adoption-*.mjs read it by regular expression. */
export const LOOK_SLOTS: readonly LookSlot[] = Object.freeze([
  { component: "tab", state: "rest", slot: "shape", kind: "enum:pill", variable: null, mark: "tab-pill" },
  { component: "tab", state: "selected", slot: "fill", kind: "fill", variable: "tab-sel-c", mark: null },
  { component: "seg", state: "rest", slot: "fill", kind: "fill", variable: "seg-c", mark: null },
  { component: "seg", state: "rest", slot: "radius", kind: "radius", variable: "seg-r", mark: null },
  { component: "seg-thumb", state: "rest", slot: "fill", kind: "fill", variable: "thumb-c", mark: null },
  { component: "seg-thumb", state: "rest", slot: "radius", kind: "radius", variable: "thumb-r", mark: null },
  { component: "seg-thumb", state: "rest", slot: "elevation", kind: "elevation", variable: "thumb-sh", mark: null },
  { component: "row", state: "rest", slot: "radius", kind: "radius", variable: "row-r", mark: null },
  { component: "row", state: "hover", slot: "fill", kind: "fill", variable: "row-hov-c", mark: null },
  { component: "row", state: "selected", slot: "fill", kind: "fill", variable: "row-sel-c", mark: null },
  { component: "row", state: "selected", slot: "ink", kind: "ink", variable: "row-sel-ink-c", mark: "row-sel-ink" },
  { component: "row", state: "selected", slot: "tile-fill", kind: "fill", variable: "row-sel-tile-c", mark: "row-sel-tile" },
  { component: "row", state: "selected", slot: "badge-fill", kind: "fill", variable: "row-sel-badge-c", mark: "row-sel-badge" },
  { component: "tile", state: "rest", slot: "fill", kind: "fill", variable: "tile-c", mark: null },
  { component: "tile", state: "rest", slot: "radius", kind: "radius", variable: "tile-r", mark: null },
  { component: "tile", state: "rest", slot: "elevation", kind: "elevation", variable: "tile-sh", mark: null },
  { component: "tile-accent", state: "rest", slot: "fill", kind: "fill", variable: "tilea-c", mark: null },
  { component: "tile-accent", state: "rest", slot: "elevation", kind: "elevation", variable: "tilea-sh", mark: null },
  { component: "badge", state: "rest", slot: "fill", kind: "fill", variable: "badge-c", mark: null },
  { component: "badge", state: "rest", slot: "radius", kind: "radius", variable: "badge-r", mark: null },
  { component: "chip", state: "rest", slot: "fill", kind: "fill", variable: "chip-c", mark: null },
  { component: "chip", state: "rest", slot: "radius", kind: "radius", variable: "chip-r", mark: null },
  { component: "chip", state: "rest", slot: "elevation", kind: "elevation", variable: "chip-sh", mark: "chip-sh" },
  { component: "chip", state: "rest", slot: "glyph", kind: "ink", variable: "chip-glyph-c", mark: "chip-glyph" },
  { component: "button", state: "rest", slot: "fill", kind: "fill", variable: "btn-c", mark: null },
  { component: "button", state: "rest", slot: "radius", kind: "radius", variable: "btn-r", mark: null },
  { component: "button", state: "rest", slot: "elevation", kind: "elevation", variable: "btn-sh", mark: null },
  { component: "button", state: "hover", slot: "elevation", kind: "elevation", variable: "btn-hov-sh", mark: null },
  { component: "check", state: "rest", slot: "shape", kind: "enum:circle", variable: null, mark: "check-circle" },
  { component: "check", state: "rest", slot: "edge", kind: "enum:dashed", variable: null, mark: "check-dashed" },
  { component: "field", state: "rest", slot: "radius", kind: "radius", variable: "field-r", mark: null },
  { component: "field", state: "rest", slot: "elevation", kind: "elevation", variable: "field-sh", mark: null },
  { component: "field", state: "hover", slot: "elevation", kind: "elevation", variable: "field-hov-sh", mark: null },
  { component: "field", state: "rest", slot: "placeholder", kind: "enum:accent", variable: null, mark: "ph-accent" },
  { component: "card", state: "rest", slot: "fill", kind: "fill", variable: "card-c", mark: null },
  { component: "card", state: "rest", slot: "radius", kind: "radius", variable: "card-r", mark: null },
  { component: "card", state: "rest", slot: "elevation", kind: "elevation", variable: "card-sh", mark: null },
  { component: "group", state: "rest", slot: "fill", kind: "fill", variable: "group-c", mark: null },
  { component: "group", state: "rest", slot: "radius", kind: "radius", variable: "group-r", mark: null },
  { component: "group", state: "rest", slot: "elevation", kind: "elevation", variable: "group-sh", mark: null },
  { component: "label", state: "rest", slot: "weight", kind: "weight", variable: "label-wt", mark: null },
  { component: "label", state: "rest", slot: "case", kind: "enum:plain", variable: null, mark: "label-plain" },
  { component: "popover", state: "rest", slot: "fill", kind: "fill", variable: "pop-c", mark: null },
  { component: "popover", state: "rest", slot: "radius", kind: "radius", variable: "pop-r", mark: null },
  { component: "popover", state: "rest", slot: "elevation", kind: "elevation", variable: "pop-sh", mark: null },
  { component: "dialog", state: "rest", slot: "radius", kind: "radius", variable: "dlg-r", mark: null },
].map((r) => Object.freeze(r)));

/** `"--c-" + variable` for every row whose `variable` is not null, in table order: 41 names, frozen. */
export const LOOK_PROPS: readonly string[] = Object.freeze(LOOK_SLOTS.flatMap((s) => (s.variable === null ? [] : [`--c-${s.variable}`])));

export const LOOK_LIMITS = Object.freeze({
  variables: 64,
  marks: 12,
  valueLength: 79,
  radii: 16,
  shadows: 12,
  layers: 3,
  radiusMax: 40,
  offsetMax: 40,
  blurMax: 80,
  scaleName: /^[a-z][a-z0-9-]{0,20}$/,
  tokenRef: /^\$([A-Za-z_][A-Za-z0-9_-]*)(?:@(\d{1,2}))?$/,
});

const HEX = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/;
const hex2 = (n: number) => n.toString(16).padStart(2, "0");
const alphaByte = (n: number) => Math.round((n / 100) * 255);

/**
 * Flatten `fg` over the opaque `bg`: `a = alphaByte / 255`, each channel `round(fg*a + bg*(1-a))`, lowercase `#rrggbb`. `fg` is
 * `#rrggbbaa` (its own alpha), `#rrggbb@N` (N percent, quantised to a byte first) or `#rrggbb` (opaque).
 */
export function compositeOver(fg: string, bg: string): string {
  const at = /^(#[0-9a-f]{6})@(\d{1,3})$/.exec(fg);
  const base = at ? at[1] : fg;
  // The ground is opaque: exactly #rrggbb (an 8-digit or trailing-junk bg is refused, not silently half-read). N is 1..99, as parseRef.
  if (!HEX.test(base) || !/^#[0-9a-f]{6}$/.test(bg)) throw new Error(`compositeOver needs #rrggbb or #rrggbbaa over an opaque #rrggbb, got ${fg} over ${bg}`);
  if (at && (Number(at[2]) < 1 || Number(at[2]) > 99)) throw new Error(`compositeOver needs a percent from 1 to 99, got ${fg}`);
  const byte = at ? alphaByte(Number(at[2])) : base.length === 9 ? Number.parseInt(base.slice(7, 9), 16) : 255;
  const a = byte / 255;
  let out = "#";
  for (const i of [1, 3, 5]) {
    const f = Number.parseInt(base.slice(i, i + 2), 16);
    const b = Number.parseInt(bg.slice(i, i + 2), 16);
    out += hex2(Math.round(f * a + b * (1 - a)));
  }
  return out;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const own = (o: object, k: string) => Object.hasOwn(o, k);
const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;

/** The slot table by component, then state, then slot, built without a prototype so a theme-supplied key can never hit `Object.prototype`. */
const TABLE: Record<string, Record<string, Record<string, LookSlot>>> = Object.create(null);
for (const s of LOOK_SLOTS) {
  let c = TABLE[s.component];
  if (!c) { c = Object.create(null) as Record<string, Record<string, LookSlot>>; TABLE[s.component] = c; }
  let st = c[s.state];
  if (!st) { st = Object.create(null) as Record<string, LookSlot>; c[s.state] = st; }
  st[s.slot] = s;
}
const tbl = <T>(t: Record<string, T>, k: string): T | undefined => (Object.hasOwn(t, k) ? t[k] : undefined);

interface Ctx { tokens: LookTokens; target: LookTarget; accent: string | undefined }

/** A colour reference `$token` or `$token@N`, resolved. `at` is the path used in errors. */
interface Colour { name: string; n: number | null; hex: string | null; accent: boolean }

function parseRef(value: unknown): { name: string; n: number | null } | null {
  if (typeof value !== "string") return null;
  const m = LOOK_LIMITS.tokenRef.exec(value);
  if (!m) return null;
  const n = m[2] === undefined ? null : Number(m[2]);
  if (n !== null && (n < 1 || n > 99)) return null;
  return { name: m[1] as string, n };
}

function resolve(at: string, ref: { name: string; n: number | null }, cx: Ctx): Colour {
  const isAcc = ref.name === "accent" || ref.name === "on-accent";
  if (isAcc && !(own(cx.tokens, "accent") && own(cx.tokens, "on-accent"))) throw new Error(`${at} uses $accent, so tokens.<mode> must give accent and on-accent`);
  let hex: string | undefined;
  if (ref.name === "accent" && cx.target === "app" && cx.accent !== undefined) hex = cx.accent;
  else if (own(cx.tokens, ref.name)) hex = cx.tokens[ref.name];
  else throw new Error(`${at} $${ref.name} is not a token of this theme`);
  if (hex === undefined || !HEX.test(hex)) throw new Error(`${at} $${ref.name} is not #rrggbb or #rrggbbaa`);
  if (ref.n !== null && hex.length === 9) throw new Error(`${at} $${ref.name} already carries its own transparency, so @N is not allowed`);
  return { name: ref.name, n: ref.n, hex, accent: ref.name === "accent" };
}

function ground(cx: Ctx, at: string): string {
  const g = own(cx.tokens, "ground") ? cx.tokens.ground : undefined;
  if (g === undefined || !HEX.test(g)) throw new Error(`${at} $ground is not a token of this theme`);
  return g.slice(0, 7);
}

function fillValue(at: string, value: unknown, cx: Ctx): string {
  const ref = parseRef(value);
  if (!ref) throw new Error(`${at} must be a $token or $token@N (a fill)`);
  const c = resolve(at, ref, cx);
  if (c.accent && cx.target === "css") {
    return c.n === null ? "var(--sys-accent)" : `color-mix(in srgb, var(--sys-accent) ${c.n}%, ${ground(cx, at)})`;
  }
  const hex = c.hex as string;
  if (c.n === null && hex.length === 7) return hex;
  return compositeOver(c.n === null ? hex : `${hex}@${c.n}`, ground(cx, at));
}

function inkValue(at: string, value: unknown, cx: Ctx): string {
  const ref = parseRef(value);
  const plain = typeof value === "string" ? /^\$([A-Za-z_][A-Za-z0-9_-]*)(@.*)?$/.exec(value) : null;
  if (plain?.[2] !== undefined) throw new Error(`${at} an ink takes no @N`);
  if (!ref) throw new Error(`${at} must be a $token with no @N (an ink)`);
  if (ref.name === "accent" || ref.name === "on-accent") throw new Error(`${at} an ink cannot use $accent or $on-accent`);
  const hex = (resolve(at, ref, cx).hex as string);
  return hex.length === 7 ? hex : compositeOver(hex, ground(cx, at));
}

function layerColour(at: string, value: unknown, cx: Ctx): string {
  const ref = parseRef(value);
  if (!ref) throw new Error(`${at}.color must be $token or $token@N`);
  const c = resolve(`${at}.color`, ref, cx);
  if (c.accent && cx.target === "css") return c.n === null ? "var(--sys-accent)" : `color-mix(in srgb, var(--sys-accent) ${c.n}%, transparent)`;
  const hex = c.hex as string;
  return c.n === null ? hex : `${hex}${hex2(alphaByte(c.n))}`;
}

const LAYER_KEYS = ["x", "y", "blur", "spread", "color", "inset"];

function shadowValue(at: string, layers: unknown, cx: Ctx): string {
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > LOOK_LIMITS.layers) throw new Error(`${at} must be 1 to 3 layers`);
  const parts: string[] = [];
  layers.forEach((l: unknown, i) => {
    const p = `${at}[${i}]`;
    if (!isObj(l)) throw new Error(`${p}.color must be $token or $token@N`);
    for (const k of Object.keys(l)) if (!LAYER_KEYS.includes(k)) throw new Error(`${p}.${k} is not part of a layer`);
    for (const k of ["x", "y", "spread"]) if (own(l, k) && !isInt(l[k], -LOOK_LIMITS.offsetMax, LOOK_LIMITS.offsetMax)) throw new Error(`${p}.${k} must be a whole number -40 to 40`);
    if (own(l, "blur") && !isInt(l.blur, 0, LOOK_LIMITS.blurMax)) throw new Error(`${p}.blur must be a whole number 0 to 80`);
    if (own(l, "inset") && typeof l.inset !== "boolean") throw new Error(`${p}.inset must be true or false`);
    const colour = layerColour(p, l.color, cx);
    parts.push(`${l.inset === true ? "inset " : ""}${(l.x as number | undefined) ?? 0}px ${(l.y as number | undefined) ?? 0}px ${(l.blur as number | undefined) ?? 0}px ${(l.spread as number | undefined) ?? 0}px ${colour}`);
  });
  return parts.join(", ");
}

type Scales = NonNullable<LookSource["scales"]>;

/** Validates the whole `scales` section (spec 1.3), compiling every shadow so the length cap is checked. */
function checkScales(scales: unknown, cx: Ctx): void {
  if (!isObj(scales)) throw new Error("theme.scales must be an object");
  for (const kind of Object.keys(scales)) {
    if (kind !== "radii" && kind !== "shadows") throw new Error(`scales.${kind} is not a scale`);
    const entries = (scales as Record<string, unknown>)[kind];
    if (!isObj(entries)) throw new Error(`scales.${kind} must be an object`);
    const names = Object.keys(entries);
    const cap = kind === "radii" ? LOOK_LIMITS.radii : LOOK_LIMITS.shadows;
    if (names.length > cap) throw new Error(`scales.${kind} has more than ${cap} entries`);
    for (const name of names) {
      if (!LOOK_LIMITS.scaleName.test(name)) throw new Error(`scales.${kind}.${name} is not a valid name`);
      const v = entries[name];
      if (kind === "radii") {
        if (v !== "round" && !isInt(v, 0, LOOK_LIMITS.radiusMax)) throw new Error(`scales.radii.${name} must be a whole number 0 to 40 or "round"`);
      } else if (shadowValue(`scales.shadows.${name}`, v, { ...cx, target: "app" }).length > LOOK_LIMITS.valueLength) {
        throw new Error(`scales.shadows.${name} compiles to more than 79 characters`);
      }
    }
  }
}

function lookup(scales: Scales | undefined, kind: "radii" | "shadows", name: string, at: string): unknown {
  const t = scales && own(scales, kind) ? scales[kind] : undefined;
  if (!t || !own(t, name)) throw new Error(`${at} $${name} is not a scale`);
  return (t as Record<string, unknown>)[name];
}

function slotValue(slot: LookSlot, at: string, value: unknown, scales: Scales | undefined, cx: Ctx): string | null {
  switch (slot.kind) {
    case "fill": return fillValue(at, value, cx);
    case "ink": return inkValue(at, value, cx);
    case "radius": {
      const ref = typeof value === "string" ? /^\$([A-Za-z_][A-Za-z0-9_-]*)$/.exec(value) : null;
      if (ref) { const r = lookup(scales, "radii", ref[1] as string, at); return r === "round" ? "999px" : `${r as number}px`; }
      if (isInt(value, 0, LOOK_LIMITS.radiusMax)) return `${value}px`;
      throw new Error(`${at} must be a $radius-name or a whole number 0 to 40`);
    }
    case "elevation": {
      if (value === "none") return "none";
      const ref = typeof value === "string" ? /^\$([A-Za-z_][A-Za-z0-9_-]*)$/.exec(value) : null;
      if (!ref) throw new Error(`${at} must be a $shadow-name or none`);
      return shadowValue(`${at}`, lookup(scales, "shadows", ref[1] as string, at), cx);
    }
    case "weight":
      if (typeof value === "number" && isInt(value, 400, 700) && value % 50 === 0) return String(value);
      throw new Error(`${at} must be 400 to 700 in steps of 50`);
    default: {
      const word = slot.kind.slice(5);
      if (value !== word) throw new Error(`${at} must be "${word}"`);
      return null;
    }
  }
}

/**
 * Compile a theme's look for one mode. Pure and total on validated input; throws an `Error` carrying one of the texts of spec
 * 1.3 to 1.5 otherwise. `{ c: {}, m: [] }` when `source` is undefined or has no `components` (the format 1 behaviour).
 */
export function compileLook(source: LookSource | undefined, tokens: LookTokens, options?: { target?: LookTarget; accent?: string }): Look {
  const out: Look = { c: {}, m: [] };
  if (source === undefined) return out;
  const cx: Ctx = { tokens, target: options?.target ?? "app", accent: options?.accent };
  if (source.scales !== undefined) checkScales(source.scales, cx);
  if (source.components === undefined) return out;
  const comps = source.components;
  if (!isObj(comps)) throw new Error("theme.components must be an object");
  for (const [cn, states] of Object.entries(comps)) {
    const ct = tbl(TABLE, cn);
    if (!ct) throw new Error(`components.${cn} is not a component a theme can style`);
    if (!isObj(states)) throw new Error(`components.${cn} must be an object`);
    for (const [sn, slots] of Object.entries(states)) {
      const st = tbl(ct, sn);
      if (!st) throw new Error(`components.${cn}.${sn} is not a state of ${cn}`);
      if (!isObj(slots)) throw new Error(`components.${cn}.${sn} must be an object`);
      for (const k of Object.keys(slots)) if (!tbl(st, k)) throw new Error(`components.${cn}.${sn}.${k} is not a slot of ${cn}`);
    }
  }
  for (const slot of LOOK_SLOTS) {
    if (!own(comps, slot.component)) continue;
    const states = comps[slot.component] as Record<string, Record<string, string | number>>;
    if (!own(states, slot.state)) continue;
    const slots = states[slot.state] as Record<string, string | number>;
    if (!own(slots, slot.slot)) continue;
    const v = slotValue(slot, `components.${slot.component}.${slot.state}.${slot.slot}`, slots[slot.slot], source.scales, cx);
    if (slot.variable !== null && v !== null) out.c[slot.variable] = v;
    if (slot.mark !== null) out.m.push(slot.mark);
  }
  if (Object.keys(out.c).length > LOOK_LIMITS.variables) throw new Error("components compile to more than 64 variables");
  return out;
}
